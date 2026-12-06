//! The player backend and its shared JSON IPC transport.
use crate::util::Res;
#[cfg(windows)]
use crate::{components, util::cmd};
use crate::AppState;
use anyhow::anyhow;
#[cfg(windows)]
use anyhow::Context;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
#[cfg(windows)]
use tauri::Manager;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

#[cfg(target_os = "macos")]
#[path = "mpv_macos.rs"]
mod macos;
#[cfg(target_os = "macos")]
use macos::spawn;

pub struct Mpv {
    ipc: Ipc,
    #[cfg(windows)]
    child: tokio::process::Child,
    #[cfg(target_os = "macos")]
    player: Option<macos::Player>,
    #[cfg(target_os = "macos")]
    _socket: macos::SocketDir,
}

impl Mpv {
    pub fn send(&self, command: Value) {
        self.ipc.send(command);
    }

    fn alive(&mut self) -> bool {
        #[cfg(windows)]
        return matches!(self.child.try_wait(), Ok(None));

        #[cfg(target_os = "macos")]
        return self.player.is_some() && !self.ipc.reader.is_finished();

        #[cfg(not(any(windows, target_os = "macos")))]
        false
    }

    pub fn kill(&mut self) {
        #[cfg(windows)]
        let _ = self.child.start_kill();
        #[cfg(target_os = "macos")]
        {
            self.player.take();
        }
    }
}

struct Ipc {
    tx: mpsc::UnboundedSender<String>,
    reader: tokio::task::JoinHandle<()>,
    writer: tokio::task::JoinHandle<()>,
}

impl Drop for Ipc {
    fn drop(&mut self) {
        self.reader.abort();
        self.writer.abort();
    }
}

impl Ipc {
    fn send(&self, command: Value) {
        let _ = self.tx.send(json!({ "command": command }).to_string());
    }

    fn new(app: &AppHandle, client: impl AsyncRead + AsyncWrite + Unpin + Send + 'static) -> Self {
        let (reader, mut writer) = tokio::io::split(client);
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let writer = tokio::spawn(async move {
            while let Some(line) = rx.recv().await {
                if writer.write_all(line.as_bytes()).await.is_err() || writer.write_all(b"\n").await.is_err() {
                    break;
                }
            }
        });
        let app = app.clone();
        let reader = tokio::spawn(async move {
            let mut lines = BufReader::new(reader).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if v.get("event").is_some() {
                        let _ = app.emit("mpv", v);
                    }
                }
            }
            let _ = app.emit("mpv", json!({"event": "closed"}));
        });
        let ipc = Self { tx, reader, writer };
        for (i, prop) in OBSERVED.iter().enumerate() {
            ipc.send(json!(["observe_property", i + 1, prop]));
        }
        ipc
    }
}

#[cfg(any(windows, target_os = "macos"))]
async fn connect<T, F: std::future::Future<Output = std::io::Result<T>>>(
    mut open: impl FnMut() -> F,
    name: &str,
) -> anyhow::Result<T> {
    let mut error = None;
    for _ in 0..100 {
        match open().await {
            Ok(client) => return Ok(client),
            Err(err) => error = Some(err),
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    Err(anyhow!("mpv did not open its control {name}: {}", error.unwrap()))
}

const OBSERVED: &[&str] = &[
    "time-pos", "pause", "duration", "speed", "eof-reached", "volume", "mute", "track-list", "aid",
    "paused-for-cache",
];

#[cfg(windows)]
async fn spawn(app: &AppHandle, state: &AppState) -> anyhow::Result<Mpv> {
    let exe = components::require(state, "mpv")?;
    let window = app.get_webview_window("main").context("no main window")?;
    let hwnd = window.hwnd()?.0 as isize;
    let pipe = format!(r"\\.\pipe\lingoreel-mpv-{}", std::process::id());
    let child = cmd(&exe)
        .arg(format!("--wid={hwnd}"))
        .arg(format!("--input-ipc-server={pipe}"))
        .args([
            "--no-config",
            "--idle=yes",
            "--force-window=yes",
            "--keep-open=yes",
            "--no-osc",
            "--no-osd-bar",
            "--osd-level=0",
            "--no-input-default-bindings",
            "--input-vo-keyboard=no",
            "--input-cursor=no",
            "--cursor-autohide=no",
            "--sub-auto=no",
            "--sid=no",
            "--sub-visibility=no",
            "--hwdec=auto-safe",
            "--hr-seek=yes",
            "--cache=yes",
            "--demuxer-max-bytes=256MiB",
            "--background-color=#000000",
        ])
        .spawn()
        .context("starting mpv")?;

    let client = connect(
        || std::future::ready(tokio::net::windows::named_pipe::ClientOptions::new().open(&pipe)),
        "pipe",
    ).await?;
    Ok(Mpv { ipc: Ipc::new(app, client), child })
}

#[cfg(not(any(windows, target_os = "macos")))]
async fn spawn(_: &AppHandle, _: &AppState) -> anyhow::Result<Mpv> {
    anyhow::bail!("The embedded player is unavailable on this platform")
}

/// Start mpv if it is not running.
#[tauri::command]
pub async fn mpv_start(app: AppHandle, state: State<'_, AppState>) -> Res<()> {
    let mut guard = state.mpv.lock().await;
    if let Some(m) = guard.as_mut() {
        if m.alive() {
            return Ok(());
        }
    }
    *guard = Some(spawn(&app, &state).await?);
    Ok(())
}

/// Send any mpv command, e.g. ["loadfile", url] or ["set_property", "pause", true].
#[tauri::command]
pub async fn mpv_cmd(state: State<'_, AppState>, args: Value) -> Res<()> {
    let guard = state.mpv.lock().await;
    guard.as_ref().ok_or_else(|| anyhow!("player is not running"))?.send(args);
    Ok(())
}

#[tauri::command]
pub async fn mpv_stop(state: State<'_, AppState>) -> Res<()> {
    if let Some(mut m) = state.mpv.lock().await.take() {
        #[cfg(windows)]
        {
            m.send(json!(["quit"]));
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        }
        m.kill();
    }
    Ok(())
}

use super::{connect, Ipc, Mpv};
use crate::{components, AppState};
use anyhow::{anyhow, Context};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    os::unix::{ffi::OsStrExt, fs::DirBuilderExt},
    path::PathBuf,
};
use tauri::{AppHandle, Manager};
use tokio::{net::UnixStream, sync::oneshot};

extern "C" {
    fn lingoreel_player_open(
        webview: *mut c_void,
        library: *const c_char,
        socket: *const c_char,
        error: *mut c_char,
        error_len: usize,
    ) -> *mut c_void;
    fn lingoreel_player_close(player: *mut c_void);
}

// Only the native bridge touches the object, on the AppKit thread.
pub(super) struct Player(usize);

impl Drop for Player {
    fn drop(&mut self) {
        unsafe { lingoreel_player_close(self.0 as *mut c_void) }
    }
}

pub(super) struct SocketDir(PathBuf);

impl Drop for SocketDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(self.0.join("ipc"));
        let _ = std::fs::remove_dir(&self.0);
    }
}

pub(super) async fn spawn(app: &AppHandle, state: &AppState) -> anyhow::Result<Mpv> {
    let library = components::require(state, "mpv")?;
    let window = app.get_webview_window("main").context("no main window")?;
    // Darwin limits Unix socket paths to 103 bytes. A private directory also keeps
    // other users from connecting to the local mpv command interface.
    let dir = PathBuf::from("/tmp").join(format!("lingoreel-{}", uuid::Uuid::new_v4()));
    std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
    let dir = SocketDir(dir);
    let path = dir.0.join("ipc");
    let library = CString::new(library.as_os_str().as_bytes())?;
    let socket = CString::new(path.as_os_str().as_bytes())?;
    let (tx, rx) = oneshot::channel();
    window.with_webview(move |webview| {
        let mut error = [0; 512];
        let player = unsafe {
            lingoreel_player_open(
                webview.inner().cast(),
                library.as_ptr(),
                socket.as_ptr(),
                error.as_mut_ptr(),
                error.len(),
            )
        };
        let result = if player.is_null() {
            let message = unsafe { CStr::from_ptr(error.as_ptr()) };
            Err(anyhow!("starting libmpv: {}", message.to_string_lossy()))
        } else {
            Ok(Player(player as usize))
        };
        let _ = tx.send(result);
    })?;
    let player = rx.await.context("could not reach the AppKit thread")??;
    let client = connect(|| UnixStream::connect(&path), "socket").await?;
    Ok(Mpv { ipc: Ipc::new(app, client), player: Some(player), _socket: dir })
}

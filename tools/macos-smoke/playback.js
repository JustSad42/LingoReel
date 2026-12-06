async function runMacPlaybackSmoke(fixture) {
  const { core, event, window: tauriWindow } = window.__TAURI__;
  const invoke = core.invoke;
  const sleep = (delay) => new Promise((resolve) => setTimeout(resolve, delay));
  let stage = "starting";
  const report = (key, value) => invoke("cache_set", { key: "macos-smoke-" + key, value });
  const until = async (predicate, description, timeout = 15000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const result = predicate();
      if (result) return result;
      await sleep(50);
    }
    throw new Error(description + " | " + document.body.innerText.slice(-1800));
  };
  const button = (text) => Array.from(document.querySelectorAll("button"))
    .find((node) => node.textContent.trim().normalize().startsWith(text.normalize()));
  const click = async (text) => (await until(() => button(text), "Missing button " + text)).click();
  const key = (key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  const track = {};
  const waitForText = (selector, text) => until(
    () => document.querySelector(selector)?.textContent.includes(text),
    "Missing " + text,
  );
  const play = async (title) => {
    await click(title);
    await click("Prepare and play");
    await waitForText(".subs .target", "Bonjour");
    await waitForText(".subs .native", "Hello!");
  };

  const lookUpBonjour = async () => {
    const word = document.querySelector(".subs .target .w");
    const box = word.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!word.contains(hit)) throw new Error("The subtitle word is covered");
    hit.click();
    await waitForText(".popup-word", "Bonjour");
    await until(() => /hello|good morning/i.test(document.querySelector(".popup-body")?.textContent ?? ""),
      "The offline dictionary did not show a definition");
  };

  try {
    const unlisten = await event.listen("mpv", ({ payload }) => {
      if (payload.event === "property-change") track[payload.name] = payload.data;
    });
    stage = "detect media tools and dictionary";
    const components = await invoke("components_status");
    const missing = components.filter(({ required, installed }) => required && !installed);
    if (missing.length) throw new Error("Setup is missing " + missing.map(({ id }) => id).join(", "));
    stage = "sidecar playback";
    await click(fixture.split("/").pop());
    await play("LingoReel café");
    await until(() => track["time-pos"] > 0.9 && track.duration > 13, "Playback time did not advance");
    document.querySelector("button.play").click();
    await until(() => track.pause === true, "Pause button did not pause");
    const pausedAt = track["time-pos"];
    await sleep(350);
    if (Math.abs(track["time-pos"] - pausedAt) > 0.08) throw new Error("Paused clock advanced");

    stage = "seek and subtitle timing";
    const seek = document.querySelector("input.seek");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setValue.call(seek, "6");
    seek.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => Math.abs(track["time-pos"] - 6) < 0.3, "Seek did not reach 6 seconds");
    await waitForText(".subs .target", "Merci");
    await waitForText(".subs .native", "Thank you!");

    stage = "native fullscreen and resize";
    const appWindow = tauriWindow.getCurrentWindow();
    const fullscreen = document.querySelector('button[title="Fullscreen (F)"]');
    const width = innerWidth;
    const height = innerHeight;
    fullscreen.click();
    for (let attempt = 0; attempt < 20 && !(await appWindow.isFullscreen()); ++attempt) await sleep(150);
    if (!(await appWindow.isFullscreen())) throw new Error("The native window did not go fullscreen");
    await until(() => innerWidth !== width || innerHeight !== height, "The webview did not resize");
    await waitForText(".subs .native", "Thank you!");
    fullscreen.click();
    for (let attempt = 0; attempt < 20 && (await appWindow.isFullscreen()); ++attempt) await sleep(150);
    if (await appWindow.isFullscreen()) throw new Error("The native window stayed fullscreen");

    stage = "reopen with embedded subtitles";
    key("Escape");
    await until(() => button("Second video"), "The library did not reopen");
    await play("Second video");
    await until(() => track["time-pos"] > 0.9 && track["time-pos"] < 3, "Second video did not start at its beginning");
    document.querySelector("button.play").click();
    await until(() => track.pause === true, "Second video did not pause");

    stage = "click a local subtitle word";
    await lookUpBonjour();

    stage = "Plex direct play against a loopback fixture";
    key("Escape");
    await until(() => !document.querySelector(".popup"), "The dictionary did not close");
    key("Escape");
    await click("Plex test library");
    await play("Plex fixture");
    await until(() => track["time-pos"] > 0.9 && track["time-pos"] < 3, "Plex playback did not advance");
    document.querySelector("button.play").click();
    await until(() => track.pause === true, "Plex video did not pause");
    await lookUpBonjour();

    let dictionary = "PASS";
    try {
      await Promise.race([
        invoke("component_install", { id: "dict-pt" }),
        sleep(25000).then(() => { throw new Error("Timed out after 25 seconds"); }),
      ]);
    } catch (error) {
      dictionary = String(error);
    }
    await report("dictionary", dictionary);
    unlisten();
    await report("result", "PASS");
  } catch (error) {
    await report("result", stage + ": " + (error.message || error));
  }
}

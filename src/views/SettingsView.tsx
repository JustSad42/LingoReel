import { useEffect, useState } from "react";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { api, LANGS, LEARN_LANGS } from "../api";
import { useApp } from "../App";
import { Pick } from "../ui";

export default function SettingsView() {
  const { settings, save, toast, showTour, showChanges, macPreview } = useApp();
  const [comps, setComps] = useState<string[]>([]);
  useEffect(() => {
    api.components().then((c) => setComps(c.filter((x) => x.installed).map((x) => x.id)));
  }, []);
  const [info, setInfo] = useState({ version: "", dataDir: "", nvidia: false, macPreview: false });
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    api.info().then(setInfo);
  }, []);

  const checkUpdate = async () => {
    setChecking(true);
    try {
      const u = await check();
      if (!u) toast("You have the latest version.");
      else {
        toast(`Downloading version ${u.version}…`);
        await u.downloadAndInstall();
        await relaunch();
      }
    } catch (e) {
      toast("Could not check for updates: " + e);
    }
    setChecking(false);
  };

  const langName = LANGS[settings.targetLang] || settings.targetLang;
  const toggle = (
    key: "autoPause" | "pauseLearning" | "genderColors" | "subOutline" | "pauseOnHover" | "slowUnknown" | "align" | "colorWords" | "tenseColors" | "prepareNext" | "fetchSubs" | "ttsSlow" | "readAloud",
    label: string,
    hint: string,
  ) => (
    <label className="check">
      <input type="checkbox" checked={settings[key]} onChange={(e) => save({ [key]: e.target.checked })} />
      <span>
        {label}
        <span className="muted"> — {hint}</span>
      </span>
    </label>
  );

  return (
    <div className="page narrow">
      <h1>Settings</h1>

      <section className="card">
        <h2>Watching</h2>
        {toggle("pauseOnHover", "Pause when the mouse is over the subtitles", "so you can read and click words without rushing")}
        {toggle("autoPause", "Pause after every line", "press Space to continue; useful for careful study")}
        {!settings.autoPause && toggle("pauseLearning", "Pause after lines with a word I am learning", "a lighter version of auto-pause (P cycles between them)")}
        {toggle("slowUnknown", "Slow down lines with words you do not know", "plays those lines at the speed below")}
        <label>
          Slow speed: {settings.slowSpeed}×
          <input type="range" min={0.5} max={0.95} step={0.05} value={settings.slowSpeed} onChange={(e) => save({ slowSpeed: +e.target.value })} />
        </label>
        {toggle("colorWords", "Underline words by how well you know them", "orange is new, yellow is learning, plain is known")}
        {toggle("tenseColors", "Colour verbs by tense", "each tense gets its own colour")}
        {toggle("genderColors", "Colour nouns by gender", "blue for masculine, pink for feminine, green for neuter (C)")}
        <label>
          {langName} line
          <Pick value={settings.subMode} onChange={(e) => save({ subMode: e.target.value })}>
            <option value="full">Every word shown equally</option>
            <option value="focus">Words you know are dimmed, new words stand out</option>
            <option value="listen">Shown only after the line has been spoken</option>
            <option value="mixed">Mixed: the English line with the words you know in {langName}</option>
          </Pick>
        </label>
        <label>
          English line
          <Pick value={settings.english} onChange={(e) => save({ english: e.target.value })}>
            <option value="show">Always shown</option>
            <option value="blur">Blurred until you click it or press E</option>
            <option value="hide">Hidden</option>
          </Pick>
        </label>
        <label>
          Interface size
          <Pick value={settings.uiScale} onChange={(e) => save({ uiScale: e.target.value })}>
            <option value="auto">Automatic (fits the window)</option>
            {[0.85, 1, 1.15, 1.3, 1.5, 1.75, 2].map((z) => (
              <option key={z} value={String(z)}>
                {Math.round(z * 100)}%
              </option>
            ))}
          </Pick>
        </label>
        <label>
          Subtitle size: {settings.subSize}px
          <input type="range" min={20} max={60} step={1} value={settings.subSize} onChange={(e) => save({ subSize: +e.target.value })} />
        </label>
        <div className="sub-preview" style={{ "--lift": settings.subLift + "px", "--subbg": settings.subBg / 100 } as React.CSSProperties}>
          <div className={"subs-sample font-" + settings.subFont + (settings.subOutline ? " outlined" : "")}>
            <span className="line target">Je suis <span className="w gen-f">en train de</span> regarder</span>
          </div>
        </div>
        <label>
          Subtitle height: {settings.subLift > 0 ? `${settings.subLift}px higher` : settings.subLift < 0 ? `${-settings.subLift}px lower` : "standard"}
          <input type="range" min={-120} max={420} step={8} value={settings.subLift} onChange={(e) => save({ subLift: +e.target.value })} />
        </label>
        <label>
          Box behind subtitles: {settings.subBg}%
          <input type="range" min={0} max={100} step={5} value={settings.subBg} onChange={(e) => save({ subBg: +e.target.value })} />
        </label>
        <label>
          Subtitle font
          <Pick value={settings.subFont} onChange={(e) => save({ subFont: e.target.value })}>
            <option value="sans">Segoe UI (default)</option>
            <option value="serif">Georgia (serif, like printed subtitles)</option>
            <option value="bahn">Bahnschrift (narrow, very legible)</option>
          </Pick>
        </label>
        {toggle("subOutline", "Outline the letters", "black edge around each letter; reads well with the box turned down")}
        {toggle("prepareNext", "Prepare the next episode while I watch", "so it is ready to study the moment the current one ends")}
        {toggle("align", "Time every word from the audio by default", "applies when preparing a video; needs speech recognition from Setup")}
      </section>

      <section className="card">
        <h2>Films in English</h2>
        <p className="muted">
          For videos whose audio is not in {langName}: you read {langName} subtitles with the English line underneath.
        </p>
        {toggle(
          "fetchSubs",
          `Ask Plex for ${langName} subtitles when a video has none`,
          "the server downloads them from OpenSubtitles and keeps them with the video; uses the internet for that moment",
        )}
        <label>
          When the local model has to translate
          <Pick value={settings.translateStyle} onChange={(e) => save({ translateStyle: e.target.value })}>
            <option value="natural">Natural, like real subtitles</option>
            <option value="beginner">Beginner: short sentences and common words</option>
          </Pick>
        </label>
        {toggle("readAloud", `Read each ${langName} line aloud`, "pauses after every line and reads it with the offline voice from Setup (L)")}
        {toggle("ttsSlow", "Read aloud slowly", "for words, lines and review cards")}
      </section>

      <section className="card">
        <h2>Review</h2>
        <label>
          Card style
          <Pick value={settings.reviewStyle} onChange={(e) => save({ reviewStyle: e.target.value })}>
            <option value="classic">Classic: see the line, recall the meaning</option>
            <option value="cloze">Fill in: type the missing word in the line</option>
            <option value="listen">Listening: hear the line first, then read it</option>
            <option value="mixed">Mix all three</option>
          </Pick>
        </label>
      </section>

      <section className="card">
        <h2>Languages</h2>
        <label>
          I am learning
          <Pick value={settings.targetLang} onChange={(e) => save({ targetLang: e.target.value })}>
            {LEARN_LANGS.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Pick>
        </label>
        <p className="muted">
          Each language has its own dictionary (downloaded in Setup) and its own vocabulary and review cards. For Spanish,
          Castilian audio and subtitles are preferred when a video has both Spain and Latin America versions.
        </p>
        {settings.targetLang === "ja" && (
          <label>
            Japanese reading aid above each word
            <Pick value={settings.reading} onChange={(e) => save({ reading: e.target.value })}>
              <option value="romaji">Romaji (Latin letters), for listening and speaking</option>
              <option value="kana">Hiragana</option>
              <option value="none">None</option>
            </Pick>
          </label>
        )}
      </section>

      <section className="card">
        <h2>Plex</h2>
        {settings.plex ? (
          <div className="row">
            <span>
              Connected to <strong>{settings.plex.name}</strong> <span className="muted">({settings.plex.url})</span>
            </span>
            <div className="spacer" />
            <button className="ghost small" onClick={() => save({ plex: null })}>
              Disconnect
            </button>
          </div>
        ) : (
          <p className="muted">Not connected. Use “Connect Plex” in the Library.</p>
        )}
        <p className="muted">
          Optional: videos play straight from Plex over your network. If this PC can also open the files directly (a
          network share), map the server's folder to the share and LingoReel will read the files itself, which prepares
          videos faster.
        </p>
        <label>
          Folder as Plex sees it
          <input placeholder="/data/media" value={settings.pathFrom} onChange={(e) => save({ pathFrom: e.target.value })} />
        </label>
        <label>
          Same folder from this PC
          <input placeholder="\\TOWER\media" value={settings.pathTo} onChange={(e) => save({ pathTo: e.target.value })} />
        </label>
      </section>

      <section className="card">
        <h2>Explanations</h2>
        <p className="muted">
          By default LingoReel runs its own model (download it in Setup). If you already run Ollama or LM Studio, enter
          its local address instead. Explanations never use a cloud service.
        </p>
        <label>
          Model
          <Pick value={settings.llmSize} onChange={(e) => save({ llmSize: e.target.value })}>
            <option value="standard">Standard: Gemma 3 4B, needs about 4 GB of graphics memory</option>
            <option value="large" disabled={!comps.includes("llm-model-large")}>
              Better: Gemma 3 12B, needs about 9 GB{comps.includes("llm-model-large") ? "" : " (download it in Setup first)"}
            </option>
          </Pick>
        </label>
        <label>
          Local endpoint (optional)
          <input placeholder="http://localhost:11434/v1" value={settings.llmUrl} onChange={(e) => save({ llmUrl: e.target.value })} />
        </label>
        <label>
          Model name for that endpoint
          <input placeholder="gemma3:4b" value={settings.llmModel} onChange={(e) => save({ llmModel: e.target.value })} />
        </label>
      </section>

      <section className="card">
        <h2>About</h2>
        <div className="row">
          <span>LingoReel {info.version}</span>
          <div className="spacer" />
          {!macPreview && (
            <button className="small" disabled={checking} onClick={checkUpdate}>
              {checking ? "Checking…" : "Check for updates"}
            </button>
          )}
        </div>
        <div className="row">
          <button className="small" onClick={showChanges}>
            What's new
          </button>
          <button className="small" onClick={showTour}>
            Show the tour again
          </button>
        </div>
        <p className="muted">Your data is stored in {info.dataDir}</p>
        <p className="muted">
          Dictionary data from Wiktionary via kaikki.org and word frequencies from FrequencyWords (both CC BY-SA). Uses mpv,
          FFmpeg, whisper.cpp and llama.cpp.
        </p>
      </section>
    </div>
  );
}

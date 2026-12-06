#!/usr/bin/env bash
set -euo pipefail

export LINGOREEL_SMOKE_FIXTURE="$RUNNER_TEMP/Fixture films"
data="$HOME/Library/Application Support/com.lingoreel.macos-smoke"
evidence="$RUNNER_TEMP/playback-evidence"
mkdir -p "$evidence"
sw_vers > "$evidence/macos-version.txt"
test ! -e "$data"
bash tools/macos-smoke/fixture.sh "$LINGOREEL_SMOKE_FIXTURE"
python3 tools/macos-smoke/plex_fixture.py "$LINGOREEL_SMOKE_FIXTURE" "$evidence/plex-url.txt" \
  > "$evidence/plex.log" 2>&1 &
plex_pid=$!
trap 'kill "$plex_pid" ${pid:+"$pid"} 2>/dev/null || true' EXIT
for attempt in {1..10}; do
  if [[ -s "$evidence/plex-url.txt" ]]; then break; fi
  sleep 1
done
export LINGOREEL_SMOKE_PLEX_URL="$(cat "$evidence/plex-url.txt")"
mkdir -p "$data/components/dict"
asset="$RUNNER_TEMP/dict-fr.sqlite.gz"
digest="$(gh release view data-v1 --repo "$GITHUB_REPOSITORY" --json assets \
  --jq '.assets[] | select(.name == "dict-fr.sqlite.gz") | .digest')"
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
gh release download data-v1 --repo "$GITHUB_REPOSITORY" --pattern dict-fr.sqlite.gz --output "$asset"
printf '%s  %s\n' "${digest#sha256:}" "$asset" | shasum -a 256 --check
gzip -dc "$asset" > "$data/components/dict/dict-fr.sqlite"
python3 - "$data/lingoreel.sqlite" <<'PY'
import json
import os
import sqlite3
import sys

settings = {
    "folders": [os.environ["LINGOREEL_SMOKE_FIXTURE"]],
    "plex": {
        "name": "Loopback Plex fixture",
        "url": os.environ["LINGOREEL_SMOKE_PLEX_URL"],
        "token": "fixture-token",
    },
    "tourDone": True,
    "lastVersion": json.load(open("src-tauri/tauri.conf.json"))["version"],
    "pauseOnHover": False,
    "prepareNext": False,
    "align": False,
    "volume": 0,
}
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE settings(k TEXT PRIMARY KEY, v TEXT)")
    db.execute("INSERT INTO settings VALUES('settings', ?)", (json.dumps(settings),))
PY

/usr/bin/env -u GH_TOKEN PATH=/usr/bin:/bin:/usr/sbin:/sbin src-tauri/target/debug/lingoreel > "$evidence/app.log" 2>&1 &
pid=$!
result=""
for attempt in {1..150}; do
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  result="$(sqlite3 "$data/lingoreel.sqlite" \
    "SELECT v FROM cache WHERE k='macos-smoke-result'" 2>/dev/null || true)"
  if [[ -n "$result" ]]; then break; fi
  sleep 1
done
printf '%s\n' "${result:-App did not report a playback test result}" | tee "$evidence/result.txt"
sqlite3 "$data/lingoreel.sqlite" \
  "SELECT v FROM cache WHERE k='macos-smoke-dictionary'" > "$evidence/dictionary-install.txt"
cat "$evidence/dictionary-install.txt"
if window="$(swift tools/macos-smoke/window-id.swift "$pid")"; then
  screencapture -x -o -l "$window" "$evidence/player.png" || true
fi
if [[ "$result" != PASS ]]; then exit 1; fi

# Verify that the composited window contains the saturated moving bars from the fixture.
# Sample the middle of the image, above the subtitles and dictionary.
test -s "$evidence/player.png"
ffmpeg -hide_banner -loglevel error -i "$evidence/player.png" \
  -vf 'crop=iw*0.9:ih*0.25:iw*0.05:ih*0.32,scale=24:12:flags=area' \
  -c:v rawvideo -pix_fmt rgb24 -f rawvideo "$evidence/pixels.rgb"
python3 - "$evidence/pixels.rgb" <<'PY'
import sys
from pathlib import Path

pixels = Path(sys.argv[1]).read_bytes()
rgb = list(zip(pixels[::3], pixels[1::3], pixels[2::3]))
for channel in range(3):
    count = sum(p[channel] > 105 and p[channel] - max(p[:channel] + p[channel + 1:]) > 35 for p in rgb)
    assert count >= 3, f"Missing video color in channel {channel} of the composited screenshot"
PY
rm "$evidence/pixels.rgb"

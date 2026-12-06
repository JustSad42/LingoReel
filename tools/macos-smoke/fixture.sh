#!/usr/bin/env bash
set -euo pipefail

# Synthetic video, audio and text for redistribution with this repository.
# Two media files exercise a fresh load and both supported subtitle sources.
fixture=${1:?Pass an empty output directory}
mkdir -p "$fixture"
for lang in fr en; do
  if [[ $lang == fr ]]; then
    first="Bonjour !"
    second="Merci !"
  else
    first="Hello!"
    second="Thank you!"
  fi
  cat > "$fixture/LingoReel café.$lang.srt" <<EOF
1
00:00:00,500 --> 00:00:04,000
$first

2
00:00:05,000 --> 00:00:13,000
$second
EOF
done

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i testsrc2=size=640x360:rate=24 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 \
  -t 14 -c:v libx264 -preset ultrafast -pix_fmt yuv420p \
  -c:a aac -metadata:s:a:0 language=eng "$fixture/LingoReel café.mp4"
ffmpeg -hide_banner -loglevel error -y \
  -i "$fixture/LingoReel café.mp4" \
  -i "$fixture/LingoReel café.fr.srt" -i "$fixture/LingoReel café.en.srt" \
  -map 0 -map 1 -map 2 -c copy -metadata:s:s:0 language=fra \
  -metadata:s:s:1 language=eng "$fixture/Second video.mkv"

#!/usr/bin/env bash
# Rebuilds public/audio/piano/*.mp3 from the Salamander Grand Piano V3 (Ogg Vorbis release, CC-BY 3.0).
# Usage: scripts/build-piano-samples.sh <dir containing the extracted ogg/ folder> [out dir]
# Needs ffmpeg (libmp3lame). Treats the input as data only. Source and licence: public/audio/piano/LICENSE.
# One medium velocity layer (v8 of 16), A0 and then every minor third from C1 to C8, mono 44.1 kHz,
# trimmed to 3.0 s with a 0.8 s fade, each RMS-normalized (first 0.5 s) to the same level.
set -euo pipefail
SRC="${1:?source dir (containing ogg/)}"
OUT="${2:-public/audio/piano}"
TARGET_DB=-20   # RMS of the first 0.5 s of every note
DUR=3.0
NOTES="A0 C1 D#1 F#1 A1 C2 D#2 F#2 A2 C3 D#3 F#3 A3 C4 D#4 F#4 A4 C5 D#5 F#5 A5 C6 D#6 F#6 A6 C7 D#7 F#7 A7 C8"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"
for n in $NOTES; do
  ffmpeg -nostdin -v error -y -i "$SRC/ogg/${n}v8.ogg" -ac 1 -ar 44100 \
    -af "silenceremove=start_periods=1:start_threshold=-60dB,atrim=0:$DUR,asetpts=N/SR/TB" "$TMP/$n.wav"
  rms=$(ffmpeg -nostdin -i "$TMP/$n.wav" -af "atrim=0:0.5,astats=measure_perchannel=none:measure_overall=RMS_level" -f null - 2>&1 | awk '/RMS level dB/ {v=$NF} END {print v}')
  gain=$(awk -v t="$TARGET_DB" -v r="$rms" 'BEGIN {printf "%.2f", t - r}')
  ffmpeg -nostdin -v error -y -i "$TMP/$n.wav" \
    -af "volume=${gain}dB,alimiter=limit=0.89:attack=2:release=50,afade=t=out:st=2.2:d=0.8" \
    -c:a libmp3lame -b:a 80k -ar 44100 -ac 1 -map_metadata -1 -id3v2_version 0 -write_id3v1 0 "$OUT/${n/\#/s}.mp3"
  echo "$n rms=$rms gain=${gain}dB"
done

# Manifest: note name -> MIDI number -> file.
{
  echo '{'
  echo '  "name": "Salamander Grand Piano V3 (Yamaha C5), velocity layer 8 of 16",'
  echo '  "author": "Alexander Holm",'
  echo '  "license": "CC-BY-3.0",'
  echo '  "licenseUrl": "https://creativecommons.org/licenses/by/3.0/",'
  echo '  "source": "https://archive.org/details/SalamanderGrandPianoV3",'
  echo '  "format": "audio/mpeg",'
  echo '  "durationSeconds": 3,'
  echo '  "maxBytes": 2000000,'
  echo '  "samples": ['
  first=1
  for n in $NOTES; do
    letter=${n:0:1}; rest=${n:1}; sharp=0
    if [[ $rest == \#* ]]; then sharp=1; rest=${rest:1}; fi
    case $letter in C) pc=0;; D) pc=2;; E) pc=4;; F) pc=5;; G) pc=7;; A) pc=9;; B) pc=11;; esac
    midi=$(( (rest + 1) * 12 + pc + sharp ))
    [ $first = 1 ] || echo ','
    first=0
    f="${n/\#/s}.mp3"
    # RMS of the first 0.5 s of the encoded file, as the browser will decode it (checked by tests/sampler.test.ts).
    db=$(ffmpeg -nostdin -i "$OUT/$f" -af "atrim=0:0.5,astats=measure_perchannel=none:measure_overall=RMS_level" -f null - 2>&1 | awk '/RMS level dB/ {v=$NF} END {printf "%.1f", v}')
    pk=$(ffmpeg -nostdin -i "$OUT/$f" -af "astats=measure_perchannel=none:measure_overall=Peak_level" -f null - 2>&1 | awk '/Peak level dB/ {v=$NF} END {printf "%.1f", v}')
    printf '    { "note": "%s", "midi": %d, "file": "%s", "rmsDb": %s, "peakDb": %s }' "$n" "$midi" "$f" "$db" "$pk"
  done
  echo
  echo '  ]'
  echo '}'
} > "$OUT/manifest.json"

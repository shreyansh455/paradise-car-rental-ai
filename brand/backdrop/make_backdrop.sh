#!/bin/sh
# Makes the app's moving background (PARADISE-ANDROID/assets/brand/drive-loop.mp4 + drive-still.jpg)
# from the owner's Thar clip (a 1080x1920, 10 s, 60 fps GIF; 87 MB, not kept in the repo).
#   usage: sh brand/backdrop/make_backdrop.sh /path/to/clip.gif
# - uses 0-8.6 s (the GIF dissolves into a dark frame after 8.67 s)
# - blurred (sigma 9 at 720p; was 12 until the owner asked for a little less) and slightly softened (saturation 0.85, contrast 0.95) once, here, so the phone does no live blur
# - the last 0.6 s cross-fades into the first 0.6 s, so the 8 s loop has no visible jump
# - H.264 720x1280 30 fps (each video frame makes the phone recomposite the screen; 30 halves that), CRF 19, ~1.9 MB; the theme-coloured wash is added in the app (DriveBackdrop.tsx)
set -e
IN="$1"; OUT="$(dirname "$0")/../../PARADISE-ANDROID/assets/brand"
GRADE="scale=720:1280:flags=lanczos,gblur=sigma=9,eq=saturation=0.85:contrast=0.95"
ffmpeg -y -t 8.6 -i "$IN" -t 0.6 -i "$IN" -filter_complex \
  "[0:v]trim=start=0.6,setpts=PTS-STARTPTS,fps=30,$GRADE,format=yuv420p[body];[1:v]trim=end=0.6,setpts=PTS-STARTPTS,fps=30,$GRADE,format=yuv420p[head];[body][head]xfade=transition=fade:duration=0.6:offset=7.4,format=yuv420p[v]" \
  -map "[v]" -an -c:v libx264 -preset slow -crf 19 -tune grain -profile:v high -level 4.2 -movflags +faststart "$OUT/drive-loop.mp4"
ffmpeg -y -ss 1.2 -i "$IN" -vf "$GRADE" -frames:v 1 -q:v 4 "$OUT/drive-still.jpg"

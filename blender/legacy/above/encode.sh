#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p ../build
set -euo pipefail
out=../build/DumbbellPress-Activation-Overhead.gif
ffmpeg -v error -y -threads 4 -framerate 20 -i 'out/f%03d.png' -filter_complex_threads 5 -filter_complex "[0:v]format=rgb24,split=2[video][base];[base]palettegen=stats_mode=full:max_colors=256:reserve_transparent=1[palette];[video][palette]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[out]" -map '[out]' -gifflags +offsetting+transdiff -loop 0 -final_delay 5 "$out"
ls -lh "$out"
ffprobe -loglevel error -show_entries stream=width,height,nb_frames,avg_frame_rate,duration -of csv=p=0 "$out"

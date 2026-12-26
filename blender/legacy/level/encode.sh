#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p ../build
set -euo pipefail
if [[ ${1:-final} == test ]]; then
 mkdir -p sample
 for i in 000 003 006 009 012 015 016 018 033 047; do ln -sf ../f$i.png sample/f$i.png;done
 source='sample/f*.png'
 out='demo.gif'
else
 for j in 032 034 035; do ln -sf f033.png f$j.png;done
 for j in 058 059; do ln -sf f000.png f$j.png;done
 source='f*.png'
 n=$(find . -maxdepth 1 -name 'f*.png' |wc -l)
 test "$n" = 60
 out=../build/DumbbellPress-Centered.gif
fi
ffmpeg -loglevel error -y -framerate 20 -pattern_type glob -i "$source" -filter_complex_threads 6 -filter_complex "[0:v]format=yuv444p,gblur=sigma=0.79,guided=radius=4:eps=0.0035:planes=7,scale=672:-2:flags=lanczos,unsharp=5:5:0.55,eq=saturation=1.075,format=rgb24,split=2[video][base];[base]palettegen=stats_mode=full:max_colors=256:reserve_transparent=1[palette];[video][palette]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[out]" -map '[out]' -gifflags +offsetting+transdiff -loop 0 -final_delay 5 "$out"
ls -lh "$out"
ffprobe -loglevel error -show_entries stream=width,height,nb_frames,avg_frame_rate,duration -of csv=p=0 "$out"

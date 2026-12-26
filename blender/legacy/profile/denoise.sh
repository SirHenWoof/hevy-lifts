#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p ../build
set -eu
mkdir -p clean
ffmpeg -nostdin -threads 2 -loglevel error -y -filter_threads 3 -framerate 20 -i 'frames/f%03d.png' -vf 'format=yuv444p,gblur=sigma=0.84,guided=radius=4:eps=0.0035:planes=7,scale=800:600:flags=lanczos,unsharp=5:5:0.52,eq=saturation=1.12,format=rgb24' -start_number 0 -threads 3 -compression_level 2 'clean/f%03d.png'

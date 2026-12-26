#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p ../build
set -eu
mkdir -p clean
ffmpeg -threads 2 -loglevel error -y -filter_threads 2 -framerate 20 -f image2pipe -vcodec png -i pipe:0 -vf 'format=yuv444p,gblur=sigma=0.79,guided=radius=4:eps=0.0032:planes=7,scale=800:502:flags=lanczos,unsharp=5:5:0.52,eq=saturation=1.12,format=rgb24' -start_number 0 -threads 3 -compression_level 2 'clean/f%03d.png'

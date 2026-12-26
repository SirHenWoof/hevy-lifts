#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p build
set -e
bold=${PRESS_BOLD_FONT:-$(fc-match -f "%{file}" "Manrope:style=Bold")}
reg=${PRESS_TEXT_FONT:-$(fc-match -f "%{file}" "Inter:style=Regular")}
filt="format=yuv444p,hqdn3d=4:3:5:5,nlmeans=s=9:p=5:r=5,gblur=sigma=0.68,eq=contrast=1.055:saturation=1.22,unsharp=5:5:.50,pad=800:800:0:94:color=0x09121F,
drawtext=fontfile=$bold:text='Dumbbell bench press':x=36:y=27:fontsize=37:fontcolor=0xF4F9FF,
drawtext=fontfile=$reg:text='Lower':x=w-tw-36:y=38:fontsize=22:fontcolor=0x8CD6FE:enable='lt(mod(n,45),23)',
drawtext=fontfile=$reg:text='Pause':x=w-tw-36:y=38:fontsize=22:fontcolor=0x8CD6FE:enable='between(mod(n,45),23,26)',
drawtext=fontfile=$reg:text='Press':x=w-tw-36:y=38:fontsize=22:fontcolor=0x8CD6FE:enable='gte(mod(n,45),27)',
drawbox=x=0:y=90:w=800:h=4:color=0x1A3457:t=fill,
drawbox=x=36:y=718:w=6:h=55:color=0x347DFF:t=fill,
drawbox=x=314:y=718:w=6:h=55:color=0x5FE4F9:t=fill,
drawtext=fontfile=$reg:text='PRIMARY':x=57:y=719:fontsize=15:fontcolor=0xA7BFD9,
drawtext=fontfile=$reg:text='SECONDARY':x=335:y=719:fontsize=15:fontcolor=0xA7BFD9,
drawtext=fontfile=$bold:text='Chest':x=57:y=747:fontsize=25:fontcolor=0xF2F6FC,
drawtext=fontfile=$bold:text='Shoulders and triceps':x=335:y=747:fontsize=25:fontcolor=0xF2F6FC"
if [ "$1" = "test" ];then
ffmpeg -hide_banner -loglevel error -y -i shot/rep_0043.png -filter_threads 3 -vf "$filt" still.png
else
test -f shot/rep_0087.png || { echo "Render the press sequence before encoding." >&2; exit 1; }
for i in 49 51; do ln -sf rep_0047.png shot/rep_00$i.png;done
ln -sf rep_0001.png shot/rep_0089.png
ffmpeg -loglevel error -y -framerate 15 -pattern_type glob -i 'shot/rep_*.png' -filter_complex_threads 7 -filter_complex "[0:v]$filt[base];color=c=0x3388FF:s=800x4:r=15:d=3[bar];[base][bar]overlay=x='-800+800*n/45':y=90:shortest=1,format=yuv420p[out]" -map '[out]' -an -c:v libx264 -threads 6 -preset fast -crf 15 rep.mp4
ffmpeg -loglevel error -y -stream_loop 2 -i rep.mp4 -c copy -movflags +faststart build/DumbbellPress.mp4
ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,nb_frames,duration -of default=nw=1 build/DumbbellPress.mp4
fi

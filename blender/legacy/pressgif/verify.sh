#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
mkdir -p ../build
set -euo pipefail
file=../build/DumbbellPress-Anatomy.gif
ffmpeg -v error -xerror -y -i "$file" -pix_fmt rgb24 -f framemd5 sequence.md5
awk -v c=0 '!/^#/ {if(!c){first=$NF}; h[$NF]++; ++c; last=$NF}END{print "Frames",c,"unique views",length(h),"first and last identical",first==last; if(c!=60 || length(h)<49 || first!=last) exit 1}' sequence.md5
ffmpeg -v error -y -i "$file" -vf 'select=eq(n\,0)+eq(n\,15)+eq(n\,23)+eq(n\,33)+eq(n\,44)+eq(n\,52),scale=300:-2,tile=3x2' -frames:v 1 review.png
xxd -l 15 "$file" || true
node -e "const b=require('fs').readFileSync(process.argv[1]),n=b.indexOf(Buffer.from('NETSCAPE2.0')); const x=b.readUInt16LE(n+13);console.log('Loop code',x);if(n<0||x!=0)process.exit(1)" "$file"

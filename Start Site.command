#!/bin/zsh
# Starts the website on this Mac and opens it. The Hevy key, if saved, is read from the Keychain and given to the server only.
cd "${0:A:h}" || exit 1
unset HEVY_API_KEY
NODE=tools/local/node/bin/node
[ -x "$NODE" ] || NODE="$(command -v node)"
[ -n "$NODE" ] || { print "Install Node.js 18 or newer from https://nodejs.org, then open this again."; exit 1; }
(sleep 1; open "http://127.0.0.1:${PORT:-8787}/") &
HEVY_API_KEY="$(security find-generic-password -s 'Hevy workout site' -a hevy-api-key -w 2>/dev/null)" exec "$NODE" server/hevy-server.cjs

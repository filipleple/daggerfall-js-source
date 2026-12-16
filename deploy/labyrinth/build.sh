#!/bin/sh
# Build everything for the labyrinth.629fm.com deploy, on a workstation (not the server: 458 MB RAM).
# Produces, in deploy/labyrinth/out/:
#   site.tar.gz   the static site for /daggerfall/ (no game data, no relay bundle, no CDN-loading lab pages)
#   relay.tar.gz  the relay image (docker save), tagged daggerfall-relay:<commit>
#   TAG           that tag
set -eu
cd "$(dirname "$0")/../.."
: "${VITE_PRIVATE_SERVER:=wss://labyrinth.629fm.com/daggerfall/relay}"
export VITE_PRIVATE_SERVER

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "tracked files are modified; commit first so the tag names what was built" >&2
  exit 1
fi
tag=$(git rev-parse --short=12 HEAD)
out=deploy/labyrinth/out
rm -rf "$out" && mkdir -p "$out"

npm ci
npm run build

# never ship the original game's data
if find dist -iname 'ARENA2' -o -iname '*.bsa' -o -iname '*.snd' -o -iname 'CITYDATA.*' | grep -q .; then
  echo "dist/ contains game data; refusing" >&2
  exit 1
fi

tar -C dist -czf "$out/site.tar.gz" \
  --exclude=./private \
  --exclude=./enhanced.html --exclude=./viewer.html --exclude=./mw-viewer.html \
  .

docker build -f deploy/labyrinth/Dockerfile -t "daggerfall-relay:$tag" .
docker save "daggerfall-relay:$tag" | gzip > "$out/relay.tar.gz"
echo "$tag" > "$out/TAG"
ls -lh "$out"
echo "built daggerfall-relay:$tag with relay $VITE_PRIVATE_SERVER"

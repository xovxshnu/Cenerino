#!/bin/sh
set -eu
cd "$(dirname "$0")"
npm run build:www
exec python3 server.py

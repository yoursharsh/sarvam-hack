#!/bin/sh
set -eu

DATA_DIR="$(dirname "${HISAB_DB_PATH:-/data/hisab.db}")"

if [ "$(id -u)" -eq 0 ]; then
    if [ -n "$DATA_DIR" ] && [ "$DATA_DIR" != "/" ] && [ "$DATA_DIR" != "." ]; then
        mkdir -p "$DATA_DIR"
        chown -R hisab:hisab "$DATA_DIR"
    fi
    exec setpriv --reuid=hisab --regid=hisab --init-groups -- "$@"
fi

exec "$@"

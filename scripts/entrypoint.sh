#!/bin/sh
set -eu

if [ "$(id -u)" = "0" ]; then
  data_directory="${NIGHTHAWK_DATA_DIR:-${RAILWAY_VOLUME_MOUNT_PATH:-/app/data}}"
  mkdir -p "$data_directory"
  chown -R nextjs:nodejs "$data_directory"
  exec su-exec nextjs:nodejs "$@"
fi

exec "$@"

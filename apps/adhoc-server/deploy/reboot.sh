#!/bin/sh
# Reboots the machine, unless hunters are on it or a release is coming in: then it says so and ends
# with 75. Run as root by scripts/servers.ts, from a copy of this directory. Looked at here and at
# the last moment, as hunters come and go.
#
#   sh reboot.sh [--drop-players]
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=SCRIPTDIR/lib.sh
. "$here/lib.sh"
take_lock 0
if [ "${1:-}" != --drop-players ] && [ -e "$ROOT/current" ] && systemctl is-active --quiet adhoc-server; then
  # As playersOf in scripts/servers/check.ts.
  # shellcheck disable=SC2016 # node's
  players="$(curl -fsS -m 10 http://127.0.0.1:8888/stats 2> /dev/null | node -e '
    const { clients } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    console.log(Object.values(clients).filter((c) => c.server == null && c.logins > 0).length);
  ' 2> /dev/null)" || players=unknown
  case "$players" in
  0) ;;
  unknown) echo "its server doesn't say how many players it has" && exit 75 ;;
  *) echo "it has $players players" && exit 75 ;;
  esac
fi
echo rebooting
systemctl --no-wall reboot
# With the lock, until that ends this: a release that waited for it would come in on the way down.
sleep 60
echo "the reboot didn't begin" >&2
exit 1

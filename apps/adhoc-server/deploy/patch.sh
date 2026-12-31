#!/bin/sh
# Takes the updates a machine takes by itself once a day, now: Debian's stable and security ones, and
# Node's. Run as root by scripts/servers.ts. What else a machine has is left
# alone, as it is every day. A new Node is used at once, with the players staying on; a new kernel
# only after a reboot, which this doesn't do.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=SCRIPTDIR/lib.sh
. "$here/lib.sh"

# The daily run, if it's at it now.
for try in $(seq 120); do
  case "$(systemctl is-active apt-daily.service apt-daily-upgrade.service || true)" in
  *activating*) ;;
  *) break ;;
  esac
  [ "$try" != 120 ] || {
    echo "the daily updates have been going on for 10 minutes: try again" >&2
    exit 1
  }
  sleep 5
done
apt_update
unattended-upgrade -v
sh "$here/service.sh" settings

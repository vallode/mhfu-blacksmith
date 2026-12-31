#!/bin/sh
# What a machine is like now, a "name value" line each, for scripts/servers.ts. Run as root, from a
# copy of this directory; changes nothing. Settings are given as hashes with the salt in $1, so no
# secret leaves the machine: hash(salt + value).
set -eu
salt="${1:?usage: facts.sh <salt>}"
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=SCRIPTDIR/lib.sh
. "$here/lib.sh"

hash() { sha256sum | cut -d' ' -f1; }

while read -r mode _ dest || [ -n "$mode" ]; do
  case "$mode" in "#"* | "") continue ;; esac
  if [ -e "$dest" ]; then echo "file $dest $(stat -c '%a %U:%G' "$dest") $(hash < "$dest")"; fi
done < "$here/files.txt"

if [ -e "$ENV" ]; then
  echo "env-mode $(stat -c '%a %U:%G' "$ENV")"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
    "#"* | "") ;;
    *=*) echo "setting ${line%%=*} $(printf '%s%s' "$salt" "${line#*=}" | hash)" ;;
    esac
  done < "$ENV"
fi

# shellcheck disable=SC1091
echo "os $(. /etc/os-release && echo "$PRETTY_NAME")"
echo "kernel $(uname -r | cut -d- -f1)"
echo "boot $(cat /proc/sys/kernel/random/boot_id) $(systemctl show -p UserspaceTimestamp --value)"
echo "node $(node -v 2> /dev/null || echo none)"
# As the kernel has them, whatever a file says.
sed -n 's/^\([a-z][a-z0-9_.]*\) *=.*/\1/p' "$here/files/sysctl.conf" | while read -r key; do
  echo "sysctl $key $(sysctl -n "$key" 2> /dev/null | tr '\t' ' ' || true)"
done
echo "congestion $(cat /proc/sys/net/ipv4/tcp_congestion_control)"
echo "swap $(awk '/^SwapTotal/ { printf "%.1f GB", $2 / 1048576 }' /proc/meminfo)"
if grep -q "^$SWAP " /proc/swaps && [ -e "$SWAP" ] && grep -q "^${SWAP}[[:space:]]" /etc/fstab; then
  echo "swapfile $(stat -c '%s %a' "$SWAP")"
fi
echo "passwords $(sshd_for root 2> /dev/null | awk '$1 ~ /^(password|kbdinteractive)authentication$/ { seen = 1; if ($2 != "no") on = 1 } END { print !seen ? "unknown" : on ? "on" : "off" }')"
if sshd_stale; then echo "sshd-stale yes"; fi
echo "daily-updates $(systemctl is-enabled apt-daily.timer apt-daily-upgrade.timer 2> /dev/null | sort -u | xargs)"
echo "lock $(stat -c %U "$ROOT/.lock" 2> /dev/null || echo none)"
keys=/home/deploy/.ssh/authorized_keys
if [ -s "$keys" ]; then
  echo "deploy-key $(stat -c '%a %U' "$keys") $(grep -vc '^command="/usr/local/bin/adhoc-server-receive",restrict ' "$keys" || true)"
fi
echo "updates $(apt-get -s -q --with-new-pkgs upgrade 2> /dev/null | grep -c '^Inst ' || true)"
if [ -e /run/reboot-required ]; then echo "reboot yes"; fi

echo "service $(systemctl is-active adhoc-server || true)"
case "$(systemctl is-active adhoc-servers || true)" in active | activating) echo "busy yes" ;; esac
echo "enabled $(systemctl is-enabled adhoc-server 2> /dev/null || true)"
echo "stale $(stale | xargs)"
# A reload keeps the sandbox the service was started in (ProtectClock= and such).
since="$(systemctl show --timestamp=unix -p ActiveEnterTimestamp --value adhoc-server | tr -d @)"
if [ -n "$since" ] && [ -e "$UNIT" ] && [ "$since" -lt "$(stat -c %Y "$UNIT")" ]; then echo "old-unit yes"; fi
if [ -L "$ROOT/current" ]; then
  echo "current $(basename "$(readlink "$ROOT/current")")"
  echo "released $(($(date +%s) - $(stat -c %Y "$ROOT/current")))"
fi
# (Not echo, which reads the backslashes in it.)
stats="$(curl -fsS -m 5 http://127.0.0.1:8888/stats 2> /dev/null)" || stats=null
printf 'stats %s\n' "$stats"

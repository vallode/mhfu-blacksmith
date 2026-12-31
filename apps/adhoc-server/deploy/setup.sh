#!/bin/sh
# Makes a machine (Debian 12+; not Ubuntu, whose needrestart restarts the server at its
# daily updates) what every ad hoc server's machine is. The first
# time, run as root from a copy of this directory:
#
#   ssh root@<server> rm -rf adhoc-deploy
#   scp -r apps/adhoc-server/deploy root@<server>:adhoc-deploy
#   ssh root@<server> "sh adhoc-deploy/setup.sh '<the deploy key's public half>'"
#
# After it, GitHub Actions (.github/workflows/deploy.yml) sends each release, and
# `pnpm --filter adhoc-server servers apply` runs this again on every machine that differs from
# what's here. Running it again changes only what differs, without the key keeps the one there is,
# and drops nobody. Stopped halfway, at any point, it leaves a working machine, and running it again
# does the rest: a file is replaced whole or not at all, and the service comes last (service.sh).
#
# It installs Node 26 (the active LTS) from NodeSource's apt repository, so
# it updates with the system's other packages (Debian and Ubuntu ship older
# ones), and has automatic updates take Node too; makes two users
# (adhoc runs the server and owns nothing; deploy receives releases and can
# only run receive.sh, and reload or restart the service through sudo), installs the files in
# files.txt, lets deploy and root log in if sshd has an AllowUsers list, turns password logins off and root's with
# a key on, makes 2 GB of swap, gives the service its unit and settings, and opens 27312 to 27314 in ufw if ufw is on.
set -eu

AUTHORIZED=/home/deploy/.ssh/authorized_keys
KEY="${1:-}"
# A key is one authorized_keys line: reject embedded newlines so it can't
# inject extra lines or options into authorized_keys.
nl='
'
cr="$(printf '\r')"
case "$KEY" in
*"$nl"* | *"$cr"*)
  echo "the deploy key must be a single line (no newlines or carriage returns)" >&2
  exit 2
  ;;
esac
[ "$(id -u)" = 0 ] || {
  echo "run it as root" >&2
  exit 2
}
case "$KEY" in
ssh-ed25519\ * | ssh-rsa\ * | ecdsa-*) ;;
*)
  [ -z "$KEY" ] && [ -s "$AUTHORIZED" ] || {
    echo "usage: sh setup.sh \"ssh-ed25519 AAAA... comment\"" >&2
    exit 2
  }
  ;;
esac
# shellcheck disable=SC1091
[ "$(. /etc/os-release && echo "$ID")" = debian ] || {
  echo "it's for Debian: on Ubuntu, needrestart would restart the server at the daily updates" >&2
  exit 2
}
here="$(cd "$(dirname "$0")" && pwd)"
# Who has to be able to log in after this, besides root, whom scripts/servers.ts logs in as.
me="${SUDO_USER:-root}"
# shellcheck source=SCRIPTDIR/lib.sh
. "$here/lib.sh"
keep_old

reload_sshd() { systemctl reload ssh 2> /dev/null || systemctl reload sshd; }

# Only what's missing: updates are patch.sh's.
missing=
for package in ca-certificates curl procps sudo unattended-upgrades; do
  dpkg-query -W -f '${Status}\n' "$package" 2> /dev/null | grep -qx 'install ok installed' || missing="$missing $package"
done
if [ -n "$missing" ]; then
  apt_update
  # shellcheck disable=SC2086 # a word each
  apt install -y $missing
fi
visudo -cf "$here/files/sudoers" > /dev/null

id adhoc > /dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin adhoc
id deploy > /dev/null 2>&1 || useradd --system --create-home --home-dir /home/deploy --shell /bin/sh deploy
install -d -o deploy -g deploy -m 755 "$ROOT"
as_deploy mkdir -p -m 755 "$ROOT/releases"
install -d -m 755 /etc/apt/keyrings

while read -r mode file dest <&3 || [ -n "$mode" ]; do
  case "$mode" in "#"* | "") continue ;; esac
  case "$dest" in
  "$UNIT") ;; # service.sh's
  /etc/ssh/*)
    # Only if there's still a way in without a password.
    for user in "$me" root; do
      [ -s "$(getent passwd "$user" | cut -d: -f6)/.ssh/authorized_keys" ] || {
        echo "NOT turning off password logins: $user has no SSH key here. Add one and run this again." >&2
        continue 2
      }
    done
    put "$mode" "$here/$file" "$dest"
    if [ -n "$changed" ]; then
      if ! sshd -t; then
        put_back "$dest"
        echo "sshd didn't accept $dest; it's as it was" >&2
        exit 1
      fi
      reload_sshd
    fi
    ;;
  /etc/sysctl.d/*)
    put "$mode" "$here/$file" "$dest"
    if ! sysctl -q -p "$dest"; then
      put_back "$dest"
      sysctl -q --system > /dev/null 2>&1 || true
      echo "the kernel didn't take $dest; it's as it was" >&2
      exit 1
    fi
    ;;
  *)
    put "$mode" "$here/$file" "$dest"
    ;;
  esac
done 3< "$here/files.txt"

# NodeSource's nodejs over the distribution's, whatever their versions (files/nodesource.pref).
wanted="$(sed -n 's|.*/node_\([0-9]*\)\.x.*|\1|p' "$here/files/nodesource.sources")"
node_major() { node -p 'process.versions.node.split(".")[0]' 2> /dev/null || echo none; }
# Only another major version: updates are patch.sh's.
if [ "$(node_major)" != "$wanted" ]; then
  apt_update
  # (Named, so that an older one is taken too.)
  apt install -y --allow-downgrades "nodejs=$wanted.*"
fi
if [ "$(node_major)" != "$wanted" ]; then
  echo "Node $(node_major) got installed, not $wanted" >&2
  exit 1
fi

if [ -e /home/deploy/.ssh ]; then chown -h deploy:deploy /home/deploy/.ssh; fi
as_deploy mkdir -p -m 700 /home/deploy/.ssh
as_deploy chmod 700 /home/deploy/.ssh
is="$(stat -c '%a %U' "$AUTHORIZED" 2> /dev/null || true)"
if [ -n "$KEY" ] || [ "$is" != "600 deploy" ]; then
  if [ -n "$KEY" ]; then
    printf 'command="/usr/local/bin/adhoc-server-receive",restrict %s\n' "$KEY" > "$old/key"
  elif ! grep '^command="/usr/local/bin/adhoc-server-receive",restrict ' "$AUTHORIZED" > "$old/key"; then
    echo "$AUTHORIZED has no key that setup.sh put there: give it again" >&2
    exit 1
  fi
  # shellcheck disable=SC2016 # that sh's
  as_deploy sh -c 'umask 077; rm -f "$1.new"; cat > "$1.new" && mv -f "$1.new" "$1"' sh "$AUTHORIZED" < "$old/key"
fi

# If sshd only lets some users in (AllowUsers), let deploy and root in too:
# AllowUsers lines add up, wherever they are. Without any, everyone may log in
# already, and adding one would shut the others out.
sshd_for deploy > "$old/sshd"
allowed="$(grep -i '^allowusers ' "$old/sshd" || true)"
if [ -n "$allowed" ] && ! { echo "$allowed" | grep -Eqix 'allowusers deploy(@.*)?' && echo "$allowed" | grep -Eqix 'allowusers root(@.*)?'; }; then
  dropin=/etc/ssh/sshd_config.d/adhoc-server.conf
  echo 'AllowUsers deploy root' > "$old/allow"
  put 644 "$old/allow" "$dropin"
  if ! sshd -t; then
    put_back "$dropin"
    echo "sshd didn't accept $dropin; it's as it was" >&2
    exit 1
  fi
  reload_sshd
fi
# From a run that ended before it got to that.
if sshd_stale; then
  sshd -t
  reload_sshd
fi

# Swap, so that a machine short of memory slows down rather than ends something: one file, the same size
# on every machine. One of another size (Vultr's image has one) goes only once the new one is made;
# swapoff fails, leaving it on, if what's in it doesn't fit in memory.
swap_on() { grep -q "^$SWAP " /proc/swaps; }
if [ "$(stat -c %s "$SWAP" 2> /dev/null || echo 0)" != $((SWAP_MB * 1048576)) ]; then
  rm -f "$SWAP.new"
  if ! (umask 077 && fallocate -l "${SWAP_MB}M" "$SWAP.new"); then
    echo "there's no room for $SWAP_MB MB of swap; it's as it was" >&2
    exit 1
  fi
  mkswap "$SWAP.new" > /dev/null
  if swap_on; then swapoff "$SWAP"; fi
  mv "$SWAP.new" "$SWAP"
  echo "changed $SWAP"
fi
chown root:root "$SWAP"
chmod 600 "$SWAP"
if ! swap_on && ! swapon "$SWAP" 2> /dev/null; then
  # The right size, and not swap.
  mkswap "$SWAP" > /dev/null
  swapon "$SWAP"
fi
if ! grep -q "^${SWAP}[[:space:]]" /etc/fstab; then
  # (awk ends the last line, if it had no end.)
  awk -v line="$SWAP none swap sw 0 0" '{ print } END { print line }' /etc/fstab > "$old/fstab.next"
  put 644 "$old/fstab.next" /etc/fstab
fi

if command -v ufw > /dev/null && ufw status | grep -q "Status: active"; then
  for port in 27312 27313 27314; do ufw allow "$port/tcp" > /dev/null; done
fi
systemctl enable --now apt-daily.timer apt-daily-upgrade.timer

sh "$here/service.sh"
systemctl enable adhoc-server

echo
echo "Done."
if [ -n "$KEY" ]; then
  echo "Set the GitHub secret ADHOC_SERVER_HOST_KEY, and hostKey in scripts/servers/list.ts, to this machine's host key:"
  cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub
fi

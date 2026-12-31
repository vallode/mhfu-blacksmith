# shellcheck shell=sh
# What setup.sh, service.sh, patch.sh and facts.sh share. Each reads it first, with $here set.
# shellcheck disable=SC2034 # used by those
ROOT=/opt/adhoc-server
ENV=/etc/adhoc-server.env
UNIT=/etc/systemd/system/adhoc-server.service
# The unit as it was when the server was last started, rather than reloaded (its ExecStartPre).
STARTED=/run/adhoc-server.started
SWAP=/swapfile
SWAP_MB=2048
old=
changed=
# (needrestart, where it is, would restart the server itself after an update.)
export DEBIAN_FRONTEND=noninteractive LC_ALL=C NEEDRESTART_SUSPEND=1
# Nothing here asks.
exec < /dev/null

# A folder for what was there before, and for what's being made: in memory, so that settings kept
# there are gone after a crash too.
keep_old() {
  old="$(mktemp -d /run/adhoc-setup.XXXXXX)"
  trap 'rm -rf "$old" "$SWAP.new"' EXIT
  trap 'exit 1' HUP INT TERM PIPE
}

# put <mode> <file> <destination>: sets `changed` if it wasn't so already. Every step says itself what
# its failure means: `set -e` is off in a function that's called in a condition.
put() {
  changed=
  if cmp -s "$2" "$3" && [ "$(stat -c '%a %U:%G' "$3")" = "$1 root:root" ]; then return 0; fi
  was="$old/$(basename "$3")"
  if [ -e "$3" ]; then
    cp -p "$3" "$was.was" || exit 1
  else
    : > "$was.none" || exit 1
  fi
  # Beside it, whole and on the disk, then renamed. (sudo, sshd, apt and systemd pass over a name
  # that ends in .new.)
  if ! { install -o root -g root -m "$1" "$2" "$3.new" && sync "$3.new" && mv "$3.new" "$3"; }; then
    rm -f "$3.new"
    echo "couldn't write $3; it's as it was" >&2
    exit 1
  fi
  changed=1
  echo "changed $3"
}

# sshd's settings as they'd be for a user logging in: with a Match block it wants to know whom.
sshd_for() { sshd -T -C "user=$1,host=localhost,addr=127.0.0.1,laddr=127.0.0.1,lport=22"; }

# Whether sshd's files are newer than what the running one read.
sshd_stale() {
  since="$(systemctl show --timestamp=unix -p StateChangeTimestamp --value ssh | tr -d @)"
  [ -n "$since" ] || return 1
  for file in /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf; do
    if [ "$(stat -c %Y "$file" 2> /dev/null || echo 0)" -gt "$since" ]; then return 0; fi
  done
  return 1
}

# put_back <destination>: as it was before put, if put changed it.
put_back() {
  was="$old/$(basename "$1")"
  if [ -e "$was.was" ]; then
    cp -p "$was.was" "$1.new" && mv "$1.new" "$1"
  elif [ -e "$was.none" ]; then
    rm -f "$1"
  fi
}

# In deploy's own folders, as deploy: root would follow a link put there.
as_deploy() { runuser -u deploy -- "$@"; }

# take_lock [seconds]: not while a release is coming in, nor the other way round: receive.sh, which
# runs as deploy, holds the same lock. Held only while the service changes. 75: it wasn't to be had.
take_lock() {
  if [ -e "$ROOT/.lock" ]; then chown -h deploy:deploy "$ROOT/.lock"; fi
  as_deploy touch "$ROOT/.lock"
  exec 9< "$ROOT/.lock"
  flock -w "${1:-300}" 9 || {
    echo "a release is coming in: try again"
    exit 75
  }
}

# apt-get, waiting for whoever else is at it, and keeping settings files that were changed.
apt() {
  apt-get -q -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef \
    -o Dpkg::Options::=--force-confold "$@"
}

# What an install that was cut off left: apt does nothing before that. dpkg doesn't wait for whoever
# else is at it.
dpkg_finish() {
  for _ in $(seq 60); do
    if said="$(dpkg --force-confdef --force-confold --configure -a 2>&1)"; then return 0; fi
    case "$said" in
    *lock*) sleep 10 ;;
    *) break ;;
    esac
  done
  echo "$said" >&2
  return 1
}

# The package lists have a lock of their own, which apt doesn't wait for. One that can't be read, as
# another program's, doesn't keep the others' packages back.
apt_update() {
  dpkg_finish
  for try in 1 2 3; do
    if apt update -o APT::Update::Error-Mode=any; then return 0; fi
    [ "$try" = 3 ] || sleep 10
  done
  echo "NOT all package lists could be read: what's in those isn't updated"
  apt update
}

# What the running server is behind on, a word each: node (an update replaced the file it runs),
# unit, settings (written since it started). A reload gets it up to date.
stale() {
  pid="$(systemctl show -p MainPID --value adhoc-server)"
  age="$(ps -o etimes= -p "${pid:-0}" 2> /dev/null | tr -d ' ')"
  [ -n "$age" ] || return 0
  case "$(readlink "/proc/$pid/exe" || true)" in *"(deleted)") echo node ;; esac
  # (2: etimes is in whole seconds.)
  since=$(($(date +%s) - age + 2))
  if [ "$(systemctl show -p NeedDaemonReload --value adhoc-server)" = yes ] \
    || [ "$(stat -c %Y "$UNIT" 2> /dev/null || echo 0)" -gt "$since" ]; then echo unit; fi
  if [ "$(stat -c %Y "$ENV" 2> /dev/null || echo 0)" -gt "$since" ]; then echo settings; fi
}

# The lines of a unit that a reload leaves as they were when the server was started: all of [Service]
# but those that systemd or the reload applies. (Not ExecStart=: the next server is started with the
# running one's Node and flags. Whole names: MemoryDenyWriteExecute= isn't one. A new
# line counts until it's added here.)
start_lines() {
  sed -n '/^\[Service\]/,/^\[Install\]/p' "$1" \
    | grep -Ev '^(#|$|\[|(ExecStartPre|ExecReload|PIDFile|Environment|EnvironmentFile|Restart|RestartSec|MemoryMax)=)'
}

# Whether the running server was started with other such lines than its unit has now: its sandbox, say.
old_unit() {
  [ "$(systemctl show -p MainPID --value adhoc-server)" != 0 ] || return 1
  # A unit from before it kept that: a restart wouldn't tell either, and `apply` comes first.
  grep -qs "^ExecStartPre=.*$STARTED" "$UNIT" || return 1
  [ -e "$STARTED" ] || return 0
  [ "$(start_lines "$STARTED")" != "$(start_lines "$UNIT")" ]
}

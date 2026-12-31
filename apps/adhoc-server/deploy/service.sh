#!/bin/sh
# Gives the service its unit and settings, and the server the Node that's installed, without dropping
# anyone: it's reloaded, and only if something changed. If it won't take that, it runs on, and its
# unit and settings are put back. (One that was down already has nothing to go back to: they stay.) Run as root from a copy of this directory, by setup.sh and
# scripts/servers.ts:
#
#   sh service.sh            the unit, and the settings in `settings` beside this, if it's there
#                            (NAME=value lines, or NAME to be rid of one; the others stay as they are)
#   sh service.sh settings   those settings alone
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=SCRIPTDIR/lib.sh
. "$here/lib.sh"
keep_old
# It may hold a secret: into memory, and gone however this ends.
settings=
if [ -e "$here/settings" ]; then
  settings="$old/settings"
  mv "$here/settings" "$settings"
fi
take_lock
reload=
# Until the server has taken them, however this ends.
pending=1
undo() {
  pending=
  put_back "$ENV" || echo "COULDN'T PUT BACK $ENV" >&2
  # The server may take the change yet (cut off, or slow to answer): settings newer than its start
  # have it reloaded by the next run (stale, in lib.sh).
  if [ -e "$ENV" ]; then touch "$ENV"; fi
  put_back "$UNIT" || echo "COULDN'T PUT BACK $UNIT" >&2
  systemctl daemon-reload || echo "systemd didn't read its units again (systemctl daemon-reload)" >&2
}
trap '[ -z "$pending" ] || undo; rm -rf "$old"' EXIT

if [ "${1:-}" != settings ]; then
  # A server started before the unit kept $STARTED itself: with no rights at all (CapBnd) it has the
  # sandbox of the unit that's here. Goes once each machine's server has been started since.
  pid="$(systemctl show -p MainPID --value adhoc-server)"
  if [ ! -e "$STARTED" ] && [ -e "$UNIT" ] && grep -Eqs '^CapBnd:[[:space:]]*0+$' "/proc/$pid/status"; then
    install -m 644 "$UNIT" "$STARTED"
  fi
  put 644 "$here/adhoc-server.service" "$UNIT"
  if [ -n "$changed" ]; then
    systemctl daemon-reload
    # One that crashed and came back between these two has the old unit, and a copy of the new.
    [ "$(systemctl show -p MainPID --value adhoc-server)" = "$pid" ] || rm -f "$STARTED"
  fi
  reload="$changed"
fi

# They hold secrets; systemd reads them as root.
umask 077
if [ -n "$settings" ]; then
  if [ -e "$ENV" ]; then cp "$ENV" "$old/now"; else : > "$old/now"; fi
  if [ -s "$settings" ]; then
    # Each in place of the line it had, the new ones at the end; a name alone takes its line out.
    awk '
      { at = index($0, "="); name = at ? substr($0, 1, at - 1) : $0 }
      NR == FNR { value[name] = $0; if (!at) done[name] = 1; else order[++n] = name; next }
      name in value { if (!(name in done)) print value[name]; done[name] = 1; next }
      { print }
      END { for (i = 1; i <= n; i++) if (!(order[i] in done)) print value[order[i]] }
    ' "$settings" "$old/now" > "$old/next"
  else
    cp "$old/now" "$old/next"
  fi
  put 600 "$old/next" "$ENV"
  reload="$reload$changed"
elif [ -e "$ENV" ]; then
  chown root:root "$ENV"
  chmod 600 "$ENV"
fi

systemctl daemon-reload
# A new machine: its server starts with the first release.
[ -e "$ROOT/current" ] || {
  pending=
  exit 0
}
is="$(systemctl is-active adhoc-server || true)"
case "$is" in
inactive | deactivating)
  pending=
  echo "NOT started: somebody stopped the server (systemctl start adhoc-server)"
  exit 0
  ;;
active | reloading) ;; # (A reload that's going on ends before the next.)
*)
  # It crashed.
  pending=
  systemctl restart adhoc-server
  exit 0
  ;;
esac
behind="$(stale | xargs)"
if [ -n "$reload$behind" ]; then
  if ! systemctl reload adhoc-server; then
    undo
    if [ -n "$reload" ]; then
      echo "The server didn't take the change (journalctl -u adhoc-server says why): its unit and settings are as they were." >&2
    elif [ "${behind#node}" != "$behind" ]; then
      echo "The server doesn't start on the Node that's installed now, $(node -v) (journalctl -u adhoc-server says why). It runs on, on the one before, until it's next started." >&2
    else
      echo "The server doesn't take its unit and settings, left by a run that was cut off (journalctl -u adhoc-server says why). It runs on, but wouldn't start with them: put them right." >&2
    fi
    exit 1
  fi
  echo "reloaded the server"
fi
pending=

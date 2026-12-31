#!/bin/sh
# Puts a backup of the links' database (src/backup.ts) back: linked hunters,
# marks and leaderboards. Run as root on the home server's machine:
#
#   sh restore.sh --check <links-….db.gz>   say what's in it, change nothing
#   sh restore.sh <links-….db.gz>           put it in place of links.db
#
# The database there now is kept beside it, as links.db.before-<time>. The
# server is stopped meanwhile, a few seconds, which drops everyone on it. On a
# new machine, run it after setup.sh and before the first release. See
# docs/adhoc-recovery.md.
set -eu

DIR="${STATE_DIR:-/var/lib/adhoc-server}"
check=
if [ "${1:-}" = --check ]; then
  check=1
  shift
fi
file="${1:-}"
[ -n "$file" ] && [ -f "$file" ] || {
  echo "usage: sh restore.sh [--check] <links-….db.gz>" >&2
  exit 2
}
[ -n "$check" ] || [ "$(id -u)" = 0 ] || {
  echo "run it as root" >&2
  exit 2
}

if [ -z "$check" ] && grep -qs '^LINK_DB=' /etc/adhoc-server.env; then
  echo "LINK_DB in /etc/adhoc-server.env names another database: put the backup there by hand" >&2
  exit 1
fi

tmp="$(mktemp -d)"
stopped=
before=
# However it ends: a server this stopped runs again, on the old database if the new one isn't there.
finish() {
  # Nothing ends this early: not a second Ctrl-C, nor a terminal that's gone.
  set +e
  trap '' HUP INT TERM
  rm -rf "$tmp"
  [ -n "$check" ] || rm -f "$DIR/links.db.restoring"
  [ -n "$stopped" ] || return 0
  if [ -n "$before" ] && [ -e "$DIR/$before" ] && [ ! -e "$DIR/links.db" ]; then
    for end in -wal -shm ""; do
      [ ! -e "$DIR/$before$end" ] || mv "$DIR/$before$end" "$DIR/links.db$end"
    done
    echo "not restored: the database from before is back" >&2
  fi
    # Does nothing on a new machine, which has no release yet.
  systemctl start adhoc-server
  [ -e /opt/adhoc-server/current ] || return 0
  sleep 3
  systemctl is-active --quiet adhoc-server || {
    echo "THE SERVER ISN'T RUNNING: see journalctl -u adhoc-server" >&2
    exit 1
  }
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
# With nobody left to read it, an echo fails, which ends in finish: the signal would skip that.
trap '' PIPE
gunzip -c "$file" > "$tmp/links.db"
DB="$tmp/links.db" node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite";
  const db = new DatabaseSync(process.env.DB);
  const { integrity_check: said } = db.prepare("PRAGMA integrity_check").get();
  if (said !== "ok") throw new Error(`damaged: ${said}`);
  const count = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
  console.log(`sound: ${count("hunters")} hunters, ${count("marks")} marks, ${count("hunts")} hunts`);
  db.close();
'
[ -z "$check" ] || exit 0

install -d -o adhoc -g adhoc -m 700 "$DIR"
# Written before the server stops, so what's left after is only renaming.
install -o adhoc -g adhoc -m 600 "$tmp/links.db" "$DIR/links.db.restoring"
# No release or change of settings starts it meanwhile: they hold this lock too (receive.sh, lib.sh).
root=/opt/adhoc-server
if [ -d "$root" ]; then
  # (Made as deploy, whose folder it is: root would follow a link there.)
  if [ -e "$root/.lock" ]; then chown -h deploy:deploy "$root/.lock"; fi
  runuser -u deploy -- touch "$root/.lock"
  exec 9< "$root/.lock"
  flock -w 300 9 || {
    echo "a release has been coming in for 5 minutes: try again" >&2
    exit 1
  }
fi
# Whatever its state: one that keeps crashing is between two starts, not active.
stopped=1
systemctl stop adhoc-server
before="links.db.before-$(date -u +%Y%m%dT%H%M%SZ)"
# With its -wal, if the server ended without closing it: the newest changes are there.
for end in "" -wal -shm; do
  [ ! -e "$DIR/links.db$end" ] || mv "$DIR/links.db$end" "$DIR/$before$end"
done
mv "$DIR/links.db.restoring" "$DIR/links.db"
[ ! -e "$DIR/$before" ] || echo "the one before is $DIR/$before"
echo "restored $(basename "$file")"

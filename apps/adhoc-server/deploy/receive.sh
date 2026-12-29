#!/bin/sh
# The one command GitHub Actions' deploy key can run on the server: setup.sh
# installs this as /usr/local/bin/adhoc-server-receive and names it in the
# key's authorized_keys line (command=...,restrict), so a leaked key can only
# hand the server a release. sshd passes what the client asked for in
# SSH_ORIGINAL_COMMAND:
#
#   release <commit>   read server.mjs from stdin and switch to it, with the
#                      players staying on (src/handover.ts); if it doesn't
#                      answer within 15 s, switch back
#   status             the running release and the server's stats
set -eu

ROOT=/opt/adhoc-server
KEEP=5

# What's running answers on its stats port, naming its release.
running() {
  curl -fsS -m 2 http://127.0.0.1:8888/stats 2>/dev/null | grep -q "\"release\":\"$1\""
}

answers() {
  for _ in $(seq 1 15); do
    if running "$1"; then return 0; fi
    sleep 1
  done
  return 1
}

point_at() {
  ln -sfn "$1" "$ROOT/current.new"
  mv -T "$ROOT/current.new" "$ROOT/current"
}

# The running server hands over to the release `current` points at; one that
# isn't running is started. Fails, with the last release still running, if the
# new one doesn't start.
take_over() {
  if systemctl is-active --quiet adhoc-server; then
    sudo -n /usr/bin/systemctl reload adhoc-server
  else
    sudo -n /usr/bin/systemctl restart adhoc-server
  fi
}

# No pathname expansion: glob characters in SSH_ORIGINAL_COMMAND must not
# expand against the filesystem. Nothing in this script needs globbing.
set -f
# shellcheck disable=SC2086 # split the command into words on purpose
set -- ${SSH_ORIGINAL_COMMAND:-}
case "${1:-}" in
release)
  commit="${2:-}"
  if ! printf '%s' "$commit" | grep -Eq '^[0-9a-f]{7,40}$'; then
    echo "release wants a commit hash" >&2
    exit 2
  fi
  # One release at a time.
  exec 9>"$ROOT/.lock"
  flock 9
  dir="$ROOT/releases/$commit"
  rm -rf "$dir.new"
  mkdir -p "$dir.new"
  trap 'rm -rf "$dir.new"' EXIT
  head -c 20000000 > "$dir.new/server.mjs"
  chmod 644 "$dir.new/server.mjs"
  node --check "$dir.new/server.mjs"
  rm -rf "$dir"
  mv "$dir.new" "$dir"
  previous="$(readlink "$ROOT/current" || true)"
  point_at "$dir"
  if take_over && answers "$commit"; then
    echo "Released $commit."
  else
    echo "$commit didn't come up; its log:" >&2
    journalctl -u adhoc-server -n 30 --no-pager >&2 || true
    if [ -n "$previous" ] && [ "$previous" != "$dir" ] && [ -d "$previous" ]; then
      point_at "$previous"
      # Still running, and its players with it, if the new one never took over.
      if running "$(basename "$previous")"; then
        echo "$(basename "$previous") is still running: nobody was dropped." >&2
      else
        sudo -n /usr/bin/systemctl restart adhoc-server
        echo "Switched back to $(basename "$previous")." >&2
      fi
      rm -rf "$dir"
    fi
    exit 1
  fi
  # Keep the newest few, and always the one running. (Release names are commit hashes.)
  # shellcheck disable=SC2012
  ls -1t "$ROOT/releases" | tail -n +$((KEEP + 1)) | while read -r old; do
    [ "$ROOT/releases/$old" = "$dir" ] || rm -rf "${ROOT:?}/releases/$old"
  done
  ;;
status)
  echo "current: $(basename "$(readlink "$ROOT/current" || echo none)")"
  echo "service: $(systemctl is-active adhoc-server || true)"
  curl -fsS -m 2 http://127.0.0.1:8888/stats || true
  echo
  ;;
*)
  echo "usage: release <commit> < server.mjs | status" >&2
  exit 2
  ;;
esac

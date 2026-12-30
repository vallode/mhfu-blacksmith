#!/usr/bin/env bash
# What GitHub Actions (.github/workflows/deploy.yml) runs to give one machine a
# release, and to see how it does there before the other machines get it:
#
#   release.sh before                    reads how the server is doing, to compare with
#                                        later, and says which release to put back should
#                                        the new one go wrong (the step's `previous`)
#   release.sh send <commit> <file>      sends the release: receive.sh switches to it
#   release.sh watch <commit>            fails if it goes wrong within LOOKS looks
#   release.sh astray <new> <previous>   whether the machine needs the one from before
#                                        back (the step's `astray`); SENT is how the
#                                        step that sent the new one ended
#   release.sh back <new> <previous> <file>
#                                        sends the one from before again, up to 3 times
#
# From the environment: SERVER (its name here), HOST, SSH_KEY and HOST_KEY.
#
# It reads the machine with receive.sh's `status`, which has players' names and
# addresses in it. The repository's logs are public: nothing but counts is
# printed here. What receive.sh says is let through: it prints the journal when a
# release doesn't start, but the deploy user may not read that. Keep it so.
set -euo pipefail

# How often a release is looked at, and this many seconds apart: 5 minutes.
LOOKS="${LOOKS:-21}"
EVERY_S="${EVERY_S:-15}"
# What may be the network's doing has to be wrong this many times in a row.
PATIENCE="${PATIENCE:-4}"
STATUS_PORT="${STATUS_PORT:-27314}"
BEFORE="${RUNNER_TEMP:?}/adhoc-before.json"

for name in SERVER HOST SSH_KEY HOST_KEY; do
  if [ -z "${!name:-}" ]; then
    echo "::error::The ${SERVER:-server}'s environment has no $name (deploy.yml names its secrets)."
    exit 1
  fi
done

# The key is on disk only while this runs.
dir="$(mktemp -d "$RUNNER_TEMP/ssh.XXXXXX")"
trap 'rm -rf "$dir"' EXIT
(umask 077 && printf '%s\n' "$SSH_KEY" > "$dir/key")
printf '%s %s\n' "$HOST" "$HOST_KEY" > "$dir/known_hosts"

remote() {
  ssh -i "$dir/key" -o IdentitiesOnly=yes -o UserKnownHostsFile="$dir/known_hosts" \
    -o StrictHostKeyChecking=yes -o ConnectTimeout=20 -o BatchMode=yes \
    -o ServerAliveInterval=5 -o ServerAliveCountMax=6 "deploy@$HOST" "$@"
}

summary() {
  echo "$1"
  echo "$1" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
}

# How the server is doing now, as one line of JSON; what couldn't be read is null.
read_server() {
  local text public=false
  if ! text="$(remote status < /dev/null)"; then
    echo '{"reached":false}'
    return
  fi
  # The port players' own machines and Route 53's health check reach.
  if curl -fsS -m 5 -o /dev/null "http://$HOST:$STATUS_PORT/status" 2> /dev/null; then public=true; fi
  # Through stdin: with many players it's more than an argument may be.
  jq -cRs --argjson public "$public" '
    split("\n") as $lines
    | def line($name): $lines | map(select(startswith($name + ": ")))
        | first // "" | ltrimstr($name + ": ");
    (try ($lines | map(select(startswith("{"))) | first | fromjson) catch null) as $s
    | { reached: true, current: line("current"), active: (line("service") == "active"),
        public: $public, answers: ($s != null) }
    + if $s == null then {} else
      { release: $s.release, startedAt: $s.startedAt,
        stateVersion: $s.stateVersion, stateReads: $s.stateReads, wireVersion: $s.wireVersion,
        errors: $s.totals.errors, logins: $s.totals.logins, inherited: $s.inherited,
        players: [$s.clients[]? | select(.server == null and .logins > 0)] | length,
        linked: [$s.peers[]? | select(.linked) | .id] }
      end' <<< "$text"
}

# read_server, again for a while if the server or its public port doesn't answer.
read_patiently() {
  local try now
  for ((try = 1; ; try++)); do
    now="$(read_server)"
    if [ "$try" -ge "$PATIENCE" ] || jq -e '.answers and .public' <<< "$now" > /dev/null; then break; fi
    sleep "$((EVERY_S / 3))"
  done
  printf '%s\n' "$now"
}

# Hands receive.sh a release. Fails if the machine doesn't have it then.
deliver() {
  local commit="$1" file="$2" code=0 try
  remote "release $commit" < "$file" || code=$?
  if [ "$code" = 255 ]; then
    # ssh's own failure: receive.sh may be going on without it.
    echo "The connection to $SERVER was lost. Seeing whether it got the release..."
    for ((try = 1; try <= 2 * PATIENCE; try++)); do
      sleep "$EVERY_S"
      if read_server | jq -e --arg commit "$commit" \
        '.answers and .release == $commit and .current == $commit' > /dev/null; then
        return 0
      fi
    done
  fi
  return "$code"
}

# What's wrong with a reading `now`, given the one from before the release (`before`)
# and the first after it (`first`): `bad` ends the watch, `maybe` only if it stays.
# shellcheck disable=SC2016 # jq's variables, not the shell's
JUDGE='
  # The totals go along to the next release: what it inherited is not of its making,
  # even if counted since `before`. Nothing inherited: it did not take over. A reload
  # during the watch hands them on once more, so the first look says what was inherited.
  ($now.answers and $now.inherited == null) as $afresh
  | (if $afresh then {} else $first.inherited // {} end) as $was
  | (($now.errors // 0) - ($was.errors // 0)) as $errors
  | {
    bad: [
      if $now.reached and $now.current != $commit then "the machine was switched to another release"
      elif $now.answers and $now.release != $commit then "another release is running"
      else empty end,
      if $errors > 0 then "\($errors) caught error(s) since the release" else empty end,
      if $afresh and $now.startedAt != $first.startedAt
      then "it started again since the release (a crash?)" else empty end,
      # Meant only when the new release says it cannot read the state the old one writes.
      # (A release that does not say had the first one.)
      if $afresh and $before.answers and ($before.stateVersion // 1 | IN($now.stateReads[]?))
      then "it started afresh and did not take over from the last release, which dropped everyone on it"
      else empty end
    ],
    maybe: (
      if $now.reached | not then ["SSH does not reach the machine"]
      elif $now.answers | not then ["the server does not answer"]
      else [
        if $now.active then empty else "systemd does not call the service active" end,
        if $now.public or ($before.answers and ($before.public | not)) then empty else "its public status port does not answer" end,
        # Releases of two WIRE_VERSIONs do not link: expected until all have the new one.
        if $before.answers and ($before.wireVersion == null or $before.wireVersion == $now.wireVersion)
        then ($before.linked - $now.linked)[] | "it is not linked with server \(.), as it was before"
        else empty end
      ] end),
    says: (
      if $now.answers then
        "\($now.players) players, \($now.logins - ($was.logins // 0)) logins and "
        + "\($errors) caught errors since, "
        + (if $now.linked == [] then "no links" else "linked with \($now.linked | map(tostring) | join(" and "))" end)
      else "no answer" end),
    afresh: $afresh
  }'

case "${1:-}" in
before)
  # Patiently: one lost connection would leave nothing to go back to.
  now="$(read_patiently)"
  printf '%s\n' "$now" > "$BEFORE"
  if ! jq -e .reached <<< "$now" > /dev/null; then
    echo "::error::SSH doesn't reach $SERVER, so nothing was sent: there would be no going back."
    exit 1
  fi
  # Only a release that was well is worth going back to.
  previous="$(jq -r 'select(.active and .answers and .current == .release) | .release' <<< "$now")"
  if ! [[ "$previous" =~ ^[0-9a-f]{40}$ ]]; then
    echo "::warning::$SERVER wasn't answering before the release: there's nothing to compare it with or put back."
    previous=
  elif [ "$previous" = "${GITHUB_SHA:-}" ]; then
    echo "$SERVER already runs $previous: there's no other release to put back."
    previous=
  else
    echo "$SERVER runs $previous, $(jq -r '"with \(.players) players and \(.errors) caught errors so far"' <<< "$now")."
  fi
  if jq -e '.answers and (.public | not)' <<< "$now" > /dev/null; then
    echo "::warning::$SERVER's public status port doesn't answer from here, so it isn't checked after the release either."
  fi
  echo "previous=$previous" >> "${GITHUB_OUTPUT:-/dev/null}"
  ;;

send)
  commit="${2:?}" file="${3:?}"
  if ! deliver "$commit" "$file"; then
    summary "$SERVER didn't take the ad hoc server at $commit."
    exit 1
  fi
  summary "Deployed the ad hoc server at $commit to $SERVER."
  ;;

astray)
  new="${2:?}" previous="${3:-}" astray=false
  now="$(read_patiently)"
  current="$(jq -r '.current // ""' <<< "$now")"
  # Unknown while it can't be reached. receive.sh has gone back itself from a release that
  # didn't start, though that one may not have come up again (with none known from before,
  # it was down already). Any other, someone has chosen.
  if [ -z "$current" ] || [ "$current" = "$new" ]; then
    astray=true
  elif [ "$current" = "${previous:-$current}" ] \
    && ! jq -e '.answers and .release == .current' <<< "$now" > /dev/null; then
    astray=true
  elif [ "$current" = "${previous:-$current}" ] && [ "${SENT:-}" = cancelled ]; then
    # receive.sh may be going on without us, and switch yet. It takes one at a time, so the
    # last release, sent again, comes after that.
    astray=true
  fi
  if [ "$astray" = false ]; then summary "$SERVER is on $current, and stays on it."; fi
  echo "astray=$astray" >> "${GITHUB_OUTPUT:-/dev/null}"
  ;;

back)
  new="${2:?}" commit="${3:?}" file="${4:?}"
  # One that hangs can't hand over: receive.sh gives up on that after systemd's time
  # limits (3 minutes in all) and starts the bad one again, which can, until it hangs.
  # One that answers but won't hand over stays, whatever is sent: that takes a restart by hand.
  for try in 1 2 3; do
    # Someone may have acted while the release was built.
    current="$(read_server | jq -r '.current // ""')"
    if [ -n "$current" ] && [ "$current" != "$new" ] && [ "$current" != "$commit" ]; then
      summary "$SERVER was switched to $current by hand, and stays on it."
      exit 0
    fi
    if deliver "$commit" "$file"; then
      summary "Put $SERVER back on $commit, the release from before."
      # (startedAt: a release that says what it took over.)
      if read_server | jq -e '.startedAt != null and .inherited == null' > /dev/null; then
        summary "It couldn't take over, so everyone on $SERVER was dropped."
      fi
      exit 0
    fi
    echo "Try $try didn't work."
    sleep "$((try < 3 ? EVERY_S / 3 : 0))"
  done
  exit 1
  ;;

watch)
  commit="${2:?}"
  before='{}'
  if [ -s "$BEFORE" ]; then before="$(cat "$BEFORE")"; fi
  first="" lasting='{}' looks=0 began=$SECONDS most=0
  while :; do
    now="$(read_server)"
    looks=$((looks + 1))
    if [ -z "$first" ] && jq -e .answers <<< "$now" > /dev/null; then first="$now"; fi
    verdict="$(jq -cn --arg commit "$commit" --argjson before "$before" \
      --argjson first "${first:-$now}" --argjson now "$now" "$JUDGE")"
    at=$((SECONDS - began))
    echo "$at s: $(jq -r '[.says] + .bad + .maybe | join("; ")' <<< "$verdict")"
    players="$(jq -r '.players // 0' <<< "$now")"
    if [ "$players" -gt "$most" ]; then most="$players"; fi

    # How many looks in a row each of these has been so.
    lasting="$(jq -c --argjson lasting "$lasting" \
      '.maybe | map({ key: ., value: (($lasting[.] // 0) + 1) }) | from_entries' <<< "$verdict")"
    # Those that come and go get a few looks more to stop.
    if [ "$looks" -ge "$((LOOKS + 2 * PATIENCE))" ]; then enough=1; else enough="$PATIENCE"; fi
    why="$(jq -r --argjson lasting "$lasting" --argjson enough "$enough" \
      '.bad + [$lasting | to_entries[] | select(.value >= $enough) | .key] | join("; ")' <<< "$verdict")"
    if [ -n "$why" ]; then
      summary "$commit went wrong on $SERVER after $at s: $why."
      echo "::error::$commit went wrong on $SERVER: $why. The other machines don't get it. The dashboard's Log and \`journalctl -u adhoc-server\` on the machine say more."
      exit 1
    fi
    if [ "$looks" -ge "$LOOKS" ] && [ "$lasting" = '{}' ]; then break; fi
    sleep "$EVERY_S"
  done
  if jq -e .answers <<< "$before" > /dev/null && jq -e .afresh <<< "$verdict" > /dev/null; then
    echo "::warning::$SERVER started afresh with $commit, which dropped everyone on it: the other machines will too."
  fi
  summary "$commit is well on $SERVER after $at s, with $most players at most: the others get it."
  if [ "$most" = 0 ]; then
    echo "::warning::Nobody played on $SERVER meanwhile, so this says only that $commit runs."
  fi
  ;;

*)
  echo "usage: release.sh before | send <commit> <file> | watch <commit> | astray <new> <previous> | back <new> <previous> <file>" >&2
  exit 2
  ;;
esac

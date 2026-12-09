#!/usr/bin/env bash
# Smoke test for the deployed trip API (Apps Script Web App).
#
# WARNING: this writes to the REAL sheet. It creates a smoke trip, which replaces the active trip, then
# finishes it. It refuses to run while a trip is active; set FORCE=1 to run anyway (that trip is lost).
#
#   TRIP_API_URL=https://script.google.com/macros/s/.../exec TRIP_TOKEN=... scripts/smoke-api.sh
#
# Optional: EXPECT_PLACES = exact number of rows expected from places.list (default: at least 1); FORCE=1 (see above).
# Prints PASS/FAIL per check and exits non-zero if any check fails. The token is only sent in
# POST bodies (piped through stdin, never on a command line or in a URL) and is never printed.
# The smoke trip it creates stays in the sheet with status `done`; delete those rows by hand.
# Requires: bash, curl, node.

set -uo pipefail

: "${TRIP_API_URL:?set TRIP_API_URL to the Web App /exec URL}"
: "${TRIP_TOKEN:?set TRIP_TOKEN to the write token}"
EXPECT_PLACES="${EXPECT_PLACES:-}"
FORCE="${FORCE:-0}"
export TRIP_TOKEN

for bin in curl node; do
  command -v "$bin" >/dev/null 2>&1 || { echo "FAIL missing dependency: $bin"; exit 2; }
done

FAILS=0

# GET: Apps Script answers with a redirect, so follow it (-L).
api_get() {
  curl -sL --max-time 60 -G "$TRIP_API_URL" --data-urlencode "action=$1"
}

# POST: {action, token, payload} as text/plain. The body (with the token) goes through stdin.
# curl turns the 302 into a GET on the redirect target, which is what Apps Script expects.
api_post() {
  node -e '
    const [action, payload] = process.argv.slice(1);
    process.stdout.write(JSON.stringify({ action, token: process.env.TRIP_TOKEN, payload: JSON.parse(payload) }));
  ' "$1" "$2" |
    curl -sL --max-time 60 -H 'Content-Type: text/plain;charset=utf-8' --data-binary @- "$TRIP_API_URL"
}

# check NAME RESPONSE JS_EXPR  - JS_EXPR sees the parsed response as `r`.
check() {
  if node -e '
    let r; try { r = JSON.parse(process.argv[1]); } catch (e) { process.exit(1); }
    process.exit(new Function("r", "return (" + process.argv[2] + ");")(r) ? 0 : 1);
  ' "$2" "$3" 2>/dev/null; then
    echo "PASS $1"
  else
    echo "FAIL $1 :: $(printf '%s' "$2" | head -c 300)"
    FAILS=$((FAILS + 1))
  fi
}

# pick RESPONSE JS_EXPR - prints the value of JS_EXPR (empty on error).
pick() {
  node -e '
    try { const r = JSON.parse(process.argv[1]); const v = new Function("r", "return (" + process.argv[2] + ");")(r);
      process.stdout.write(typeof v === "string" ? v : JSON.stringify(v)); } catch (e) {}
  ' "$1" "$2"
}

# iso MINUTES_FROM_NOW - ISO 8601 in Asia/Ho_Chi_Minh (+07:00).
iso() {
  node -e '
    const d = new Date(Date.now() + Number(process.argv[1]) * 60000 + 7 * 3600000);
    process.stdout.write(d.toISOString().slice(0, 19) + "+07:00");
  ' "$1"
}

# 0. never replace someone's active trip unless FORCE=1
ACTIVE="$(api_get trips.getActive)"
ACTIVE_ID="$(pick "$ACTIVE" 'r.ok === true && r.data.trip ? r.data.trip.tripId : ""')"
if [ -n "$ACTIVE_ID" ] && [ "$FORCE" != "1" ]; then
  echo "REFUSED: trip $ACTIVE_ID is active; the smoke test would replace it. Finish it first, or rerun with FORCE=1."
  exit 1
fi

# 1. ping (GET open, POST with token)
check "GET system.ping" "$(api_get system.ping)" 'r.ok === true && r.data.pong === true'
check "POST system.ping (token)" "$(api_post system.ping '{}')" 'r.ok === true && r.data.pong === true'

# 2. places.list
PLACES="$(api_get places.list)"
check "places.list ok" "$PLACES" 'r.ok === true && Array.isArray(r.data.rows) && typeof r.data.rev === "string"'
if [ -n "$EXPECT_PLACES" ]; then
  check "places.list has $EXPECT_PLACES rows" "$PLACES" "r.data.rows.length === $EXPECT_PLACES"
else
  check "places.list has rows" "$PLACES" "r.data.rows.length > 0"
fi
check "places.list every row has an id" "$PLACES" \
  'r.data.rows.every(row => String(row[r.data.headers.indexOf("id")] || "").trim() !== "")'
check "places.list Map values are https URLs" "$PLACES" \
  '(i => i !== -1 && r.data.rows.every(row => row[i] === "" || String(row[i]).startsWith("https://")))(r.data.headers.indexOf("Map"))'

ID1="$(pick "$PLACES" 'r.data.rows[0][r.data.headers.indexOf("id")]')"
ID2="$(pick "$PLACES" 'r.data.rows[1][r.data.headers.indexOf("id")]')"
ID3="$(pick "$PLACES" 'r.data.rows[2][r.data.headers.indexOf("id")]')"
if [ -z "$ID1" ] || [ -z "$ID2" ] || [ -z "$ID3" ]; then
  echo "FAIL need 3 place ids from places.list to continue"
  exit 1
fi

# 3. trip lifecycle
START="$(iso 0)"; END="$(iso 600)"
stop() { printf '{"placeId":"%s","plannedArrive":"%s","plannedLeave":"%s"}' "$1" "$(iso "$2")" "$(iso "$3")"; }

CREATE="$(api_post trips.create "{\"startAt\":\"$START\",\"endAt\":\"$END\",\"rest\":null,\"stops\":[$(stop "$ID1" 10 70),$(stop "$ID2" 90 150)]}")"
check "trips.create" "$CREATE" 'r.ok === true && typeof r.data.tripId === "string" && r.data.tripId !== ""'
TRIP_ID="$(pick "$CREATE" 'r.data.tripId')"
if [ -z "$TRIP_ID" ]; then
  echo "FAIL no tripId; stopping"
  exit 1
fi

check "trips.getActive" "$(api_get trips.getActive)" \
  "r.ok === true && r.data.trip && r.data.trip.tripId === '$TRIP_ID' && r.data.stops.length === 2 && typeof r.data.lastCostByPlace === 'object'"

check "trips.startStop" "$(api_post trips.startStop "{\"tripId\":\"$TRIP_ID\",\"seq\":1,\"at\":\"$(iso 10)\"}")" 'r.ok === true'
check "trips.completeStop cost 120000" \
  "$(api_post trips.completeStop "{\"tripId\":\"$TRIP_ID\",\"seq\":1,\"at\":\"$(iso 60)\",\"cost\":120000}")" 'r.ok === true'
check "trips.replaceRemainingStops" \
  "$(api_post trips.replaceRemainingStops "{\"tripId\":\"$TRIP_ID\",\"afterSeq\":1,\"stops\":[$(stop "$ID3" 80 140)]}")" 'r.ok === true'
check "trips.getActive after replace" "$(api_get trips.getActive)" \
  "r.ok === true && r.data.stops.length === 2 && r.data.stops[1].placeId === '$ID3' && r.data.stops[1].source === 'user_override' && r.data.lastCostByPlace['$ID1'] === 120000"
check "trips.finish" "$(api_post trips.finish "{\"tripId\":\"$TRIP_ID\"}")" 'r.ok === true'

# 4. writes to a finished trip are rejected
check "completeStop on finished trip -> stale_trip" \
  "$(api_post trips.completeStop "{\"tripId\":\"$TRIP_ID\",\"seq\":2,\"at\":\"$(iso 150)\",\"cost\":null}")" \
  'r.ok === false && r.error === "stale_trip"'

echo
if [ "$FAILS" -eq 0 ]; then
  echo "All checks passed. Smoke trip $TRIP_ID is left in Trips/TripStops with status done; you can delete those rows."
  exit 0
fi
echo "$FAILS check(s) failed."
exit 1

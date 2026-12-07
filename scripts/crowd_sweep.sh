#!/usr/bin/env bash
# Tries settings of the voice pipeline against the noisy-room clips, one variant after another (about 7 minutes each), and prints the tables one under another.
# The agent runs from the source folder (scripts/agent-dev.yml), so no rebuild is needed. Usage:
#   scripts/crowd_sweep.sh "name1|AIVA_X=1 AIVA_Y=2" "name2|AIVA_Z=3" ...        (the part before | is the label; an empty settings part is the unchanged agent)
# Results: data/bench/crowd-<label>.json. Set NAMES to change which clips are played.
set -u
cd "$(dirname "$0")/.."
NAMES=${NAMES:-'(PCAFETER|PRESTO)_(5|0)_|babble|bystander|clean'}
COMPOSE="docker compose -f docker-compose.yml -f scripts/agent-dev.yml --profile voice"
docker compose cp scripts/crowd_bench.py agent:/tmp/crowd_bench.py >/dev/null
MSYS_NO_PATHCONV=1 docker compose cp data/bench/noise/mix agent:/tmp/mix >/dev/null
for spec in "$@"; do
  label=${spec%%|*}; settings=${spec#*|}
  echo "=== $label: $settings"
  (env $settings $COMPOSE up -d --no-build --force-recreate agent >/dev/null 2>&1)
  sleep 10
  docker compose cp scripts/crowd_bench.py agent:/tmp/crowd_bench.py >/dev/null
  MSYS_NO_PATHCONV=1 docker compose cp data/bench/noise/mix agent:/tmp/mix >/dev/null
  MSYS_NO_PATHCONV=1 docker compose exec -T agent python /tmp/crowd_bench.py run --clips /tmp/mix --out /tmp/crowd-$label.json --workers 5 --names "$NAMES" >/dev/null 2>&1
  MSYS_NO_PATHCONV=1 docker compose cp agent:/tmp/crowd-$label.json data/bench/crowd-$label.json >/dev/null
  python -X utf8 scripts/crowd_bench.py report data/bench/crowd-$label.json
done

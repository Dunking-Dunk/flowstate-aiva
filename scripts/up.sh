#!/bin/sh
# Start Flowstate AIVA in Docker: Tier 1 (live voice) when the keys are there, otherwise Tier 0 (no keys, browser voice).
#   sh scripts/up.sh            start in the matching tier
#   sh scripts/up.sh --check    only say which keys are set and which tier would start
# Prints key NAMES only, never a value.
cd "$(dirname "$0")/.." || exit 1

# A key's value: the shell wins over .env, as in Docker Compose. Blanks, quotes and comments count as nothing.
value() {
  eval "v=\${$1-__unset__}"
  if [ "$v" = "__unset__" ]; then
    v=$(sed -n "s/^[[:space:]]*$1[[:space:]]*=//p" .env 2>/dev/null | tail -n 1 | sed 's/^[[:space:]]*#.*//; s/[[:space:]]#.*//')
  fi
  printf '%s' "$v" | tr -d "[:space:]\"'"
}
has() { [ -n "$(value "$1")" ]; }
say() { printf '  %-9s %s\n' "$1" "$2"; }

livekit_missing=""
for k in LIVEKIT_URL LIVEKIT_API_KEY LIVEKIT_API_SECRET; do has "$k" || livekit_missing="$livekit_missing $k"; done
sarvam=""; { has SARVAM_API_KEY || has SARVAM_KEY; } && sarvam=1
deepgram=""; has DEEPGRAM_API_KEY && deepgram=1
llm=""; has LLM_PROVIDER && has LLM_API_KEY && has LLM_MODEL && llm=$(value LLM_PROVIDER | tr 'A-Z' 'a-z')
openrouter=""; [ "$(value LLM_ROUTER | tr 'A-Z' 'a-z')" = "openrouter" ] && has OPENROUTER_API_KEY && openrouter=1

printf '\nKeys (from .env and the shell):\n'
if [ -z "$livekit_missing" ]; then say LiveKit "set"; else say LiveKit "key not set:$livekit_missing"; fi
if [ -n "$sarvam" ]; then say Sarvam "set"
elif [ -n "$deepgram" ]; then say Sarvam "not set (Deepgram is used instead; no Hindi or Tamil voice)"
else say Sarvam "key not set: SARVAM_API_KEY"; fi
if [ -n "$openrouter" ]; then say OpenRouter "set (the language model, with fallbacks)"
else
  case "$llm" in
    gemini | google) say Gemini "set" ;;
    *) say Gemini "key not set: LLM_PROVIDER=gemini, LLM_API_KEY, LLM_MODEL (or LLM_ROUTER=openrouter and OPENROUTER_API_KEY)" ;;
  esac
fi
if [ -n "$deepgram" ]; then say Deepgram "set"
elif [ -n "$sarvam" ]; then say Deepgram "not needed (Sarvam covers speech)"
else say Deepgram "not set (an alternative to Sarvam)"; fi

tier=0
[ -z "$livekit_missing" ] && [ -n "$sarvam$deepgram" ] && { [ "$llm" = "gemini" ] || [ "$llm" = "google" ] || [ -n "$openrouter" ]; } && tier=1

if [ "$tier" = 1 ]; then
  printf '\nTier 1: starting the app and the live voice agent.\n\n'
else
  printf '\nTier 0: starting the app with browser voice. Live voice needs LiveKit, Sarvam (or Deepgram) and Gemini keys in .env.\n\n'
fi

[ "$1" = "--check" ] && exit 0

if [ "$tier" = 1 ]; then
  exec docker compose --profile voice up --build "$@"
else
  # An agent left running from an earlier Tier 1 start would still hold the old keys.
  docker compose --profile voice stop agent >/dev/null 2>&1
  exec docker compose up --build "$@"
fi

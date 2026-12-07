# Crowd noise benchmark

How well the voice pipeline hears a customer in a noisy place, measured on 6 and 7 December 2026.

## How it works

- `scripts/crowd_make.py` builds 196 clips: 10 customer sentences (English, Hindi, Tamil; Sarvam voices) over real recordings of a cafeteria, a restaurant, a train station
  and a metro train at 20, 10, 5 and 0 dB; over three people talking; those people alone; and clean. Noise recordings: DEMAND (Thiemann, Ito, Vincent), CC BY-SA, https://zenodo.org/records/1227121.
- `scripts/crowd_bench.py` plays each clip into its own LiveKit room as the kiosk microphone, so Silero, Sarvam speech-to-text and turn taking run for real.
- `make crowd` runs it and prints the table. `scripts/crowd_sweep.sh` compares settings without rebuilding the agent.

Limits: the audio skips the browser's own noise suppression, the bystanders are synthetic with no distance or room echo, and there are only 10 sentences per condition.
Rerun with the real kiosk microphone before deciding anything from it.

## Baseline

| Customer speech | Place name heard | Exactly one turn |
|---|---|---|
| Clean (10) | 90% | 100% |
| Noisy places, 20 to 10 dB (80) | 92% | 92% |
| Noisy places, 5 to 0 dB (80) | 84% | 81% |
| Over people talking (20) | 65% | 100% |

- Bystanders alone were answered in 6 of 6 clips.
- Bystander words end up in the customer's turn ("...we're at five. Two tickets to Egmore." was read as 5 tickets). The confirm step before payment still shows the count.
- Background chatter can arrive as a second turn, sometimes as a station name.

## What was tried

None of these is switched on. Each is off unless its environment variable is set.

| Change | Switch | Result |
|---|---|---|
| Krisp background-voice cancellation | `AIVA_NOISE_CANCEL=bvc` (needs `livekit-plugins-noise-cancellation`) | No split turns, but place name heard fell from 84% to 52% at 5 to 0 dB and from 65% to 40% over people talking |
| Krisp noise cancellation | `AIVA_NOISE_CANCEL=nc` | Worse than background-voice cancellation |
| Leave long, not-understood turns unanswered | `AIVA_SIDE_TALK=1` | Bystander answers 100% to 67%, but some real customer sentences went unanswered |
| Silero activation 0.7 | `AIVA_VAD_ACTIVATION` | No gain |
| Sarvam positive-speech threshold 0.8 | `AIVA_SARVAM_POSITIVE` | No clear gain |
| Sarvam start-speech volume threshold | `AIVA_SARVAM_VOLUME` | Every value tried (0.03 to 0.5) silenced every clip, clean ones too. Do not set it |

## Next

A close, directional microphone, then camera presence (so talk is ignored when nobody is at the kiosk).

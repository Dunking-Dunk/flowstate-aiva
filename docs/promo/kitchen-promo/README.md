# Kitchen promo: a male shop promoter upsells a mixer grinder and a stove

`kitchen-promo.mp4` (1920x1080, 84 s, 5 MB) is the same kind of video as `../aiva-promo.mp4`, with a **male Sarvam voice** and a **presenter animated from the owner's own photo**. The kiosk on screen is the real AIVA app, driven through a typed conversation:

| Time | What happens | Spoken line (abridged) |
|---|---|---|
| 0:04 | Welcome screen | "What are you looking for, and what is your budget?" |
| 0:14 | "I need a mixer grinder under 7000": three results | "Many people start with the Zest 500 watt. But let me show you something better." |
| 0:26 | "compare the first two": comparison table | "For fifteen hundred more, the 750 watt gives double the warranty." |
| 0:34 | Tap Zest 750 W: extra chutney jar offer | "A second jar is handy. Only 599 rupees." |
| 0:41 | "a gas stove": two results, then compare, 3-burner chosen | "The three burner has a toughened glass top and auto ignition." |
| 0:59 | Gas hose and lighter add-on, total ₹10,478, pay, receipt | "Your total is ten thousand four hundred and seventy eight rupees." |
| 1:15 | "Call staff", closing card | "When a customer needs a person, it calls your staff." |

Full lines: `script.json`.

## What is real and what is made up

- **Real:** the kiosk app, its screens, buttons, comparison, add-on offer, total, receipt and call-staff flow. Nothing on the right half of the screen is mocked.
- **Demo data:** the three stoves and the "Gas hose and lighter set" add-on do not exist in the repo's `home-appliances` pack. `build_packs.py` adds them to a **copy** of the packs, so the repo's packs are untouched. Their stove pictures are simple SVGs, written to `apps/web/public/products/kitchen-promo/` (the kiosk can only serve pictures from its public folder). Delete that folder if you do not want them. Mixer grinders and the chutney jar are from the pack as it is.
- **Replaced in the picture:** the app's 3D showroom assistant and its text bubble are hidden in each screenshot. The presenter card and the dark caption bar are drawn by `compose.py`.
- **AI generated:** the voice (Sarvam `bulbul:v3`, speaker `shubh`) and the presenter's moving face (Ditto, animated from one photo on a free Kaggle GPU). The video says so in the corner: "AI presenter · demo data".

## Rebuild it

Needs Python 3.12, `pip install playwright pillow imageio-ffmpeg`, Chrome, Node deps of `apps/web`, a Sarvam key in the repo `.env`, and the Kaggle notebook from `../ditto-cloud/`.

```powershell
$W = "$env:TEMP\kitchen-promo"                                  # any empty work folder
python build_packs.py $W                                         # patched packs copy + stove pictures + tenant config
cd ..\..\..\apps\web
$env:PACKS_DIR="$W\packs"; $env:TENANT_CONFIG="$W\tenant.config.json"; $env:DATA_DIR="$W\data"
npx next dev -p 3011                                             # leave running, open a second terminal
cd ..\..\docs\promo\kitchen-promo
python capture.py $W                                             # 1920x1080 screenshots of every screen -> $W\shots
python make_voice.py $W --speaker shubh --pace 0.92              # one Sarvam call per line -> voice_master.wav + timeline.json
# Presenter: put a head-and-shoulders photo (about 768x976) and voice_master.wav into a private Kaggle dataset,
# run the ../ditto-cloud notebook on them (about 8 min for 80 s), download presenter.mp4 into $W.
python compose.py $W kitchen-promo.mp4 --presenter $W\presenter.mp4
```

`compose.py` expects the photo at `$W\kaggle_in\face_card.png` for the still card; without `--presenter` it builds a layout test with the still photo, which is a quick way to check the layout.

Other voices: `--speaker aditya` or `rahul`. Delete `$W\audio` first, or the old lines are reused.

## Licences and consent (read before posting it anywhere)

- Ditto's face models (InsightFace) are **non-commercial research only**. Fine for an internal demo or pitch to a customer; **not** for paid advertising.
- Kaggle's terms limit free GPU use to personal and non-commercial work.
- The face is the owner's own photo, used with their consent. Do not do this with another person's photo without theirs.
- Keep the "AI presenter · demo data" label and say in the post that the voice and presenter are AI-generated.
- Sarvam voice output follows Sarvam's terms. No music is used. If you add the CC BY 4.0 track the original promo used ("Inspired", Kevin MacLeod), credit it.

## Known limits

- The photo looks down and slightly to the side, so the presenter's gaze is not at the camera. A photo looking into the lens at eye level will look clearly better; re-render and recompose.
- Lines are timed to the voice, not to the app's own replies: the app is typed through, its own spoken replies are not played.
- Prices and specs in the lines come from the pack's catalog. If you change the pack, update `script.json`.

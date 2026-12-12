# The live voice agent (Tier 1). Started only with: docker compose --profile voice up
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# The speaker model for voice ID (25 MB, plus two more of 30 MB that are averaged with it, all trained on VoxCeleb: CC BY 4.0, see THIRD-PARTY-NOTICES.md). It sits above the code, so a code change does not fetch it
# again. A copy already in models/ is used as it is; otherwise it is downloaded, giving up after 3 minutes. Without it the agent still runs, on the camera alone.
COPY models/ ./models/
RUN for m in wespeaker_en_voxceleb_resnet34_LM wespeaker_en_voxceleb_CAM++_LM 3dspeaker_speech_eres2net_sv_en_voxceleb_16k; do test -f "models/$m.onnx" || timeout 180 python -c "import sys, urllib.request; urllib.request.urlretrieve('https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/' + sys.argv[1] + '.onnx', 'models/' + sys.argv[1] + '.onnx')" "$m" || rm -f "models/$m.onnx"; done; test -f models/wespeaker_en_voxceleb_resnet34_LM.onnx || { rm -f models/*.onnx; echo "speaker model not downloaded: voice ID will be off"; }
COPY agent.py brain.py voice.py chat.py llm.py phrasing.py metro.py role.py sales.py shopper.py webexplain.py llm_status.py avatar.py photoreal.py speaker.py voiceprint.py visit.py calibration.py ./
# Loads the voice-activity model into the image so the first customer does not wait for a download.
RUN python -c "from livekit.plugins import silero; silero.VAD.load()"
CMD ["python", "agent.py", "start"]

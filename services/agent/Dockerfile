# The live voice agent (Tier 1). Started only with: docker compose --profile voice up
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# The speaker model for voice ID (25 MB, trained on VoxCeleb: CC BY 4.0, see THIRD-PARTY-NOTICES.md). It sits above the code, so a code change does not fetch it
# again. A copy already in models/ is used as it is; otherwise it is downloaded, giving up after 3 minutes. Without it the agent still runs, on the camera alone.
COPY models/ ./models/
RUN test -f models/wespeaker_en_voxceleb_resnet34_LM.onnx || timeout 180 python -c "import urllib.request; urllib.request.urlretrieve('https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx', 'models/wespeaker_en_voxceleb_resnet34_LM.onnx')" || { rm -f models/*.onnx; echo "speaker model not downloaded: voice ID will be off"; }
COPY agent.py brain.py voice.py chat.py llm.py phrasing.py metro.py role.py sales.py shopper.py webexplain.py llm_status.py avatar.py photoreal.py speaker.py voiceprint.py visit.py ./
# Loads the voice-activity model into the image so the first customer does not wait for a download.
RUN python -c "from livekit.plugins import silero; silero.VAD.load()"
CMD ["python", "agent.py", "start"]

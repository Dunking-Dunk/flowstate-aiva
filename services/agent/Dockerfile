# The live voice agent (Tier 1). Started only with: docker compose --profile voice up
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY agent.py brain.py voice.py chat.py llm.py phrasing.py metro.py role.py sales.py shopper.py webexplain.py llm_status.py avatar.py photoreal.py speaker.py voiceprint.py ./
# Loads the voice-activity model into the image so the first customer does not wait for a download.
RUN python -c "from livekit.plugins import silero; silero.VAD.load()"
# The speaker model for voice ID (25 MB, trained on VoxCeleb: CC BY 4.0, see THIRD-PARTY-NOTICES.md). If the download fails the agent still runs, on the camera alone.
RUN mkdir -p models && python -c "import urllib.request; urllib.request.urlretrieve('https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx', 'models/wespeaker_en_voxceleb_resnet34_LM.onnx')" || echo "speaker model not downloaded: voice ID will be off"
CMD ["python", "agent.py", "start"]

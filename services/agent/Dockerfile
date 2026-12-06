# The live voice agent (Tier 1). Started only with: docker compose --profile voice up
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY agent.py brain.py voice.py chat.py llm.py phrasing.py metro.py role.py sales.py shopper.py webexplain.py llm_status.py avatar.py photoreal.py ./
# Loads the voice-activity model into the image so the first customer does not wait for a download.
RUN python -c "from livekit.plugins import silero; silero.VAD.load()"
CMD ["python", "agent.py", "start"]

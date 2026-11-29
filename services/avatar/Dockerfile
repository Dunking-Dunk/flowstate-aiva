# The photoreal face (Part 4, step two): LiveTalking + MuseTalk 1.5 on an NVIDIA GPU.
# The LiveTalking source is cloned next to this file (see README.md) and the model files are mounted, not baked in.
#
#   docker build -t aiva-avatar services/avatar
FROM nvidia/cuda:12.8.0-cudnn-runtime-ubuntu24.04

ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_BREAK_SYSTEM_PACKAGES=1

# build-essential + cmake: dlib (used by face_recognition for the face landmarks) is compiled here.
RUN apt-get update -yq && apt-get install -yq --no-install-recommends \
      python3 python3-pip python3-dev build-essential cmake pkg-config git ffmpeg \
      libgl1 libglib2.0-0 libsm6 libxext6 libxrender1 \
      libavdevice-dev libavfilter-dev libavformat-dev libavcodec-dev libswscale-dev libswresample-dev libavutil-dev libopus-dev libvpx-dev \
  && rm -rf /var/lib/apt/lists/*

RUN pip install torch==2.9.1 torchvision==0.24.1 torchaudio==2.9.1 --index-url https://download.pytorch.org/whl/cu128

WORKDIR /app
COPY LiveTalking/requirements.txt /app/requirements.txt
RUN pip install -r requirements.txt \
  && pip install dlib face_recognition face_recognition_models setuptools

COPY LiveTalking /app

# models/ (about 4 GB), input/ and the made avatars (data/avatars) are mounted at run time, so the image stays smaller and the weights reusable.
EXPOSE 8010
CMD ["python3", "app.py", "--model", "musetalk", "--avatar_id", "aiva_face", "--batch_size", "8", "--transport", "webrtc", "--listenport", "8010"]

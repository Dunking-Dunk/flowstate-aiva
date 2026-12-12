# The Ditto face (opt-in add-on, see README.md): https://github.com/antgroup/ditto-talkinghead on the TensorRT route, NVIDIA GPU.
# The package versions and library paths are the set that runs together on an RTX 4070. The model files are mounted, not baked in.
FROM pytorch/pytorch:2.5.1-cuda12.1-cudnn9-runtime
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 git build-essential && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir librosa==0.10.2.post1 tqdm filetype imageio imageio-ffmpeg opencv-python-headless scikit-image cython colored \
    onnxruntime-gpu mediapipe huggingface_hub "numpy==2.0.1" scipy soundfile
RUN apt-get update && apt-get install -y --no-install-recommends libegl1 libgles2 libglvnd0 libopengl0 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir einops cuda-python
RUN pip install --no-cache-dir polygraphy colored && pip install --no-cache-dir tensorrt==8.6.1 tensorrt-bindings==8.6.1 tensorrt-libs==8.6.1 --extra-index-url https://pypi.nvidia.com
RUN pip install --no-cache-dir "cuda-python==12.6.2.post1" "nvidia-cublas-cu12==12.1.3.1" "nvidia-cudnn-cu12==9.1.0.70" \
 && pip install --no-cache-dir --target /opt/cudnn8 "nvidia-cudnn-cu12==8.9.2.26" --no-deps
RUN pip install --no-cache-dir aiohttp==3.14.5 aiortc==1.17.2 "numpy==2.0.1"
ENV LD_LIBRARY_PATH=/opt/conda/lib/python3.11/site-packages/tensorrt_libs:/opt/conda/lib/python3.11/site-packages/nvidia/cudnn/lib:/opt/cudnn8/nvidia/cudnn/lib:/usr/local/nvidia/lib:/usr/local/nvidia/lib64 PYTHONUNBUFFERED=1
RUN git clone https://github.com/antgroup/ditto-talkinghead /opt/ditto && git -C /opt/ditto checkout c3e47eee2e626500017a0556b470d6d4182f85e8
WORKDIR /opt/ditto
# compile Ditto's one Cython piece now, not on every start
RUN python -c "from core.utils.blend import blend_images_cy"
COPY server.py chunking.py /opt/
EXPOSE 8010
CMD ["python", "/opt/server.py"]

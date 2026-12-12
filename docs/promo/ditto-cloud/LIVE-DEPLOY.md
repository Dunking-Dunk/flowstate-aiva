# Running Ditto in the cloud and streaming it into the AIVA kiosk

Written from the repo's own code and READMEs (`services/avatar-ditto`, `services/agent/photoreal.py`, `docker-compose.yml`, `docs/DEPLOY.md`).
**Not yet tried on a cloud GPU.** The speed numbers quoted in `services/avatar-ditto/README.md` were measured on a local RTX 4070.

## How the video reaches the kiosk (already built)

```
kiosk (browser) <-- LiveKit room --  agent (Python)  --- HTTP + WebRTC --->  ditto (GPU)
                                      draws nothing: it sends each reply's voice to ditto
                                      and re-publishes the video ditto sends back
```

- The browser never talks to Ditto. It only talks to LiveKit, as it does today.
- The agent calls Ditto at `AVATAR_RENDERER_URL` (`/offer`, `/humanaudio`, `/end_talk`, `/interrupt_talk`, `/is_speaking`).
  Ditto's own WebRTC stream goes back to the **agent**, which publishes it into the customer's LiveKit room.
- If Ditto is missing, slow or dies, the agent falls back to the 3D face by itself. Nothing breaks.
- Switched on from the admin: Settings, "Photoreal face" (`avatar.video`).

So "hosting Ditto in the cloud" means: a GPU machine that runs the `ditto` container, and the agent can reach it.

## What does NOT work

- **Kaggle / Colab free GPUs.** They accept no inbound connections, stop after hours and are not allowed for serving. Good for
  rendering clips (see `README.md` here), not for a live face.
- **A GPU older than Ampere (for example a T4).** The service uses the prebuilt TensorRT files `ditto_trt_Ampere_Plus`.
  Use an RTX 30/40, A10/A10G, L4, L40S, A100 or H100.
- **Serverless GPU, or a pod that is a container with no Docker inside** (many "pod" products). The repo runs two containers
  (`agent`, `ditto`) with Docker Compose. Pick a provider that gives a normal virtual machine with a GPU
  (AWS g5/g6, Google Cloud, Azure, Lambda, and similar).

## Plan A (recommended): agent and Ditto on the same GPU machine

Only one machine to run, and Ditto needs **no open ports at all**: the agent reaches it inside Docker, and the agent talks outward
to LiveKit Cloud.

1. **Rent a VM**: Ubuntu 22.04 or 24.04, NVIDIA Ampere-or-newer GPU with 16 GB or more video memory, 16 GB RAM, 80 GB disk.
   Allow SSH only (port 22, from your own address).
2. **Install the driver, Docker and the NVIDIA container toolkit** (skip what the image already has):

   ```bash
   sudo apt-get update && sudo apt-get install -y git git-lfs ca-certificates curl
   curl -fsSL https://get.docker.com | sudo sh && sudo usermod -aG docker $USER
   # NVIDIA driver: use the provider's GPU image, or: sudo ubuntu-drivers install   (then reboot)
   # NVIDIA container toolkit: follow https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html
   sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
   docker run --rm --gpus all nvidia/cuda:12.1.0-base-ubuntu22.04 nvidia-smi    # must list the GPU
   ```

3. **Code, models and photo**

   ```bash
   git clone https://github.com/Dunking-Dunk/flowstate-aiva.git ~/aiva && cd ~/aiva
   git lfs install
   git clone https://huggingface.co/digital-avatar/ditto-talkinghead services/avatar-ditto/checkpoints   # about 4 GB
   ```

   From your computer, copy the photo (square, 768x768, head and shoulders) and the keys. **Never paste `.env` into a chat or commit it.**

   ```powershell
   scp services/avatar/input/face_square.png user@GPU_IP:~/aiva/services/avatar/input/
   scp .env user@GPU_IP:~/aiva/.env
   ```

4. **Settings in the server's `.env`**
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `SARVAM_API_KEY`, and the language-model keys: the same as today.
   - `LIVEKIT_AGENT_NAME=aiva-gpu` (a name no other agent uses).
   - `AVATAR_RENDERER_URL=http://ditto:8010`
   - The voice and the face should match: the default voice is a woman's (`ritu`), so use a woman's photo, or set `SARVAM_SPEAKER=shubh` for a man's.

5. **Build and start** (the image is about 11 GB, the first build takes a while):

   ```bash
   docker compose --profile voice --profile ditto up -d --build agent ditto
   docker compose logs -f ditto        # wait for: "ready after N s"  (about a minute of model loading)
   docker compose exec ditto python -c "import urllib.request;print(urllib.request.urlopen('http://localhost:8010/health').read())"
   ```

6. **Point the web app at this agent.** The web app asks LiveKit for the agent named in its own `LIVEKIT_AGENT_NAME`
   (`apps/web/src/app/api/livekit-token/route.ts`). Where the web app runs today (the Hostinger server in `docs/DEPLOY.md`), set
   `LIVEKIT_AGENT_NAME=aiva-gpu` in its `.env` and restart the `app` container:

   ```bash
   docker compose up -d app
   ```

   Only one name is used at a time. That is also your **switch back**: set the old name (`aiva-prod`) and restart `app`, and the
   CPU agent on the small server answers again.

7. **Switch the face on** in the admin (Settings, "Photoreal face"), reload the kiosk, talk. Check `docker compose logs ditto` for
   "session ... joined" and "drew N frames for X s of voice in Y s".

8. **Stop paying when nobody is using it.** Stop the VM (the disk and the 4 GB of models stay). Start it again before a demo;
   the model takes about a minute to load. A GPU left on all month costs hours x hourly price, so compare that with a pre-recorded clip.

## Plan B: Ditto alone on the GPU, agent stays on the small server

Use it only if the agent must stay where it is. It needs a **private network** between the two machines (Tailscale or WireGuard),
because the video comes back over WebRTC (UDP), which does not cross normal firewalls and Docker networks reliably.

- On the GPU machine, run only `ditto`, with host networking so the addresses it offers are the private network's.
  Add to a `docker-compose.override.yml` there:

  ```yaml
  services:
    ditto:
      network_mode: host
  ```

- On the agent's server: `AVATAR_RENDERER_URL=http://<GPU machine's private address>:8010`, then `docker compose up -d agent`.
- **Never open port 8010 to the internet.** Ditto's server has no sign-in: anyone who can reach it can use your GPU.

This path has more that can go wrong (UDP through the private network, a second machine to patch). Try Plan A first.

## Before this goes in front of customers

| Thing | What to know |
|---|---|
| **Delay** | The face needs the whole reply's voice first. Measured locally: it begins talking about 2.6 s after the first sound of a 2 s sentence, and 7 s for a 7.8 s one. A cloud machine adds network time. That is slow for a live chat; the 3D face answers instantly. The MuseTalk face in `services/avatar` starts about 1.5 to 2 s after the reply is decided. |
| **Capacity** | One sentence at a time per GPU. A second kiosk waits its turn. One GPU suits a demo or a single counter, not a chain. |
| **Licence** | Ditto's face and landmark models come from InsightFace, **non-commercial research only** unless you buy a licence. A paid product needs that sorted, or a different renderer. |
| **Consent** | Use a face you have the right to use. Your own photo is fine; a stranger's is not. |
| **Security** | No port 8010 on the internet. Firewall: SSH from your address only. Use a new demo-only `ADMIN_PIN`. Keep `.env` off the repo. |
| **Cost** | Hourly price x hours on. Stop the machine when idle. Check the provider's current price page; do not trust any figure written here. |

## If the live face is not worth it

For recorded content (promos, product pages) render clips with the Kaggle notebook in this folder: free, no server to keep.
For a live kiosk, the 3D assistant already in the app answers instantly, costs nothing, and has no licence problem.

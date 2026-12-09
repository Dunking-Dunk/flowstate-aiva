# Deployment plan: the live link

Goal: `https://aiva.exovance.in` opens and works during evaluation, running the same code as the repo. The photorealistic face is left out.
Written 30 November 2026, after reading the server (nothing was changed on it).

## The server we have

Hostinger KVM 1 (`62.72.57.236`, India), Ubuntu 24.04, Docker Compose 5.6.1.

| | Found |
|---|---|
| CPU and memory | 1 core, 3.8 GB, about 2.4 GB available, **no swap**. Load almost zero. |
| Disk | 25 GB free |
| Already running | The timetable app (`/root/TT/Exovance-Timetable-Scheduler-Core`, 8 containers, about 800 MB): `students.rajalakshmi.exovance.in` and `admin.rajalakshmi.exovance.in` |
| Ports 80 and 443 | Held by the timetable's `exo_nginx` container |
| Certificates | Let's Encrypt, webroot `/var/www/certbot`, files in `/etc/letsencrypt` |

**Decision: share this server.** AIVA runs as its own Compose project, and the existing nginx gets one extra site. No Caddy.

## Do these first, whatever we deploy

1. **The VPS renewal payment failed.** Hostinger says to renew by **14 December 2026** or the server is suspended: both timetable sites and
   AIVA would go down.
2. **No automatic certificate renewal was found** (no certbot on the host, no cron job, no timer). The admin certificate ends on
   **3 January 2027** and the students one on 23 January 2027.
3. The server asks for a restart (updates pending). Do it at a quiet time, not during evaluation.

## Risks of sharing

- The voice agent used about 1.2 GB on a laptop. It should use less on 1 core, but this has not been measured.
- Building the agent image now downloads a 25 MB speaker model (voice ID) from GitHub, so the build needs internet. If that download fails the image still builds and the agent decides on the camera alone. Voice ID adds about 0.1 to 0.2 s per spoken sentence on a laptop CPU; it is measured only on a desktop, not on the 1-core server.
- The voice agent stops taking new visitors above 70% CPU. **Do not generate timetables while reviewers may be testing.**
- A mistake in the nginx file can take the timetable sites down. Always run `nginx -t` before reloading.
- If sharing proves unstable, move AIVA to a second small server.

## Files in the repo for this

| File | What it does |
|---|---|
| `docker-compose.prod.yml` | No public port, memory limits so AIVA cannot starve the timetable app, a network shared with nginx only |
| `deploy/zz-aiva.http.conf` | First nginx site, only for getting the certificate |
| `deploy/zz-aiva.conf` | The HTTPS site. nginx still starts when AIVA is down, so the timetable sites stay up |

The admin sign-in cookie is marked `Secure` when the site is reached over HTTPS.

## Steps

1. **DNS** (the `exovance.in` zone, nameservers `ns1/ns2.dns-parking.com`): add an `A` record `aiva` -> `62.72.57.236`.
2. **Snapshot** the VPS in hPanel, so there is a way back.
3. **Swap** (building on 1 core with no swap can kill running containers):

   ```bash
   fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
   echo '/swapfile none swap sw 0 0' >> /etc/fstab
   ```

4. **Code and keys:**

   ```bash
   git clone https://github.com/Dunking-Dunk/flowstate-aiva.git /root/aiva
   ```

   Copy your working `.env` to `/root/aiva/.env` yourself (`scp`; never commit it or paste it into a chat). Then change:
   `LIVEKIT_AGENT_NAME=aiva-prod` (a different name from every laptop), a **new demo-only** `ADMIN_PIN`, and `SHOW_ADMIN_PIN` (see below).
   Add this line, so every `docker compose` command on the server uses the server file (without it port 3000 would be public):

   ```
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
   ```

5. **Build and start in Tier 0** (outside busy hours):

   ```bash
   cd /root/aiva
   docker network create --internal zz_aiva_edge
   docker compose config | grep -c 'published'   # must print 0: nothing public
   # build with a CPU and memory cap, so the timetable app is never starved
   docker buildx create --name aiva-limited --driver docker-container      --driver-opt memory=1500m,memory-swap=3g,cpu-period=100000,cpu-quota=60000
   docker compose build --builder aiva-limited
   docker compose up -d --no-build
   docker network connect zz_aiva_edge exo_nginx
   ```

6. **Certificate**: put the first nginx site in place, then ask for the certificate:

   ```bash
   cp /root/aiva/deploy/zz-aiva.http.conf /root/TT/Exovance-Timetable-Scheduler-Core/nginx/conf.d/zz-aiva.conf
   docker exec exo_nginx nginx -t && docker exec exo_nginx nginx -s reload
   docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v /var/www/certbot:/var/www/certbot \
     certbot/certbot certonly --webroot -w /var/www/certbot -d aiva.exovance.in
   ```

7. **HTTPS**: replace it with the full site, test and reload again:

   ```bash
   cp /root/aiva/deploy/zz-aiva.conf /root/TT/Exovance-Timetable-Scheduler-Core/nginx/conf.d/zz-aiva.conf
   docker exec exo_nginx nginx -t && docker exec exo_nginx nginx -s reload
   ```

8. **Check Tier 0** and that both timetable sites still load. Then **turn on voice** and watch `free -h` and `docker stats`:

   ```bash
   docker compose --profile voice build --builder aiva-limited
   docker compose --profile voice up -d --no-build
   ```

Never use `--profile avatar` (the photorealistic face).

**After any redeploy of the timetable app**, run `docker network connect zz_aiva_edge exo_nginx` again: a recreated nginx container loses the
connection, and AIVA shows "502" until then (the timetable sites are not affected).

## Certificate renewal (covers all three sites)

```bash
docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v /var/www/certbot:/var/www/certbot certbot/certbot renew \
  && docker exec exo_nginx nginx -s reload
```

Put it in `crontab -e` to run weekly.

## Updating

```bash
cd /root/aiva && git pull && docker compose --profile voice build --builder aiva-limited && docker compose --profile voice up -d --no-build
```

This ends customer sessions in progress, so avoid it while reviewers may be testing.

## Rolling back

```bash
rm /root/TT/Exovance-Timetable-Scheduler-Core/nginx/conf.d/zz-aiva.conf
docker exec exo_nginx nginx -t && docker exec exo_nginx nginx -s reload
cd /root/aiva && docker compose --profile voice down
```

## Other limits

| Service | What to watch |
|---|---|
| Gemini | The free tier runs out quickly and was slow or returning 503 in testing. **Use a billed key for evaluation.** |
| LiveKit Cloud (free) | [1,000 agent session minutes, 5 sessions at once](https://livekit.com/pricing) |
| Sarvam | Check the remaining credit |

## Admin access on a public link

With `SHOW_ADMIN_PIN=true` every visitor can read the PIN, change settings, edit the catalog, and read or delete conversations. Either use a
demo-only PIN with **Save conversations** off, or leave it empty and give the PIN in the submission notes.

To undo what a visitor changed: delete `/root/aiva/data/config.override.json` and `/root/aiva/data/packs/`, then restart the app.

## Checks before sharing the link

- [ ] `https://aiva.exovance.in/api/health` says `"tier": 1`
- [ ] Both timetable sites still load and log in
- [ ] The kiosk opens in Chrome on a laptop and a phone, with the setup pop-up
- [ ] The microphone works and the bottom of the screen says **Live voice**
- [ ] "How do I get to Guindy?", then a ticket through to the demo payment
- [ ] With the agent stopped, the kiosk still works in Tier 0

## Not verified

- Steps marked here are the plan; record on the server what was actually run.
- Portrait and phone layouts have not been checked with the Help and Admin buttons.
- The 3D avatar has not been timed loading over the venue's or the server's connection (`mpfb.glb` about 35 MB, `avaturn.glb` about 14 MB).
- The demo face `avaturn.glb` is not in git (non-commercial). For a server to show it, copy the file to `apps/web/public/avatars/` there before building the app; otherwise it shows `mpfb.glb`.

import type { TurnInput, TurnResult } from "@/core/types";
import type { PresenceMessage } from "@/modules/vision/people";

/**
 * The kiosk's side of live voice (Tier 1, Part 4): joins the customer's LiveKit room, publishes the microphone,
 * and talks to the voice agent over text streams. The library is loaded only when someone taps the microphone,
 * so a kiosk that never uses live voice never downloads it.
 *
 * Topics (see services/agent/agent.py):
 *   aiva.turn     agent -> kiosk   { result: TurnResult, spoken }   what the brain answered
 *   aiva.caption  agent -> kiosk   { text, final }                  what was heard, live
 *   aiva.status   agent -> kiosk   { state }                        listening | thinking | speaking
 *   aiva.language agent -> kiosk   { lang }                         auto mode: the language it detected
 *   aiva.input    kiosk -> agent   { source, text?, tap?, system?, lang? }   typed text, taps, silence timers
 *   aiva.presence kiosk -> agent   { camera, people[] }             who the camera sees, about 5 times a second
 *   aiva.heard    agent -> kiosk   { from, role, action, why, voice }   what was done with each spoken sentence, and why
 *
 * Every failure is reported, never thrown at the customer: the caller then uses browser speech (Tier 0).
 */
/** The agent's verdict on one spoken sentence (docs/EXTENSION-PLAN.md section 6). */
export interface Heard {
  from: string | null;
  role: "orderer" | "companion" | "unknown";
  action: "acted" | "confirm" | "repeat" | "ignored" | "new_customer";
  why: string;
  voice: number | null;
  /** The number of this sentence in the session's calibration log (the judge view's right / wrong buttons refer to it). */
  n?: number;
}

export interface LiveHandlers {
  onHeard?(heard: Heard): void;
  /** The customer's voice started or stopped, whether or not any words have arrived. */
  onTalking?(talking: boolean): void;
  /** The brain's answer. `spoken` is true when the agent speaks it; otherwise the browser voice must. */
  onTurn(result: TurnResult, spoken: boolean): void;
  onCaption(text: string, final: boolean): void;
  onState(state: "listening" | "thinking" | "speaking" | string): void;
  /** The agent's talking-face video arrived (a stream to show), or went away (null: back to the drawn face). */
  onVideo(stream: MediaStream | null): void;
  /** The agent's own voice (no talking-face video): a stream to analyse, so the 3D character's mouth follows it. */
  onAudio(stream: MediaStream | null): void;
  /** The agent detected the customer's language (auto mode): switch the screen's language to match. */
  onLanguage(lang: string): void;
  /** The room dropped after it had connected. */
  onDropped(): void;
}

export type LiveConnectResult = { ok: true } | { ok: false; reason: string };

const CONNECT_TIMEOUT_MS = 5000;
const AGENT_WAIT_MS = 8000;
/** After the agent appears in the room it still needs about a second to start listening; wait for its first status, but never longer than this. */
const READY_WAIT_MS = 4000;

type RoomT = import("livekit-client").Room;

export class LiveVoice {
  private room: RoomT | null = null;
  private agentHere: Promise<void> | null = null;
  private audio: HTMLMediaElement[] = [];
  private closing = false;
  /** The microphone chosen in the staff settings; empty for the browser's default. */
  micId = "";
  private gen = 0; // bumped by every disconnect, so a connect still in progress knows it was cancelled

  get connected(): boolean {
    return this.room !== null && this.room.state === "connected";
  }

  /**
   * Joins the room for this session and language, opens the microphone, and returns when the agent is in the room or on failure.
   * `micAfter` holds the microphone shut until it settles (the kiosk's own greeting must not be heard as the customer).
   */
  async connect(sessionId: string, lang: string, handlers: LiveHandlers, micAfter?: Promise<unknown>): Promise<LiveConnectResult> {
    await this.disconnect();
    this.closing = false;
    const mine = this.gen;
    const cancelled = () => mine !== this.gen;

    let creds: { url: string; token: string };
    try {
      const res = await fetch("/api/livekit-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, lang }),
      });
      if (!res.ok) return { ok: false, reason: (await res.json().catch(() => ({}))).error ?? `token_${res.status}` };
      creds = await res.json();
    } catch {
      return { ok: false, reason: "token_unreachable" };
    }
    if (cancelled()) return { ok: false, reason: "cancelled" }; // the session was reset while the token was being fetched

    try {
      const { Room, RoomEvent, Track } = await import("livekit-client");
      // Automatic gain control is off: it lifts every quiet sound toward the level of the nearest one, so a relative talking behind the customer arrives as
      // loud as the customer and is heard, written down and answered. Without it the person at the counter stays the loud one (the agent measures that), and
      // a voice from further away stays quiet. Echo cancellation stays (the kiosk's own speaker), noise suppression too, and Chrome's voice isolation is
      // asked for where it exists. ?agc=1 in the page's address brings the old behaviour back for a microphone that is too quiet.
      const agc = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("agc") === "1";
      const room = new Room({
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: agc,
          voiceIsolation: true,
          ...(this.micId ? { deviceId: this.micId } : {}),
        } as Record<string, unknown>,
      });
      this.room = room;

      let agentSeen: () => void = () => {};
      this.agentHere = new Promise<void>((resolve) => (agentSeen = resolve));
      const isAgent = (identity: string) => identity.startsWith("agent-"); // the voice agent; the avatar worker has its own identity
      room.on(RoomEvent.ParticipantConnected, (p) => isAgent(p.identity) && agentSeen());
      room.on(RoomEvent.ParticipantDisconnected, (p) => {
        // The agent left mid-session (crashed, restarted): nothing would answer any more, so leave the room and let the caller
        // fall back to the direct road instead of sending into silence.
        if (!isAgent(p.identity) || this.closing) return;
        void this.disconnect().then(() => handlers.onDropped());
      });

      // What the agent says arrives as text streams; the audio of its voice as a track.
      const listen = <T,>(topic: string, fn: (data: T) => void) =>
        room.registerTextStreamHandler(topic, async (reader) => {
          try {
            fn(JSON.parse(await reader.readAll()) as T);
          } catch {
            // a malformed message is ignored
          }
        });
      listen("aiva.turn", (d: { result: TurnResult; spoken: boolean }) => handlers.onTurn(d.result, d.spoken));
      listen("aiva.caption", (d: { text: string; final: boolean }) => handlers.onCaption(d.text, d.final));
      let agentReady: () => void = () => {};
      const ready = new Promise<void>((resolve) => (agentReady = resolve));
      listen("aiva.status", (d: { state: string }) => {
        agentReady();
        handlers.onState(d.state);
      });
      listen("aiva.heard", (d: Heard) => handlers.onHeard?.(d));
      listen("aiva.user", (d: { speaking: boolean }) => handlers.onTalking?.(d.speaking));
      listen("aiva.language", (d: { lang: string }) => handlers.onLanguage(d.lang));

      // The talking face publishes its voice and its picture as two tracks of one participant. They go into ONE MediaStream that the
      // <video> element plays, so the browser keeps the mouth and the sound in step. (Played as an <audio> element and a separate
      // video stream, they drift apart by a few hundred milliseconds, and nothing can pull them back together.)
      let face: MediaStream | null = null;
      const onBehalf = (p: { attributes?: Record<string, string> }) => !!p.attributes?.["lk.publish_on_behalf"];
      room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (onBehalf(participant)) {
          face ??= new MediaStream();
          face.addTrack(track.mediaStreamTrack);
          if (track.kind === Track.Kind.Video) handlers.onVideo(face); // shown once the picture is there; the voice joins the same stream
          return;
        }
        if (track.kind === Track.Kind.Audio) {
          const el = track.attach(); // no talking face video: the agent's voice plays on its own
          document.body.appendChild(el);
          this.audio.push(el);
          handlers.onAudio(new MediaStream([track.mediaStreamTrack])); // the character's mouth listens to the same voice
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
        if (onBehalf(participant) && face) {
          face.removeTrack(track.mediaStreamTrack);
          if (track.kind === Track.Kind.Video) {
            handlers.onVideo(null);
            face = null;
          }
        } else if (track.kind === Track.Kind.Video) {
          handlers.onVideo(null);
        } else if (track.kind === Track.Kind.Audio) {
          handlers.onAudio(null);
        }
      });
      room.on(RoomEvent.Disconnected, () => {
        handlers.onVideo(null);
        handlers.onAudio(null);
        if (!this.closing) handlers.onDropped();
      });

      await Promise.race([
        room.connect(creds.url, creds.token),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), CONNECT_TIMEOUT_MS)),
      ]);
      await micAfter;
      if (cancelled()) {
        await room.disconnect().catch(() => {});
        return { ok: false, reason: "cancelled" };
      }
      await room.localParticipant.setMicrophoneEnabled(true); // asks for the microphone if needed
      for (const p of room.remoteParticipants.values()) if (isAgent(p.identity)) agentSeen();
      // Wait for the agent, as promised above: if it never joins (dispatch failed), speech would go nowhere.
      await Promise.race([this.agentHere, new Promise((_, reject) => setTimeout(() => reject(new Error("agent_not_in_room")), AGENT_WAIT_MS))]);
      // In the room is not the same as ready: speech spoken before it starts listening would be lost. An older agent sends no status: then do not wait on it.
      await Promise.race([ready, new Promise<void>((resolve) => setTimeout(resolve, READY_WAIT_MS))]);
      if (cancelled()) {
        await room.disconnect().catch(() => {});
        return { ok: false, reason: "cancelled" };
      }
      return { ok: true };
    } catch (e) {
      const denied = e instanceof Error && /permission|denied|NotAllowed/i.test(e.message);
      if (cancelled()) return { ok: false, reason: "cancelled" }; // a newer connect or a reset already owns the room
      await this.disconnect();
      const why = e instanceof Error ? e.message : "";
      return { ok: false, reason: denied ? "mic_denied" : why === "timeout" ? "connect_timeout" : why === "agent_not_in_room" ? why : "connect_failed" };
    }
  }

  /** Typed text, a tap or a silence timer, through the agent (so its reply is spoken and logged like speech). Throws if the room is not ready. */
  async send(input: Omit<TurnInput, "sessionId">): Promise<void> {
    if (!this.connected || !this.room) throw new Error("not_connected");
    await Promise.race([this.agentHere, new Promise((_, reject) => setTimeout(() => reject(new Error("agent_not_in_room")), AGENT_WAIT_MS))]);
    await this.room.localParticipant.sendText(JSON.stringify(input), { topic: "aiva.input" });
  }

  /** Who the camera sees. Only the latest matters, so nothing waits and a failure is ignored. */
  sendPresence(message: PresenceMessage): void {
    if (!this.connected || !this.room) return;
    void this.room.localParticipant.sendText(JSON.stringify(message), { topic: "aiva.presence" }).catch(() => {});
  }

  /** The judge view's "that was me / not me" for sentence n (who really spoke), for the agent's calibration log. A failure is ignored. */
  sendLabel(n: number, customer: boolean): void {
    if (!this.connected || !this.room) return;
    void this.room.localParticipant.sendText(JSON.stringify({ n, customer }), { topic: "aiva.label" }).catch(() => {});
  }

  async setMic(on: boolean): Promise<void> {
    if (this.connected && this.room) await this.room.localParticipant.setMicrophoneEnabled(on);
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    this.gen++;
    for (const el of this.audio) el.remove();
    this.audio = [];
    const room = this.room;
    this.room = null;
    this.agentHere = null;
    if (room) await room.disconnect().catch(() => {});
  }
}

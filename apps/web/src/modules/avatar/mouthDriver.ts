/**
 * Turns a voice into mouth movement, for any 3D face. Two sources:
 *  - the agent's voice (Tier 1): the audio is analysed as the page plays it, so the mouth cannot drift from the sound.
 *    Loudness opens the jaw; the brightness of the sound (spectral centroid) widens the mouth ("ee") or rounds it ("oo");
 *  - the browser's own voice (Tier 0, or a language the agent does not speak): it cannot be analysed, so the mouth follows a
 *    speech-like rhythm while it speaks.
 */
export class MouthDriver {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private time = new Uint8Array(512);
  private freq = new Uint8Array(256);
  private phase = 0;
  open = 0;
  wide = 0.5;

  setAudio(stream: MediaStream | null): void {
    try {
      this.source?.disconnect();
    } catch {
      /* already gone */
    }
    this.source = null;
    this.analyser = null;
    if (!stream || stream.getAudioTracks().length === 0) return;
    try {
      this.ctx ??= new AudioContext();
      void this.ctx.resume();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.35;
      this.source = this.ctx.createMediaStreamSource(stream); // analysed only: the page's own audio element still plays it
      this.source.connect(this.analyser);
    } catch {
      this.analyser = null;
    }
  }

  /** Advance by `dt` seconds; returns the smoothed mouth openness and width, both 0..1. */
  step(dt: number, speaking: boolean, synthetic: boolean): { open: number; wide: number } {
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const k = (rate: number) => 1 - Math.exp(-dt * rate);
    let openTarget = 0;
    let wideTarget = 0.5;
    if (synthetic && speaking) {
      this.phase += dt * Math.PI * 2 * 6.4;
      const env = 0.5 + 0.5 * Math.sin(this.phase) * Math.sin(this.phase * 0.31 + 1.3);
      openTarget = 0.22 + 0.6 * Math.pow(clamp(env), 1.3);
      wideTarget = 0.5 + 0.35 * Math.sin(this.phase * 0.47);
    } else if (this.analyser) {
      this.analyser.getByteTimeDomainData(this.time);
      let sum = 0;
      for (let i = 0; i < this.time.length; i++) {
        const v = (this.time[i] - 128) / 128;
        sum += v * v;
      }
      openTarget = clamp((Math.sqrt(sum / this.time.length) - 0.012) * 7.5);
      if (openTarget > 0.05) {
        this.analyser.getByteFrequencyData(this.freq);
        let num = 0;
        let den = 0;
        for (let i = 2; i < 100; i++) {
          num += i * this.freq[i];
          den += this.freq[i];
        }
        wideTarget = clamp(((den > 0 ? num / den : 30) - 12) / 40);
      }
    }
    this.open += (openTarget - this.open) * k(openTarget > this.open ? 28 : 16);
    this.wide += (wideTarget - this.wide) * k(10);
    return { open: this.open, wide: this.wide };
  }

  dispose(): void {
    try {
      this.source?.disconnect();
    } catch {
      /* already gone */
    }
    void this.ctx?.close();
    this.ctx = null;
    this.analyser = null;
    this.source = null;
  }
}

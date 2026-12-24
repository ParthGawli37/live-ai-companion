// Notices when someone starts and stops talking, from the loudness of each short piece of sound.

export const RATE = 16000;

const loudness = (frame) => Math.sqrt(frame.reduce((sum, x) => sum + x * x, 0) / frame.length);

export class TurnDetector {
  constructor({ pauseMs = 700, startMs = 100, interruptMs = 260, lead = 400, longest = 60000 } = {}) {
    Object.assign(this, { pauseMs, startMs, interruptMs, lead, longest });
    this.background = 0.005;
    this.reset();
  }

  reset() {
    this.kept = []; // sound so far, or just the last moment while nobody is talking
    this.talking = false;
    this.loudMs = 0;
    this.quietMs = 0;
    this.totalMs = 0;
  }

  // `guarded` means the companion is speaking: some of it can leak back into the microphone, so
  // interrupting takes a louder and longer sound. Returns {type: "start"}, {type: "end", samples}
  // or nothing.
  hear(frame, guarded = false) {
    const ms = (frame.length / RATE) * 1000;
    const level = loudness(frame);
    const loud = level > Math.max(guarded ? 0.02 : 0.01, this.background * (guarded ? 5 : 3));
    // The background level drops at once and rises slowly, so speech barely moves it.
    this.background = Math.max(0.0005, Math.min(level, this.background * (this.talking ? 1.002 : 1.01)));
    this.kept.push(frame);

    if (!this.talking) {
      this.loudMs = loud ? this.loudMs + ms : Math.max(0, this.loudMs - ms);
      if (this.loudMs >= (guarded ? this.interruptMs : this.startMs)) {
        this.talking = true;
        this.quietMs = 0;
        this.totalMs = 0;
        return { type: "start" };
      }
      const spare = this.kept.length - Math.ceil((this.lead + this.loudMs) / ms);
      if (spare > 0) this.kept.splice(0, spare);
      return null;
    }

    this.totalMs += ms;
    this.quietMs = loud ? 0 : this.quietMs + ms;
    if (this.quietMs < this.pauseMs && this.totalMs < this.longest) return null;
    const samples = new Float32Array(this.kept.reduce((n, f) => n + f.length, 0));
    let at = 0;
    for (const f of this.kept) {
      samples.set(f, at);
      at += f.length;
    }
    this.reset();
    return { type: "end", samples };
  }
}

export function wav(samples) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return view.buffer;
}

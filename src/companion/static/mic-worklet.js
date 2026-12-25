// Runs on the audio thread and passes the microphone on in 32 ms pieces.
class Mic extends AudioWorkletProcessor {
  frame = new Float32Array(512);
  filled = 0;

  process([[input]]) {
    if (!input) return true;
    for (const sample of input) {
      this.frame[this.filled++] = sample;
      if (this.filled === this.frame.length) {
        this.port.postMessage(this.frame);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("mic", Mic);

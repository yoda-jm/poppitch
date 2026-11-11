// Mic capture (specs/03-time-model.md §4): forwards mono chunks stamped with their
// first frame index. Kept as plain JS so it can be loaded with audioWorklet.addModule.
const CHUNK = 1024;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(CHUNK);
    this.fill = 0;
    this.firstFrame = -1;
    this.active = true;
    this.port.onmessage = (e) => {
      if (e.data === "stop") this.active = false;
    };
  }

  process(inputs) {
    const input = inputs[0];
    const ch = input && input[0];
    if (ch) {
      let i = 0;
      while (i < ch.length) {
        if (this.fill === 0) this.firstFrame = currentFrame + i;
        const n = Math.min(ch.length - i, CHUNK - this.fill);
        this.buf.set(ch.subarray(i, i + n), this.fill);
        this.fill += n;
        i += n;
        if (this.fill === CHUNK) {
          const out = this.buf;
          this.port.postMessage({ firstFrame: this.firstFrame, samples: out }, [out.buffer]);
          this.buf = new Float32Array(CHUNK);
          this.fill = 0;
        }
      }
    }
    return this.active;
  }
}

registerProcessor("capture-processor", CaptureProcessor);

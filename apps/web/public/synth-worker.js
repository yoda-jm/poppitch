/* PopPitch: renders MIDI files to audio with FluidSynth (WebAssembly), the same synth and sound
 * font as the importer, so a speed without a published file sounds exactly like the others.
 * Classic worker (FluidSynth's Emscripten build is loaded with importScripts).
 *
 * Messages in:
 *   { type: "init", libs: [libfluidsynthUrl, jsSynthesizerUrl], soundfont: ArrayBuffer }
 *   { type: "render", id, midi: ArrayBuffer, rate, sampleRate, synthGain, gain, trimSamples,
 *     expectSeconds }
 * Messages out:
 *   { type: "ready" } | { type: "progress", id, done } (0–1)
 *   { type: "result", id, samples: Float32Array } | { type: "error", id?, message }
 */
"use strict";

let soundfont = null;
let ready = null;

function post(m, transfer) {
  self.postMessage(m, transfer || []);
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      soundfont = m.soundfont;
      if (!ready) {
        importScripts(...m.libs);
        ready = self.JSSynth.waitForReady().then(() => {
          // FluidSynth's notes about stubbed file functions and unused channels are noise here.
          self.JSSynth.disableLogging();
        });
      }
      await ready;
      post({ type: "ready" });
    } else if (m.type === "render") {
      await ready;
      const samples = await render(m);
      post({ type: "result", id: m.id, samples }, [samples.buffer]);
    }
  } catch (err) {
    post({ type: "error", id: m.id, message: err && err.message ? err.message : String(err) });
  }
};

async function render(m) {
  const syn = new self.JSSynth.Synthesizer();
  // Same settings as the importer's command line: -R 0 -C 0 -g <synthGain> -r <sampleRate>.
  syn.init(m.sampleRate, {
    reverbActive: false,
    chorusActive: false,
    initialGain: m.synthGain,
  });
  try {
    await syn.loadSFont(soundfont.slice(0));
    await syn.addSMFDataToPlayer(m.midi);
    // Internal tempo multiplier: every tempo of the file scaled by `rate`.
    syn.setPlayerTempo(0, m.rate);
    await syn.playPlayer();
    const block = 4096;
    const chunks = [];
    let frames = 0;
    let quiet = 0;
    const expect = Math.max(1, m.expectSeconds * m.sampleRate);
    let lastProgress = 0;
    // Render until the player is done and the release tails have died out (max 8 s).
    for (;;) {
      const l = new Float32Array(block);
      const r = new Float32Array(block);
      syn.render([l, r]);
      const mono = new Float32Array(block);
      let peak = 0;
      for (let i = 0; i < block; i++) {
        const v = (l[i] + r[i]) * 0.5;
        mono[i] = v;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
      chunks.push(mono);
      frames += block;
      if (!syn.isPlayerPlaying()) {
        quiet = peak * m.gain < 1e-4 ? quiet + block : 0;
        if (quiet > m.sampleRate * 0.5 || frames > expect + m.sampleRate * 8) break;
      }
      const done = Math.min(1, frames / expect);
      if (done - lastProgress >= 0.05) {
        lastProgress = done;
        post({ type: "progress", id: m.id, done });
      }
    }
    const trim = Math.min(m.trimSamples, frames);
    const out = new Float32Array(frames - trim);
    let o = -trim;
    for (const c of chunks) {
      for (let i = 0; i < c.length; i++, o++) if (o >= 0) out[o] = c[i] * m.gain;
    }
    return out;
  } finally {
    syn.close();
  }
}

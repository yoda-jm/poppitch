/**
 * Renders a part's MIDI files at any speed in the browser, with the importer's synth (FluidSynth
 * compiled to WebAssembly) and sound font: no time-stretching, so slowed tracks sound exactly
 * like the published renders (specs/increments/I10). Runs in a classic worker
 * (public/synth-worker.js) that stays alive for the session, with the sound font loaded once.
 */
import { authFetch } from "../app/session";
import libfluidsynthUrl from "js-synthesizer/externals/libfluidsynth-2.4.6.js?url";
import jsSynthesizerUrl from "js-synthesizer/dist/js-synthesizer.min.js?url";
import type { Manifest } from "@poppitch/schema";
import { ARRANGEMENTS_BASE } from "../app/config";
import { fetchIndex } from "./loader";

type Out =
  | { type: "ready" }
  | { type: "progress"; id: number; done: number }
  | { type: "result"; id: number; samples: Float32Array }
  | { type: "error"; id?: number; message: string };

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (x: Float32Array) => void; reject: (e: Error) => void; progress?: (d: number) => void }
>();

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const r = await authFetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

/** Starts the worker and loads the sound font of the catalogue (once per session). */
function init(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    const index = await fetchIndex();
    if (!index.soundfont) throw new Error("No sound font published for in-app renders");
    const sf = await fetchBytes(`${ARRANGEMENTS_BASE}/${index.soundfont.path}`);
    worker = new Worker("/synth-worker.js");
    await new Promise<void>((resolve, reject) => {
      worker!.onmessage = (e: MessageEvent<Out>) => {
        const m = e.data;
        if (m.type === "ready") resolve();
        else if (m.type === "error" && m.id === undefined) reject(new Error(m.message));
        else if (m.type === "progress") pending.get(m.id)?.progress?.(m.done);
        else if (m.type === "result" || m.type === "error") {
          const p = pending.get(m.id!);
          pending.delete(m.id!);
          if (m.type === "result") p?.resolve(m.samples);
          else p?.reject(new Error(m.message));
        }
      };
      worker!.onerror = (e) => reject(new Error(e.message || "synth worker failed"));
      worker!.postMessage(
        {
          type: "init",
          libs: [
            new URL(libfluidsynthUrl, location.href).href,
            new URL(jsSynthesizerUrl, location.href).href,
          ],
          soundfont: sf,
        },
        [sf],
      );
    });
  })();
  ready.catch(() => {
    ready = null;
    worker?.terminate();
    worker = null;
  });
  return ready;
}

/** Whether this part can be rendered at any speed in the app. */
export function canRenderMidi(m: Manifest, partId: string): boolean {
  const p = m.parts.find((x) => x.id === partId);
  return Boolean(p?.audio?.midi && m.audio?.synth);
}

/**
 * The part and minus tracks of `partId` at `rate`, as mono samples at the importer's sample
 * rate, gain and trim applied: audio time = performance time / rate, like a published render.
 */
export async function renderPartAt(
  m: Manifest,
  partId: string,
  rate: number,
  onProgress?: (done: number) => void,
): Promise<{ part: Float32Array; minus: Float32Array; sampleRate: number }> {
  const p = m.parts.find((x) => x.id === partId);
  const midi = p?.audio?.midi;
  const synth = m.audio?.synth;
  if (!midi || !synth) throw new Error(`No MIDI for part ${partId}`);
  await init();
  const v = encodeURIComponent(m.contentHash);
  const [pm, mm] = await Promise.all([
    fetchBytes(`${ARRANGEMENTS_BASE}/${m.id}/${midi.part}?v=${v}`),
    fetchBytes(`${ARRANGEMENTS_BASE}/${m.id}/${midi.minus}?v=${v}`),
  ]);
  const progress = [0, 0];
  const one = (bytes: ArrayBuffer, k: number) =>
    new Promise<Float32Array>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, {
        resolve,
        reject,
        progress: (d) => {
          progress[k] = d;
          onProgress?.((progress[0]! + progress[1]!) / 2);
        },
      });
      worker!.postMessage(
        {
          type: "render",
          id,
          midi: bytes,
          rate,
          sampleRate: synth.sampleRate,
          synthGain: synth.synthGain,
          gain: synth.gain,
          trimSamples: synth.trimSamples,
          expectSeconds: m.durationSeconds / rate,
        },
        [bytes],
      );
    });
  // One after the other in the same worker: bounded memory, and the second waits its turn.
  const part = await one(pm, 0);
  const minus = await one(mm, 1);
  return { part, minus, sampleRate: synth.sampleRate };
}

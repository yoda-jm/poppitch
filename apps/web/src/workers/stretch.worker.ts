/// <reference lib="webworker" />
/**
 * Slows a part's two tracks down to a free speed (pitch kept): one alignment computed on their
 * mix, applied to both so the voice and the accompaniment stay together.
 */
import { applyStretch, stretchPlan } from "@poppitch/core";
import type { StretchOut, StretchRequest } from "./protocol";

const post = (m: StretchOut, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<StretchRequest>) => {
  const { part, minus, sampleRate, factor } = e.data;
  try {
    const len = Math.max(part[0]!.length, minus[0]!.length);
    const mix = new Float32Array(len);
    for (const ch of [...part, ...minus])
      for (let i = 0; i < ch.length; i++) mix[i] = mix[i]! + ch[i]!;
    const plan = stretchPlan(mix, sampleRate, factor);
    const out = (chs: Float32Array[]) => chs.map((c) => applyStretch(c, plan));
    const p = out(part);
    const m = out(minus);
    post(
      { type: "result", part: p, minus: m },
      [...p, ...m].map((c) => c.buffer),
    );
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

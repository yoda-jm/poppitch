import type { NoteFlag, Phrase } from "@poppitch/schema";
import type { Segment, TakeReport, Thresholds } from "@poppitch/core";

/** Live frame, in context time. */
export interface LiveFrame {
  c: number;
  f0: number | null;
  conf: number;
  db: number;
}

export type PitchIn =
  | { type: "config"; sampleRate: number; minHz: number; maxHz: number }
  | { type: "chunk"; firstFrame: number; samples: Float32Array };

export type PitchOut = { type: "frames"; frames: LiveFrame[] };

export interface AnalyzeRequest {
  type: "analyze";
  pcm: Float32Array;
  firstFrame: number;
  sampleRate: number;
  segments: Segment[];
  /** End performance time of each segment's range. */
  rangeEnd: number;
  latencySeconds: number;
  calibrated: boolean;
  notes: {
    id: string;
    startSeconds: number;
    endSeconds: number;
    pitches: number[];
    flags: NoteFlag[];
  }[];
  phrases: Phrase[];
  thresholds: Thresholds;
  tuningA4Hz: number;
  /** Measured during calibration (input check), when available. */
  noiseFloorDb: number | null;
  minHz: number;
  maxHz: number;
}

/** Compact trace for drawing and storage: performance time, fractional MIDI (NaN = unvoiced), confidence. */
export interface Trace {
  t: Float32Array;
  midi: Float32Array;
  conf: Float32Array;
  db: Float32Array;
}

export interface SegmentAnalysis {
  segmentId: number;
  from: number;
  to: number;
  /** Playback speed of this pass; absent on takes recorded before slow-down (= 1). */
  rate?: number;
  report: TakeReport;
  trace: Trace;
}

export type AnalyzeOut =
  | { type: "progress"; done: number }
  | { type: "result"; segments: SegmentAnalysis[] }
  | { type: "error"; message: string };

/** Main thread → stretch worker: the part's tracks (one array per channel). */
export interface StretchRequest {
  part: Float32Array[];
  minus: Float32Array[];
  sampleRate: number;
  /** Output duration / input duration (> 1 = slower). */
  factor: number;
}

export type StretchOut =
  | { type: "result"; part: Float32Array[]; minus: Float32Array[] }
  | { type: "error"; message: string };

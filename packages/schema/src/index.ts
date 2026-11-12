// Package format (specs/02-package-format.md). This file is normative.
import { z } from "zod";

export const SCHEMA_VERSION = 1;

const seconds = z.number().finite();
const midi = z.number().int().min(0).max(127);

export const AudioFileSchema = z.object({
  path: z.string().min(1),
  /** First onset detected in the uncompressed render (seconds, performance time). */
  firstOnsetSeconds: seconds.nullable(),
  bytes: z.number().int().nonnegative(),
});
export type AudioFile = z.infer<typeof AudioFileSchema>;

export const TempoEventSchema = z.object({
  seconds,
  bpm: z.number().positive(),
});

export const MeasureOccurrenceSchema = z.object({
  occ: z.number().int().nonnegative(),
  index: z.number().int().nonnegative(),
  number: z.string(),
  pass: z.number().int().positive(),
  startSeconds: seconds,
  endSeconds: seconds,
  timeSignature: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  rehearsalMark: z.string().nullable(),
});
export type MeasureOccurrence = z.infer<typeof MeasureOccurrenceSchema>;

export const BeatSchema = z.object({
  seconds,
  occ: z.number().int().nonnegative(),
  beat: z.number().int().positive(),
  downbeat: z.boolean(),
});
export type Beat = z.infer<typeof BeatSchema>;

export const PartSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(1),
  sourceName: z.string(),
  order: z.number().int().nonnegative(),
  singable: z.boolean(),
  range: z.object({ minMidi: midi, maxMidi: midi }).nullable(),
  hasLyrics: z.boolean(),
  hasDivisi: z.boolean(),
  audio: z
    .object({
      part: AudioFileSchema,
      minus: AudioFileSchema,
      /** Slowed-down renders (audio time = performance time / rate). Optional: older packages. */
      slow: z
        .array(
          z.object({
            rate: z.number().positive().lt(1),
            part: AudioFileSchema,
            minus: AudioFileSchema,
          }),
        )
        .optional(),
      /**
       * MIDI of the part and of the rest (as rendered at 100 %), so the app can render any
       * speed itself (with `audio.synth` and the index sound font). Optional: older packages.
       */
      midi: z.object({ part: z.string().min(1), minus: z.string().min(1) }).optional(),
    })
    .nullable(),
});
export type Part = z.infer<typeof PartSchema>;

export const ManifestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  contentHash: z.string(),
  source: z.object({
    sha256: z.string(),
    /** Slug of the source file name, to tell apart different scores with the same title. */
    fileKey: z.string(),
    musescoreVersion: z.string(),
    importerVersion: z.string(),
  }),
  tuningA4Hz: z.number().positive(),
  durationSeconds: seconds.positive(),
  key: z.object({ fifths: z.number().int(), mode: z.string() }).nullable(),
  tempoMap: z.array(TempoEventSchema).min(1),
  measures: z.array(MeasureOccurrenceSchema).min(1),
  beats: z.array(BeatSchema),
  parts: z.array(PartSchema).min(1),
  audio: z
    .object({
      full: AudioFileSchema,
      codec: z.string(),
      sampleRate: z.number().int().positive(),
      channels: z.number().int().positive(),
      renderer: z.object({
        engine: z.string(),
        soundfont: z.string(),
        voiceProgram: z.number().int(),
      }),
      /**
       * How the importer turned the synth output into the published files, for renders made
       * in the app: samples × gain, the first `trimSamples` dropped (render latency), at
       * `sampleRate`, FluidSynth with reverb and chorus off and `synthGain`.
       */
      synth: z
        .object({
          sampleRate: z.number().int().positive(),
          synthGain: z.number().positive(),
          gain: z.number().positive(),
          trimSamples: z.number().int().nonnegative(),
        })
        .optional(),
    })
    .nullable(),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const NoteFlagSchema = z.enum([
  "glissandoIn",
  "glissandoOut",
  "grace",
  "fermata",
  "staccato",
  "breathAfter",
]);
export type NoteFlag = z.infer<typeof NoteFlagSchema>;

export const LyricSchema = z.object({
  text: z.string(),
  syllabic: z.enum(["single", "begin", "middle", "end"]),
  verse: z.number().int().positive(),
  melisma: z.boolean(),
});
export type Lyric = z.infer<typeof LyricSchema>;

export const NoteSchema = z.object({
  id: z.string(),
  startSeconds: seconds,
  endSeconds: seconds,
  pitches: z.array(midi).min(1),
  occ: z.number().int().nonnegative(),
  measureNumber: z.string(),
  beatPosition: z.number(),
  tiedFromPrevious: z.boolean(),
  lyric: LyricSchema.nullable(),
  flags: z.array(NoteFlagSchema),
});
export type Note = z.infer<typeof NoteSchema>;

export const PhraseSchema = z.object({
  id: z.string(),
  startSeconds: seconds,
  endSeconds: seconds,
  noteIds: z.array(z.string()).min(1),
});
export type Phrase = z.infer<typeof PhraseSchema>;

/** Performance marking shown on the highway: dynamic, hairpin, tempo or other text. */
export const MarkSchema = z.object({
  kind: z.enum(["dynamic", "crescendo", "diminuendo", "tempo", "text"]),
  startSeconds: seconds,
  /** Hairpins only: where the hairpin ends. */
  endSeconds: seconds.nullable(),
  text: z.string(),
});
export type Mark = z.infer<typeof MarkSchema>;

export const PartTimelineSchema = z.object({
  notes: z.array(NoteSchema),
  phrases: z.array(PhraseSchema),
  /** Optional: packages imported before marks were added have none. */
  marks: z.array(MarkSchema).optional(),
});
export type PartTimeline = z.infer<typeof PartTimelineSchema>;

export const TimelineSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  parts: z.record(z.string(), PartTimelineSchema),
});
export type Timeline = z.infer<typeof TimelineSchema>;

export const IndexEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  durationSeconds: seconds,
  parts: z.array(z.object({ id: z.string(), label: z.string(), singable: z.boolean() })),
  contentHash: z.string(),
  downloadBytes: z.number().int().nonnegative(),
});
export type IndexEntry = z.infer<typeof IndexEntrySchema>;

export const IndexSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  generatedAt: z.string(),
  songs: z.array(IndexEntrySchema),
  /** Sound font with every preset the songs' MIDI files use (renders made in the app). */
  soundfont: z.object({ path: z.string().min(1), bytes: z.number().int().positive() }).optional(),
});
export type Index = z.infer<typeof IndexSchema>;

export const OverridesSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  title: z.string().optional(),
  parts: z
    .record(
      z.string(),
      z.object({ label: z.string().optional(), singable: z.boolean().optional() }),
    )
    .optional(),
});
export type Overrides = z.infer<typeof OverridesSchema>;

/** Throws a readable error when a package does not match the schema. */
export function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown, what: string): T {
  const r = schema.safeParse(data);
  if (!r.success) {
    if (
      typeof data === "object" &&
      data !== null &&
      "schemaVersion" in data &&
      (data as { schemaVersion: unknown }).schemaVersion !== SCHEMA_VERSION
    ) {
      throw new Error(
        `${what}: unsupported schemaVersion ${String((data as { schemaVersion: unknown }).schemaVersion)} (expected ${SCHEMA_VERSION})`,
      );
    }
    throw new Error(
      `${what}: invalid (${r.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")})`,
    );
  }
  return r.data;
}

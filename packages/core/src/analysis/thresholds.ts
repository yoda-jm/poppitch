/** Default diagnostic thresholds (specs/04-diagnostics.md §3). Initial values, to be tuned. */
export interface Thresholds {
  /** Minimum detector confidence for a frame to count as voiced. */
  voicedConfidence: number;
  /** Frame level must exceed noise floor by this many dB. */
  voicedAboveNoiseDb: number;
  /** Mean confidence below which a note is reported as uncertain. */
  reportConfidence: number;
  searchBeforeS: number;
  searchAfterS: number;
  minVoicedRunS: number;
  shortNoteS: number;
  attackWindowS: number;
  attackOnTargetCents: number;
  convergenceToleranceCents: number;
  convergenceHoldS: number;
  /** Converging within this time still counts as `ok`. */
  convergenceOkS: number;
  sustainInTuneCents: number;
  sustainClearCents: number;
  driftMinSustainS: number;
  driftReportCents: number;
  onsetInTimeMs: number;
  onsetClearMs: number;
  earlyReleaseMs: number;
  earlyReleaseMinNoteS: number;
  heldIntoRestMs: number;
  neighbourMinCents: number;
  neighbourSnapCents: number;
  neighbourMaxSpreadCents: number;
  octaveSnapCents: number;
  octaveMinConfidence: number;
  octaveMinDurationS: number;
  missedCoverage: number;
  uncertainCoverage: number;
  aggregateMinEvaluableShare: number;
  extraMinDurationS: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  voicedConfidence: 0.5,
  voicedAboveNoiseDb: 12,
  reportConfidence: 0.55,
  searchBeforeS: 0.25,
  searchAfterS: 0.15,
  minVoicedRunS: 0.04,
  shortNoteS: 0.15,
  attackWindowS: 0.03,
  attackOnTargetCents: 30,
  convergenceToleranceCents: 25,
  convergenceHoldS: 0.08,
  convergenceOkS: 0.15,
  sustainInTuneCents: 20,
  sustainClearCents: 50,
  driftMinSustainS: 0.6,
  driftReportCents: 25,
  onsetInTimeMs: 60,
  onsetClearMs: 150,
  earlyReleaseMs: 150,
  earlyReleaseMinNoteS: 0.5,
  heldIntoRestMs: 200,
  neighbourMinCents: 70,
  neighbourSnapCents: 35,
  neighbourMaxSpreadCents: 30,
  octaveSnapCents: 50,
  octaveMinConfidence: 0.8,
  octaveMinDurationS: 0.2,
  missedCoverage: 0.2,
  uncertainCoverage: 0.5,
  aggregateMinEvaluableShare: 0.6,
  extraMinDurationS: 0.3,
};

export type Strictness = "relaxed" | "normal" | "demanding";

export const STRICTNESS_FACTOR: Record<Strictness, number> = {
  relaxed: 1.5,
  normal: 1,
  demanding: 0.7,
};

/** Scales the tolerance-type thresholds (cents and ms bands) by the strictness factor (04 §7). */
export function thresholdsFor(
  strictness: Strictness,
  base: Thresholds = DEFAULT_THRESHOLDS,
): Thresholds {
  const f = STRICTNESS_FACTOR[strictness];
  return {
    ...base,
    attackOnTargetCents: base.attackOnTargetCents * f,
    convergenceToleranceCents: base.convergenceToleranceCents * f,
    convergenceOkS: base.convergenceOkS * f,
    sustainInTuneCents: base.sustainInTuneCents * f,
    sustainClearCents: base.sustainClearCents * f,
    driftReportCents: base.driftReportCents * f,
    onsetInTimeMs: base.onsetInTimeMs * f,
    onsetClearMs: base.onsetClearMs * f,
    earlyReleaseMs: base.earlyReleaseMs * f,
    heldIntoRestMs: base.heldIntoRestMs * f,
  };
}

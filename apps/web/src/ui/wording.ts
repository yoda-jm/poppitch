/** Supportive per-note sentences (specs/04-diagnostics.md §6). Values rounded to 5 cents / 10 ms. */
import type { NoteResult } from "@poppitch/core";
import { approx, t } from "../i18n/i18n";

export function noteSentences(r: NoteResult, calibrated: boolean): string[] {
  const out: string[] = [];
  const c = (v: number) => approx(Math.abs(v), 5);
  const ms = (v: number) => approx(Math.abs(v), 10);
  if (r.status === "missed") return [t("w.missed")];
  if (r.reasons.includes("noSignal")) return [t("w.noSignal")];
  if (r.reasons.includes("clipping")) out.push(t("w.clipping"));
  if (r.reasons.includes("octaveSuspect")) out.push(t("w.octaveSuspect"));
  if (r.status === "uncertain" && !out.length) out.push(t("w.uncertain"));
  if (r.octave !== null) out.push(t(r.octave > 0 ? "w.octaveAbove" : "w.octaveBelow"));
  if (r.divisiLine) out.push(t(r.divisiLine === "upper" ? "w.divisiUpper" : "w.divisiLower"));
  const attackFinding = r.reasons.includes("attackBelow") || r.reasons.includes("attackAbove");
  if (
    r.attackDirection &&
    r.attackDirection !== "on" &&
    r.attackCents !== null &&
    !attackFinding &&
    r.converged &&
    r.convergenceMs !== null
  ) {
    // Corrected within the allowance: a scoop, or (large offsets) a slide from the previous note.
    const dir = t(r.attackDirection === "below" ? "w.below" : "w.above");
    out.push(
      Math.abs(r.attackCents) > 100
        ? t("w.legatoSlide", { ms: ms(r.convergenceMs) })
        : t("w.scoop", { cents: c(r.attackCents), dir, ms: ms(r.convergenceMs) }),
    );
  } else if (r.attackDirection && r.attackCents !== null && r.attackDirection !== "on") {
    const dir = t(r.attackDirection === "below" ? "w.below" : "w.above");
    if (r.converged && r.convergenceMs !== null) {
      out.push(t("w.attackConverged", { cents: c(r.attackCents), dir, ms: ms(r.convergenceMs) }));
    } else {
      out.push(t("w.attack", { cents: c(r.attackCents), dir }));
    }
  } else if (r.attackDirection === "on") {
    out.push(t("w.attackOn"));
  }
  if (r.converged === false && r.sustainMedianCents !== null) {
    out.push(
      t("w.notSettled", {
        cents: c(r.sustainMedianCents),
        dir: t(r.sustainMedianCents < 0 ? "w.below" : "w.above"),
      }),
    );
  }
  if (r.neighbourSemitones !== null) {
    const n = r.neighbourSemitones;
    out.push(t("w.neighbour", { n: Math.abs(n), dir: t(n > 0 ? "w.aboveNote" : "w.belowNote") }));
  } else if (r.sustainMedianCents !== null && r.octave === null && r.status !== "uncertain") {
    const v = r.sustainMedianCents;
    if (r.reasons.includes("sustainFlatClear") || r.reasons.includes("sustainSharpClear")) {
      out.push(t(v < 0 ? "w.sustainFlatClear" : "w.sustainSharpClear", { cents: c(v) }));
    } else if (r.reasons.includes("sustainFlat") || r.reasons.includes("sustainSharp")) {
      out.push(t(v < 0 ? "w.sustainFlat" : "w.sustainSharp", { cents: c(v) }));
    } else if (
      r.reasons.includes("sustainFlatSlight") ||
      r.reasons.includes("sustainSharpSlight")
    ) {
      out.push(t(v < 0 ? "w.sustainFlatSlight" : "w.sustainSharpSlight", { cents: c(v) }));
    } else {
      out.push(t("w.sustainInTune"));
    }
  }
  if (r.reasons.includes("unstable") && r.sustainSpreadCents !== null)
    out.push(t("w.unstable", { cents: c(r.sustainSpreadCents) }));
  if (r.vibrato)
    out.push(
      t("w.vibrato", { hz: approx(r.vibrato.rateHz, 0.5), cents: c(r.vibrato.extentCents) }),
    );
  if (r.reasons.includes("driftDown") && r.driftTotalCents !== null)
    out.push(t("w.driftDown", { cents: c(r.driftTotalCents) }));
  if (r.reasons.includes("driftUp") && r.driftTotalCents !== null)
    out.push(t("w.driftUp", { cents: c(r.driftTotalCents) }));
  if (calibrated && r.onsetDeltaMs !== null) {
    if (r.reasons.includes("early") || r.reasons.includes("earlyClear"))
      out.push(t("w.early", { ms: ms(r.onsetDeltaMs) }));
    else if (r.reasons.includes("late") || r.reasons.includes("lateClear"))
      out.push(t("w.late", { ms: ms(r.onsetDeltaMs) }));
    else out.push(t("w.inTime"));
  } else if (!calibrated && r.onsetDeltaMs !== null) {
    out.push(t("w.timingNotCalibrated"));
  }
  if (r.reasons.includes("earlyRelease") && r.releaseDeltaMs !== null)
    out.push(t("w.earlyRelease", { ms: ms(r.releaseDeltaMs) }));
  if (r.reasons.includes("heldIntoRest") && r.releaseDeltaMs !== null)
    out.push(t("w.heldIntoRest", { ms: ms(r.releaseDeltaMs) }));
  if (r.reasons.includes("glissando")) out.push(t("w.glissando"));
  if (r.reasons.includes("shortNote")) out.push(t("w.shortNote"));
  return out;
}

export function statusLabel(s: NoteResult["status"]): string {
  return t(`status.${s}`);
}

/** "± 1 comma (≈ 22 cents)" — pitch tolerance as shown in settings and takes (04 §7). */
export function toleranceLabel(cents: number): string {
  return t("settings.toleranceCents", { cents: Math.round(cents) });
}

/** The four held-note bands for a tolerance, rounded for display. */
export function bandsLabel(acceptableCents: number): string {
  return t("settings.bands", {
    inTune: Math.round(acceptableCents / 2),
    acceptable: Math.round(acceptableCents),
    toFix: Math.round((acceptableCents * 5) / 3),
  });
}

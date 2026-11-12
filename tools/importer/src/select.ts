/** Which files of the tracks folder `--all` imports. */

/** Preferred source when one song exists in several formats: only .mscz keeps D.S./coda jumps. */
const RANK: Record<string, number> = { mscz: 0, mxl: 1, musicxml: 2, xml: 3 };

export const SCORE_EXT = /\.(mscz|mxl|musicxml|xml)$/i;

/**
 * One file per song: among files with the same name but a different score extension, keep the
 * best-ranked one, so a MusicXML export never overwrites the package built from its .mscz.
 */
export function pickScores(names: readonly string[]): string[] {
  const best = new Map<string, string>();
  const rank = (n: string) => RANK[SCORE_EXT.exec(n)![1]!.toLowerCase()]!;
  for (const n of names) {
    if (!SCORE_EXT.test(n)) continue;
    const key = n.replace(SCORE_EXT, "").toLowerCase();
    const cur = best.get(key);
    if (cur === undefined || rank(n) < rank(cur)) best.set(key, n);
  }
  return [...best.values()].sort();
}

/** A plain .xml file is a score only if it is MusicXML (the folder may hold other XML). */
export function isMusicXml(head: string): boolean {
  return /<score-(partwise|timewise)[\s>]/.test(head);
}

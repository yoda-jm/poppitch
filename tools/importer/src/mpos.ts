/** Parses MuseScore measure-position files (.mpos): playback order of measures with ms positions. */
export interface MposEvent {
  measureIndex: number;
  ms: number;
}

export function parseMpos(xml: string): { measureCount: number; events: MposEvent[] } {
  const measureCount = (xml.match(/<element\s/g) ?? []).length;
  const events: MposEvent[] = [];
  for (const m of xml.matchAll(/<event\s+elid="(\d+)"\s+position="(\d+)"/g)) {
    events.push({ measureIndex: Number(m[1]), ms: Number(m[2]) });
  }
  return { measureCount, events };
}

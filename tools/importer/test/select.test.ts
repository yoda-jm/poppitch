import { describe, expect, it } from "vitest";
import { isMusicXml, pickScores } from "../src/select";

describe("pickScores", () => {
  it("prefers .mscz over a MusicXML export of the same song", () => {
    expect(
      pickScores([
        "Song (SATB).musicxml",
        "Song (SATB).mscz",
        "Other.xml",
        "Other.MXL",
        "notes.pdf",
        "Solo.musicxml",
      ]),
    ).toEqual(["Other.MXL", "Solo.musicxml", "Song (SATB).mscz"]);
  });
  it("recognises MusicXML in a plain .xml file", () => {
    expect(isMusicXml('<?xml version="1.0"?>\n<score-partwise version="2.0">')).toBe(true);
    expect(isMusicXml('<?xml version="1.0"?>\n<rss>')).toBe(false);
  });
});

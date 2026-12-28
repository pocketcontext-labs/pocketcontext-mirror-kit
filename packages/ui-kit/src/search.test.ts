import { describe, expect, it } from "vitest";
import { splitHighlightSegments } from "./search";

describe("splitHighlightSegments", () => {
  it("highlights longest phrases before individual tokens without HTML injection", () => {
    const segs = splitHighlightSegments(
      'Invoice <script>alert(1)</script> from Acme Cloud for cloud billing',
      ["cloud", "Acme Cloud"],
    );
    expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(["Acme Cloud", "cloud"]);
    expect(segs.map((s) => s.text).join("")).toBe(
      'Invoice <script>alert(1)</script> from Acme Cloud for cloud billing',
    );
  });

  it("returns original text untouched when terms are empty or single-char", () => {
    expect(splitHighlightSegments("Hello world", ["a", ""])).toEqual([
      { text: "Hello world", hit: false },
    ]);
  });
});

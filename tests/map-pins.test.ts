import { describe, it, expect } from "vitest";
import {
  cssToken,
  pinGlyphPath,
  pinStatus,
  pricePinIcon,
  type PinPalette,
} from "../src/lib/google-maps";

const palette: PinPalette = {
  available: "rgb(1, 2, 3)",
  taken: "rgb(4, 5, 6)",
  outside: "rgb(7, 8, 9)",
  selected: "rgb(10, 11, 12)",
  ev: "rgb(13, 14, 15)",
  ink: "rgb(16, 17, 18)",
  text: "rgb(19, 20, 21)",
};

function decode(url: string): string {
  return decodeURIComponent(url.slice(url.indexOf(",") + 1));
}

describe("pin status", () => {
  it("reports outside before availability, then available/taken", () => {
    expect(pinStatus({ available: true, outside: false })).toBe("available");
    expect(pinStatus({ available: false, outside: false })).toBe("taken");
    expect(pinStatus({ available: true, outside: true })).toBe("outside");
    expect(pinStatus({ available: false, outside: true })).toBe("outside");
  });

  it("draws a distinct glyph for each status", () => {
    const paths = new Set([
      pinGlyphPath("available"),
      pinGlyphPath("taken"),
      pinGlyphPath("outside"),
    ]);
    expect(paths.size).toBe(3);
    expect(pinGlyphPath("outside")).toContain("h8");
  });
});

describe("price pin icon", () => {
  it("fills from the status token, not a hard-coded colour", () => {
    const available = decode(pricePinIcon("available", "₹150", palette).url);
    const taken = decode(pricePinIcon("taken", "₹150", palette).url);
    const outside = decode(pricePinIcon("outside", "₹150", palette).url);

    expect(available).toContain(`fill='${palette.available}'`);
    expect(taken).toContain(`fill='${palette.taken}'`);
    expect(outside).toContain(`fill='${palette.outside}'`);
    expect(available).not.toBe(taken);
  });

  it("adds a thicker primary ring for the selected pin", () => {
    const plain = decode(pricePinIcon("available", "₹150", palette).url);
    const selected = decode(pricePinIcon("available", "₹150", palette, { selected: true }).url);

    expect(plain).toContain(`stroke='${palette.ink}' stroke-width='2'`);
    expect(selected).toContain(`stroke='${palette.selected}' stroke-width='3'`);
  });

  it("adds the accent EV badge without changing the availability fill", () => {
    const plain = pricePinIcon("available", "₹150", palette);
    const ev = pricePinIcon("available", "₹150", palette, { ev: true });
    const svg = decode(ev.url);

    expect(ev.width).toBeGreaterThan(plain.width);
    expect(svg).toContain(`fill='${palette.ev}'`);
    expect(svg).toContain(`fill='${palette.available}'`);
  });

  it("strips markup characters from the label", () => {
    const svg = decode(pricePinIcon("available", "<b>&150", palette).url);
    expect(svg).not.toContain("<b>");
    expect(svg).not.toContain("&150");
    expect(svg).toContain("b150");
  });

  it("contains none of the old hard-coded brand colours", () => {
    const urls = [
      pricePinIcon("available", "₹150", palette).url,
      pricePinIcon("taken", "₹150", palette).url,
      pricePinIcon("outside", "₹150", palette).url,
      pricePinIcon("available", "₹150", palette, { selected: true, ev: true }).url,
    ].join(" ");
    expect(urls).not.toMatch(/#(?:443A78|F2A522|1FA35A|E85D3D|8A8496|ffffff)/i);
  });
});

describe("css token resolution", () => {
  it("falls back to system colours outside the browser instead of throwing", () => {
    expect(cssToken("--success", "CanvasText")).toBe("CanvasText");
  });
});

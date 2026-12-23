import { describe, expect, it } from "vitest";
import { formatPinLabel, PIN_NAME_MAX_CHARS, selectedPinPanDelta } from "../src/components/SlotMap";
import { pricePinIcon, SELECTED_PIN_HEIGHT, type PinPalette } from "../src/lib/google-maps";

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

/* -------------------------------------------------------------- formatPinLabel */

describe("formatPinLabel", () => {
  const cases: {
    name: string;
    priceText: string;
    slotName: string;
    rate: "hourly" | "daily" | "monthly";
    isWindowTotal: boolean;
    expected: { price: string; sub: string };
  }[] = [
    {
      name: "hourly listed rate → /hr · name",
      priceText: "₹50",
      slotName: "Anna Nagar Bay",
      rate: "hourly",
      isWindowTotal: false,
      expected: { price: "₹50", sub: "/hr · Anna Nagar Bay" },
    },
    {
      name: "daily listed rate → /day · name",
      priceText: "₹300",
      slotName: "Anna Nagar Bay",
      rate: "daily",
      isWindowTotal: false,
      expected: { price: "₹300", sub: "/day · Anna Nagar Bay" },
    },
    {
      name: "monthly listed rate → /mo · name",
      priceText: "₹3000",
      slotName: "Anna Nagar Bay",
      rate: "monthly",
      isWindowTotal: false,
      expected: { price: "₹3000", sub: "/mo · Anna Nagar Bay" },
    },
    {
      name: "window total → total · name (never a misleading /hr)",
      priceText: "₹100",
      slotName: "Anna Nagar Bay",
      rate: "hourly",
      isWindowTotal: true,
      expected: { price: "₹100", sub: "total · Anna Nagar Bay" },
    },
    {
      name: "window total on a daily rate still reads total",
      priceText: "₹900",
      slotName: "Anna Nagar Bay",
      rate: "daily",
      isWindowTotal: true,
      expected: { price: "₹900", sub: "total · Anna Nagar Bay" },
    },
    {
      name: "trims surrounding whitespace",
      priceText: "₹50",
      slotName: "  Anna Nagar Bay  ",
      rate: "hourly",
      isWindowTotal: false,
      expected: { price: "₹50", sub: "/hr · Anna Nagar Bay" },
    },
    {
      name: "empty name falls back to the bare unit",
      priceText: "₹50",
      slotName: "",
      rate: "hourly",
      isWindowTotal: false,
      expected: { price: "₹50", sub: "/hr" },
    },
    {
      name: "whitespace-only name falls back to the bare unit",
      priceText: "₹50",
      slotName: "   ",
      rate: "monthly",
      isWindowTotal: false,
      expected: { price: "₹50", sub: "/mo" },
    },
    {
      name: "empty name with a window total reads total",
      priceText: "₹100",
      slotName: "",
      rate: "hourly",
      isWindowTotal: true,
      expected: { price: "₹100", sub: "total" },
    },
  ];
  it.each(cases)("$name", ({ priceText, slotName, rate, isWindowTotal, expected }) => {
    expect(formatPinLabel({ priceText, name: slotName, rate, isWindowTotal })).toEqual(expected);
  });

  it("keeps a name of exactly PIN_NAME_MAX_CHARS intact", () => {
    expect(PIN_NAME_MAX_CHARS).toBe(20);
    const slotName = "A".repeat(PIN_NAME_MAX_CHARS);
    expect(
      formatPinLabel({ priceText: "₹50", name: slotName, rate: "hourly", isWindowTotal: false })
        .sub,
    ).toBe(`/hr · ${slotName}`);
  });

  it("truncates longer names to 19 code points plus an ellipsis", () => {
    const slotName = "B".repeat(PIN_NAME_MAX_CHARS + 1);
    const sub = formatPinLabel({
      priceText: "₹50",
      name: slotName,
      rate: "hourly",
      isWindowTotal: false,
    }).sub;
    expect(sub).toBe(`/hr · ${"B".repeat(PIN_NAME_MAX_CHARS - 1)}…`);
    expect(sub.endsWith("…")).toBe(true);
  });

  it("truncates on code points so emoji names are never split into lone surrogates", () => {
    const slotName = "🚗".repeat(25);
    const sub = formatPinLabel({
      priceText: "₹50",
      name: slotName,
      rate: "hourly",
      isWindowTotal: false,
    }).sub;
    const short = sub.split(" · ")[1];
    expect(Array.from(short)).toHaveLength(PIN_NAME_MAX_CHARS);
    expect(short.endsWith("…")).toBe(true);
    // Every UTF-16 code unit pair is intact (no lone high/low surrogate).
    for (let i = 0; i < short.length; i += 1) {
      const code = short.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = short.charCodeAt(i + 1);
        expect(next).toBeGreaterThanOrEqual(0xdc00);
        expect(next).toBeLessThanOrEqual(0xdfff);
        i += 1;
      } else {
        expect(code < 0xdc00 || code > 0xdfff).toBe(true);
      }
    }
  });

  it("passes the price text through unchanged and does not mutate its input", () => {
    const input = Object.freeze({
      priceText: "₹1,250",
      name: "  Long Name That Needs Truncation  ",
      rate: "daily" as const,
      isWindowTotal: false,
    });
    const label = formatPinLabel(input);
    expect(label.price).toBe("₹1,250");
    expect(input.name).toBe("  Long Name That Needs Truncation  ");
  });
});

/* ------------------------------------------------------- selected pin SVG */

describe("selected price pin label + glow", () => {
  const shortLabel = pricePinIcon("available", "₹50", palette, {
    selected: true,
    subLabel: "/hr · Anna",
  });
  const longLabel = pricePinIcon("available", "₹50", palette, {
    selected: true,
    subLabel: "/hr · Anna Nagar Bay",
  });

  it("draws a taller two-line bubble with its own height constant", () => {
    expect(SELECTED_PIN_HEIGHT).toBe(58);
    expect(shortLabel.height).toBe(SELECTED_PIN_HEIGHT);
    const svg = decode(shortLabel.url);
    expect((svg.match(/<text /g) ?? []).length).toBe(2);
    expect(svg).toContain(">₹50</text>");
    expect(svg).toContain(">/hr · Anna</text>");
    expect(svg).toContain(`height='${SELECTED_PIN_HEIGHT}'`);
    expect(svg).toContain("viewBox='0 0 ");
  });

  it("is bigger than an unselected pin and than the legacy single-line selected pin", () => {
    const plain = pricePinIcon("available", "₹50", palette);
    const legacySelected = pricePinIcon("available", "₹50", palette, { selected: true });
    const plainSvg = decode(plain.url);
    const legacySvg = decode(legacySelected.url);

    expect(shortLabel.height).toBeGreaterThan(plain.height);
    expect(shortLabel.height).toBeGreaterThan(legacySelected.height);
    expect(shortLabel.width).toBeGreaterThan(plain.width);
    expect((plainSvg.match(/<text /g) ?? []).length).toBe(1);
    expect((legacySvg.match(/<text /g) ?? []).length).toBe(1);
    // /park + existing tests rely on the legacy selected ring staying unchanged.
    expect(legacySvg).toContain(`stroke='${palette.selected}' stroke-width='3'`);
    expect(plainSvg).toContain(`stroke='${palette.ink}' stroke-width='2'`);
  });

  it("keeps the selected ring and paints an indigo glow from palette.selected only", () => {
    const svg = decode(shortLabel.url);
    expect(svg).toContain(`stroke='${palette.selected}' stroke-width='3'`);
    expect(svg).toContain("filter='url(#pinGlow)'");
    expect(svg).toContain(`flood-color='${palette.selected}'`);
    expect(svg).toContain(`stroke='${palette.selected}' stroke-width='4' stroke-opacity='0.24'`);
    expect(svg).toContain(`fill='${palette.available}'`);
    expect(svg).toContain(`fill='${palette.text}'`);
  });

  it("widens the bubble for longer labels instead of overflowing", () => {
    expect(longLabel.width).toBeGreaterThan(shortLabel.width);
    const svg = decode(longLabel.url);
    expect(svg).toContain(">/hr · Anna Nagar Bay</text>");
    expect(longLabel.width).toBeGreaterThanOrEqual(112);
    expect(longLabel.width).toBeLessThanOrEqual(212);
  });

  it("caps and ellipsizes an over-long subLabel passed straight to the SVG", () => {
    const pin = pricePinIcon("available", "₹50", palette, {
      selected: true,
      subLabel: `/hr · ${"X".repeat(40)}`,
    });
    const svg = decode(pin.url);
    expect(svg).toContain("…</text>");
    expect(svg).not.toContain("X".repeat(20));
    expect(pin.width).toBeLessThanOrEqual(212);
  });

  it("keeps the EV badge and status glyph in the selected two-line bubble", () => {
    const ev = pricePinIcon("available", "₹50", palette, {
      selected: true,
      ev: true,
      subLabel: "/hr · Anna",
    });
    const svg = decode(ev.url);
    expect(svg).toContain(`fill='${palette.ev}'`);
    expect(svg).toContain(`fill='${palette.ink}'`);
    expect(svg).toContain(">/hr · Anna</text>");
    expect(ev.width).toBeGreaterThanOrEqual(shortLabel.width);
  });

  it("strips markup characters from both the price and the sub-label", () => {
    const svg = decode(
      pricePinIcon("available", "<b>&50", palette, {
        selected: true,
        subLabel: "/hr · <A&B>",
      }).url,
    );
    expect(svg).not.toContain("<b>");
    expect(svg).not.toContain("&50");
    expect(svg).not.toContain("<A");
    expect(svg).not.toContain("&B>");
    expect(svg).toContain(">b50</text>");
    expect(svg).toContain(">/hr · AB</text>");
  });

  it("emits no hard-coded hex colours (palette tokens only)", () => {
    const svgs = [
      shortLabel.url,
      longLabel.url,
      pricePinIcon("taken", "₹50", palette, { selected: true, subLabel: "/hr · Anna" }).url,
      pricePinIcon("outside", "₹50", palette, { selected: true, subLabel: "/hr · Anna" }).url,
      pricePinIcon("available", "₹50", palette, {
        selected: true,
        ev: true,
        subLabel: "/hr · Anna",
      }).url,
      pricePinIcon("available", "₹50", palette).url,
      pricePinIcon("available", "₹50", palette, { selected: true }).url,
    ]
      .map(decode)
      .join(" ");
    // `url(#pinGlow)` is a filter reference, not a colour; no hex colour literal may appear.
    expect(svgs).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

/* ------------------------------------------------------ selectedPinPanDelta */

describe("selectedPinPanDelta", () => {
  // 390x844 phone with the A2 chips card and an open sheet:
  // map 764 tall, card bottom ≈ 366+16 → headerBottom 366, sheet (≈270) top 494.
  // Comfort band for the anchor: [366+8+58, 494-8] = [432, 486], midpoint 459.
  const base = {
    mapHeight: 764,
    sheetTop: 494,
    headerBottom: 366,
    pinHeight: SELECTED_PIN_HEIGHT,
  };

  it("does nothing when the pin already sits in the band between card and sheet", () => {
    expect(selectedPinPanDelta({ ...base, pinY: 432 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 450 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 459 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 486 })).toBe(0);
  });

  it("pans up when the pin is behind the bottom sheet (brings it to the band midpoint)", () => {
    const behind = selectedPinPanDelta({ ...base, pinY: 600 });
    expect(behind).toBe(600 - 459);
    expect(behind).toBeGreaterThan(0);
    expect(600 - behind).toBe(459);
    expect(selectedPinPanDelta({ ...base, pinY: 487 })).toBe(487 - 459);
  });

  it("pans down when the bubble would sit under the header card", () => {
    const nearCard = selectedPinPanDelta({ ...base, pinY: 390 });
    expect(nearCard).toBe(390 - 459);
    expect(nearCard).toBeLessThan(0);
    expect(390 - nearCard).toBe(459);
    expect(selectedPinPanDelta({ ...base, pinY: 431 })).toBe(431 - 459);
  });

  it("respects a custom margin", () => {
    // margin 0 → band [424, 494], midpoint 459.
    expect(selectedPinPanDelta({ ...base, pinY: 459, margin: 0 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 424, margin: 0 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 494, margin: 0 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 500, margin: 0 })).toBe(500 - 459);
    expect(selectedPinPanDelta({ ...base, pinY: 400, margin: 0 })).toBe(400 - 459);
  });

  it("uses the full remaining map when there is no sheet (sheetTop = mapHeight)", () => {
    const noSheet = { ...base, sheetTop: 764 };
    // band [432, 756], midpoint 594
    expect(selectedPinPanDelta({ ...noSheet, pinY: 432 })).toBe(0);
    expect(selectedPinPanDelta({ ...noSheet, pinY: 700 })).toBe(0);
    expect(selectedPinPanDelta({ ...noSheet, pinY: 800 })).toBe(800 - 594);
    expect(selectedPinPanDelta({ ...noSheet, pinY: 300 })).toBe(300 - 594);
  });

  it("best-effort when the band is too small for the full bubble: keeps the anchor above the sheet", () => {
    // card 366, sheet top 420 → comfort band would be [432, 412] (infeasible).
    const tight = { ...base, sheetTop: 420 };
    expect(selectedPinPanDelta({ ...tight, pinY: 400 })).toBe(0); // already above the sheet
    expect(selectedPinPanDelta({ ...tight, pinY: 412 })).toBe(0);
    const behind = selectedPinPanDelta({ ...tight, pinY: 500 });
    expect(behind).toBe(500 - 412); // target = sheetTop - margin
    expect(behind).toBeGreaterThan(0);
  });

  it("does nothing when the sheet starts above the card (nothing sensible to aim for)", () => {
    const impossible = { ...base, headerBottom: 400, sheetTop: 380 };
    expect(selectedPinPanDelta({ ...impossible, pinY: 500 })).toBe(0);
    expect(selectedPinPanDelta({ ...impossible, pinY: 300 })).toBe(0);
  });

  it("returns 0 for non-finite or non-positive geometry", () => {
    expect(selectedPinPanDelta({ ...base, pinY: Number.NaN })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 600, mapHeight: 0 })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 600, mapHeight: Number.NaN })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 600, sheetTop: Number.NaN })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 600, headerBottom: Number.NaN })).toBe(0);
    expect(selectedPinPanDelta({ ...base, pinY: 600, mapHeight: Number.POSITIVE_INFINITY })).toBe(
      0,
    );
  });
});

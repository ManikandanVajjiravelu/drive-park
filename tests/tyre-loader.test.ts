import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import TyreLoader, {
  TYRE_LOADER_STATUS,
  TYRE_LOADER_VARIANTS,
  tyreLoaderMotion,
} from "@/components/TyreLoader";

const source = readFileSync(join(process.cwd(), "src/components/TyreLoader.tsx"), "utf8");
const styles = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");

const ALLOWED_VARS = [
  "--primary",
  "--primary-foreground",
  "--foreground",
  "--card",
  "--border",
  "--muted",
];

function sourceNumber(name: string): number {
  const match = source.match(new RegExp(`${name}\\s*=\\s*([0-9.]+)`));
  if (!match) throw new Error(`missing numeric constant ${name}`);
  return Number(match[1]);
}

describe("TyreLoader public API and motion contract", () => {
  it("keeps the named/default component API and the exact motion shape", () => {
    expect(typeof TyreLoader).toBe("function");
    expect(TYRE_LOADER_VARIANTS).toEqual(["inline", "card", "fullscreen"]);
    expect(TYRE_LOADER_STATUS.length).toBeGreaterThan(0);
    expect(tyreLoaderMotion(false)).toEqual({
      animate: true,
      bounce: true,
      dust: "drift",
      reducedMotion: false,
    });
    expect(tyreLoaderMotion(true)).toEqual({
      animate: false,
      bounce: false,
      dust: "static",
      reducedMotion: true,
    });
  });

  it("keeps the approved fixed-square sizes for all three variants", () => {
    expect(source).toContain('inline: "size-6"');
    expect(source).toContain('card: "size-16"');
    expect(source).toContain('fullscreen: "size-32 sm:size-40"');
    expect(source).toContain("data-variant={variant}");
  });
});

describe("TyreLoader accessibility contract", () => {
  it("has no visible loading text and exactly one sr-only live status", () => {
    expect(source).toMatch(
      /<span className="sr-only" role="status" aria-live="polite">\s*\{status\}\s*<\/span>/,
    );
    expect(source.match(/role="status"/g)).toHaveLength(1);
    expect(source).toContain('data-part="stage"');
    expect(source).toContain('aria-hidden="true"');
    expect(source).not.toMatch(/Please wait|Loading\.\.\.|Loading…|loading-text/);
  });
});

describe("Turbo Roll geometry", () => {
  it("uses the Option 2 shifted wheel, tread, rubber and axle geometry", () => {
    for (const expected of [
      "const WHEEL_CX = 72;",
      "const WHEEL_CY = 52;",
      "const TREAD_RADIUS = 40;",
      "const TREAD_STROKE_WIDTH = 6.5;",
      "const TREAD_DASH_12 = 14;",
      "const TREAD_GAP_12 = 16;",
      "const TREAD_DASH_8 = 18;",
      "const TREAD_GAP_8 = 27;",
      "const RUBBER_OUTER_RADIUS = 36;",
      "const RUBBER_INNER_RADIUS = 28;",
      "const ALLOY_RADIUS = 28;",
      "const CUTOUT_RADIUS = 6.5;",
      "const CUTOUT_ORBIT = 14;",
      "const CUTOUT_ANGLES = [-90, 30, 150] as const;",
      "const AXLE_RADIUS = 4.5;",
      "const SHADOW_CX = 72;",
      "const SHADOW_CY = 100;",
      "const SHADOW_RX = 24;",
      "const SHADOW_RY = 4;",
    ]) {
      expect(source).toContain(expected);
    }
    expect(source).toContain('viewBox="0 0 120 120"');
    expect(source).toContain('data-part="rubber-mass"');
    expect(source).toContain('data-part="tread-blocks"');
    expect(source).toContain("pathLength={360}");
    expect(source).toContain('data-part="axle-cap"');
  });

  it("renders a solid even-odd alloy disc with three true cutouts and no spokes/caliper", () => {
    expect(source).toContain("function alloyDiscPath()");
    expect(source).toContain("function rubberRingPath()");
    expect(source).toContain('data-part="alloy-disc"');
    expect(source).toContain('fillRule="evenodd"');
    expect(source).toContain('fill="var(--primary)"');
    expect(source).not.toMatch(/spoke|caliper/i);
    expect(source).not.toMatch(/linearGradient|radialGradient|<filter|feGaussianBlur|blur\(/);
  });

  it("keeps the rubber annulus empty behind the cutouts and uses the approved six tokens only", () => {
    expect(source).toContain('fillOpacity="0.16"');
    expect(source).toContain('strokeOpacity="0.32"');
    expect(source).toContain('strokeOpacity="0.18"');
    const used = [...source.matchAll(/var\((--[a-z-]+)\)/g)].map((match) => match[1]);
    expect([...new Set(used)].sort()).toEqual([
      "--foreground",
      "--primary",
      "--primary-foreground",
    ]);
    expect(used.every((token) => ALLOWED_VARS.includes(token))).toBe(true);
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/\brgba?\(|\bhsla?\(/);
    expect(source).not.toContain("--tyre-");
  });

  it("has no SVG defs, generated IDs or filters", () => {
    expect(source).not.toMatch(/<defs|useId\(|url\(#|mask=|<mask/);
    expect(source).not.toContain("tyre-premium");
  });
});

describe("tread separation gap math", () => {
  const C = 2 * Math.PI * sourceNumber("TREAD_RADIUS");
  const capDash = (360 * sourceNumber("TREAD_STROKE_WIDTH")) / C;

  function gap(blocks: number, dash: number, renderPx: number) {
    const period = 360 / blocks;
    const painted = dash + capDash;
    const gapDash = period - painted;
    const gapActual = (gapDash / 360) * C;
    return { period, painted, gapDash, gapActual, gapPx: gapActual * (renderPx / 120) };
  }

  it("passes the required >=2.5px gap at 128px for 12 blocks", () => {
    const metrics = gap(12, sourceNumber("TREAD_DASH_12"), 128);
    expect(metrics.period).toBe(30);
    expect(metrics.painted).toBeCloseTo(23.3106, 3);
    expect(metrics.gapDash).toBeCloseTo(6.6894, 3);
    expect(metrics.gapPx).toBeCloseTo(4.9814, 3);
    expect(metrics.gapPx).toBeGreaterThanOrEqual(2.5);
    expect(source).toContain("data-blocks={treadBlocks}");
  });

  it("passes the required >=2.0px gap at 24px for 8 blocks", () => {
    const metrics = gap(8, sourceNumber("TREAD_DASH_8"), 24);
    expect(metrics.period).toBe(45);
    expect(metrics.painted).toBeCloseTo(27.3106, 3);
    expect(metrics.gapDash).toBeCloseTo(17.6894, 3);
    expect(metrics.gapPx).toBeCloseTo(2.4699, 3);
    expect(metrics.gapPx).toBeGreaterThanOrEqual(2.0);
  });

  it("keeps the double constant and nominal dasharray for both block counts", () => {
    expect(source).toContain("const TREAD_DASH_12 = 14;");
    expect(source).toContain("const TREAD_GAP_12 = 16;");
    expect(source).toContain("const TREAD_DASH_8 = 18;");
    expect(source).toContain("const TREAD_GAP_8 = 27;");
    expect(source).toContain("const TREAD_BLOCKS_FULL = 12;");
    expect(source).toContain("const TREAD_BLOCKS_INLINE = 8;");
  });
});

describe("speed lines, dust and shadow geometry", () => {
  it("places all three speed lines left of the wheel with the required 2-unit clearance", () => {
    expect(source).toContain("const SPEED_RIGHT_X = 26;");
    expect(source).toMatch(/y:\s*38,\s*length:\s*22/);
    expect(source).toMatch(/y:\s*52,\s*length:\s*16/);
    expect(source).toMatch(/y:\s*66,\s*length:\s*10/);
    const outer = sourceNumber("TREAD_RADIUS") + sourceNumber("TREAD_STROKE_WIDTH") / 2;
    const cx = sourceNumber("WHEEL_CX");
    const cy = sourceNumber("WHEEL_CY");
    for (const [y, length] of [
      [38, 22],
      [52, 16],
      [66, 10],
    ] as const) {
      const wheelLeft = cx - Math.sqrt(outer * outer - (y - cy) * (y - cy));
      expect(26).toBeLessThanOrEqual(wheelLeft - 2);
      expect(26 - length).toBeGreaterThanOrEqual(4);
      expect(26 - length - 2).toBeGreaterThanOrEqual(2);
    }
    expect(source).toContain("{!inline &&");
    expect(source).toContain("data-part={`speed-line-${index + 1}`}");
    expect(source).toContain("function speedLinePath");
    expect(source).toMatch(/Q [\s\S]*?A [\s\S]*?Q [\s\S]*?Z/);
  });

  it("draws 3 dust cloud clusters / 5 puffs as compound paths with one fill", () => {
    expect(source).toContain("const DUST_CLOUDS = [");
    expect(source).toContain('key: "front"');
    expect(source).toContain('key: "left"');
    expect(source).toContain('key: "upper"');
    expect(source.match(/r: [0-9.]+/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(source).toContain("function dustCloudPath");
    expect(source).toContain("data-part={`dust-${cloud.key}`}");
    expect(source).toContain("data-cloud-puffs={cloud.puffs.length}");
    expect(source).toContain('fillOpacity="0.4"');
    expect(source).toContain('fillRule="nonzero"');
    expect(source).not.toContain("shadowBlur");
  });

  it("places the flattened shadow at cx=72 with the approved ellipse", () => {
    expect(source).toContain('data-part="ground-shadow"');
    expect(source).toContain("rx={SHADOW_RX}");
    expect(source).toContain("ry={SHADOW_RY}");
    expect(source).toContain("translate(${SHADOW_CX} ${SHADOW_CY})");
  });
});

describe("Turbo Roll motion, reduced-motion and keyframes", () => {
  it("wires every animated group to five motion-safe/motion-reduce classes", () => {
    for (const expected of [
      "motion-safe:animate-[tyre-turbo-spin_1.8s_linear_infinite] motion-reduce:animate-none",
      "motion-safe:animate-[tyre-turbo-bounce_0.8s_ease-in-out_infinite] motion-reduce:animate-none",
      "motion-safe:animate-[tyre-turbo-speed_0.65s_ease-out_infinite] motion-reduce:animate-none",
      "motion-safe:animate-[tyre-turbo-dust_1.2s_ease-out_infinite] motion-reduce:animate-none",
      "motion-safe:animate-[tyre-turbo-shadow_0.8s_ease-in-out_infinite] motion-reduce:animate-none",
    ]) {
      expect(source).toContain(expected);
    }
    expect(source.match(/motion-safe:animate-\[tyre-turbo-/g)?.length ?? 0).toBeGreaterThanOrEqual(
      5,
    );
    expect(source.match(/motion-reduce:animate-none/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(source).toContain("const STATIC_WHEEL_ANGLE = -15;");
    expect(source).toContain("rotate(${STATIC_WHEEL_ANGLE})");
  });

  it("removes the four v1 tyre-premium keyframes and appends the five tyre-turbo keyframes", () => {
    expect(styles).not.toContain("@keyframes tyre-premium-");
    for (const name of [
      "tyre-turbo-spin",
      "tyre-turbo-bounce",
      "tyre-turbo-speed",
      "tyre-turbo-dust",
      "tyre-turbo-shadow",
    ]) {
      expect(styles).toContain(`@keyframes ${name}`);
    }
    expect(styles).not.toContain("@keyframes tyre-turbo-forward");
  });

  it("keeps loop seams invisible or symmetric and omits forward sawtooth travel", () => {
    expect(styles).toMatch(
      /@keyframes tyre-turbo-speed\s*\{[\s\S]*?0%\s*\{\s*opacity:\s*0;[\s\S]*?100%\s*\{\s*opacity:\s*0;/,
    );
    expect(styles).toMatch(
      /@keyframes tyre-turbo-dust\s*\{[\s\S]*?0%\s*\{\s*opacity:\s*0;[\s\S]*?100%\s*\{\s*opacity:\s*0;/,
    );
    expect(styles).toMatch(
      /@keyframes tyre-turbo-bounce\s*\{[\s\S]*?0%,\s*100%\s*\{\s*transform:\s*translateY\(2\.3px\);/,
    );
    expect(styles).toMatch(
      /@keyframes tyre-turbo-shadow\s*\{[\s\S]*?0%,\s*100%\s*\{\s*opacity:\s*0\.36;[\s\S]*?50%\s*\{\s*opacity:\s*0\.30;/,
    );
    expect(source).toContain('data-part="ground-shadow"');
  });
});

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
  "--card",
  "--border",
  "--foreground",
  "--muted",
  "--primary-foreground",
];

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

  it("keeps the inline, card and fullscreen variant hooks", () => {
    for (const variant of TYRE_LOADER_VARIANTS) {
      expect(source).toContain("tyre-loader--");
      expect(source).toContain("${variant}");
      expect(styles).toContain(`.tyre-loader--${variant}`);
    }
  });
});

describe("TyreLoader accessibility contract", () => {
  it("has no visible loading text and exactly one sr-only live status", () => {
    expect(source).toMatch(
      /<span className="sr-only" role="status" aria-live="polite">\s*\{status\}\s*<\/span>/,
    );
    expect(source.match(/role="status"/g)).toHaveLength(1);
    expect(source).toContain('className="tyre-loader-stage" aria-hidden="true"');
    expect(source).not.toMatch(/Please wait|Loading\.\.\.|Loading…|loading-text/);
  });

  it("keeps the stage aria-hidden and contains no legacy dust spans", () => {
    expect(source).toContain('aria-hidden="true"');
    expect(source).not.toContain("tyre-dust--");
    expect(source).not.toContain("<filter");
    expect(source).not.toContain("tyre-dust__");
  });
});

describe("TyreLoader premium SVG artwork", () => {
  it("renders crisp tread pills, five alloy spokes, caliper, hub and specular highlight", () => {
    expect(source).toContain('strokeDasharray="10 10"');
    expect(source).toContain("pathLength={360}");
    expect(source).toContain('strokeLinecap="round"');
    expect(source).toContain("const SPOKE_ANGLES = [0, 72, 144, 216, 288] as const;");
    expect(source).toContain('data-part="caliper"');
    expect(source).toContain('data-part="hub"');
    expect(source).toContain('data-part="hub-specular"');
    expect(source).not.toContain("blur(");
  });

  it("renders the horizontal road track, moving lane dashes and ground shadow", () => {
    expect(source).toContain('data-part="road-track"');
    expect(source).toContain('data-part="lane-dashes"');
    expect(source).toContain('data-part="ground-shadow"');
    expect(source).toMatch(/<line[\s\S]*?strokeDasharray=\{`\$\{LANE_DASH\} \$\{LANE_GAP\}`\}/);
  });

  it("uses only the six approved CSS variables and no raw hex", () => {
    const used = [...source.matchAll(/var\((--[a-z-]+)\)/g)].map((match) => match[1]);
    expect([...new Set(used)].sort()).toEqual([...ALLOWED_VARS].sort());
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toContain("--tyre-");
    expect(source).not.toMatch(/\brgba?\(|\bhsla?\(/);
  });

  it("has no SVG <defs> or generated IDs (no gradient collision between instances)", () => {
    expect(source).not.toContain("<defs");
    expect(source).not.toContain("useId(");
    expect(source).not.toContain("url(#");
  });
});

describe("TyreLoader reduced motion and lane loop", () => {
  it("uses CSS-first motion-safe/motion-reduce guards and post-hydration static angle", () => {
    expect(source).toContain("motion-safe:animate-[tyre-premium-spin_2.4s_linear_infinite]");
    expect(source).toContain("motion-safe:animate-[tyre-premium-bob_1.4s_ease-in-out_infinite]");
    expect(source).toContain("motion-safe:animate-[tyre-premium-lane_0.9s_linear_infinite]");
    expect(source).toContain("motion-safe:animate-[tyre-premium-shadow_1.6s_ease-in-out_infinite]");
    expect(source.match(/motion-reduce:animate-none/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(source).toContain("const STATIC_WHEEL_ANGLE = -14;");
    expect(source).toContain(
      "transform={motion.animate ? undefined : `rotate(${STATIC_WHEEL_ANGLE})`}",
    );
    expect(source).toContain("className={motion.animate ? SHADOW_CLASS : undefined}");
  });

  it("appends the four premium keyframes to styles.css", () => {
    for (const name of [
      "tyre-premium-spin",
      "tyre-premium-bob",
      "tyre-premium-lane",
      "tyre-premium-shadow",
    ]) {
      expect(styles).toContain(`@keyframes ${name}`);
    }
  });

  it("loops lane dashes seamlessly: dash period equals the translate distance", () => {
    expect(source).toContain("const LANE_DASH = 12;");
    expect(source).toContain("const LANE_GAP = 12;");
    expect(source).toContain("const LANE_PERIOD = LANE_DASH + LANE_GAP;");
    expect(source).toContain("data-lane-period={LANE_PERIOD}");
    expect(styles).toMatch(
      /@keyframes tyre-premium-lane\s*\{[\s\S]*?transform:\s*translateX\(0px\);[\s\S]*?transform:\s*translateX\(-24px\);/,
    );
  });
});

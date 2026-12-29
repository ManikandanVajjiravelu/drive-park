import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TYRE_LOADER_STATUS,
  TYRE_LOADER_VARIANTS,
  tyreLoaderMotion,
} from "@/components/TyreLoader";

const source = readFileSync(join(process.cwd(), "src/components/TyreLoader.tsx"), "utf8");
const styles = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");

describe("TyreLoader motion contract", () => {
  it("animates the bounce, roll and drifting dust when reduced motion is not requested", () => {
    expect(tyreLoaderMotion(false)).toEqual({
      animate: true,
      bounce: true,
      dust: "drift",
      reducedMotion: false,
    });
  });

  it("reduces to a static tyre and static dust while still announcing sr-only status", () => {
    expect(tyreLoaderMotion(true)).toEqual({
      animate: false,
      bounce: false,
      dust: "static",
      reducedMotion: true,
    });
  });

  it("exposes exactly the inline, card and fullscreen variants", () => {
    expect(TYRE_LOADER_VARIANTS).toEqual(["inline", "card", "fullscreen"]);
    expect(TYRE_LOADER_STATUS.length).toBeGreaterThan(0);
    for (const variant of TYRE_LOADER_VARIANTS) {
      expect(source).toContain("tyre-loader--");
      expect(styles).toContain(`.tyre-loader--${variant}`);
    }
  });
});

describe("TyreLoader accessibility and visual contract", () => {
  it("has no visible loading text: only the sr-only status element renders text", () => {
    // The status is the sole text child and is explicitly screen-reader-only.
    expect(source).toMatch(
      /<span className="sr-only" role="status" aria-live="polite">\s*\{status\}\s*<\/span>/,
    );
    expect(source).toContain('role="status"');
    expect(source).toContain('className="sr-only"');
    expect(source).toContain('className="tyre-loader-stage" aria-hidden="true"');
    // No hard-coded visible loading copy such as "Loading..." / "Please wait".
    expect(source).not.toMatch(/Please wait|Loading\.\.\.|Loading…|loading-text/);
  });

  it("styles a rounded tyre with purple rim and lavender dust using tokens only", () => {
    expect(styles).toMatch(/\.tyre-loader-tyre\s*\{[\s\S]*?border-radius:\s*48%/);
    expect(styles).toContain("var(--tyre-rim)");
    expect(styles).toContain("var(--tyre-rim-light)");
    expect(styles).toContain("var(--tyre-dust)");
    expect(styles).toContain("var(--tyre-dust-soft)");
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("guards all loader animation behind reduced-motion preferences and static state", () => {
    expect(styles).toMatch(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?\.tyre-loader--animated \.tyre-loader-tyre/,
    );
    expect(styles).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.tyre-loader-tyre,\s*\.tyre-loader-rim,\s*\.tyre-dust\s*\{\s*animation:\s*none !important/,
    );
    expect(styles).toContain(".tyre-loader--static .tyre-loader-tyre");
    expect(source).toContain("tyre-loader--static");
    expect(source).toContain("tyre-loader--animated");
  });
});

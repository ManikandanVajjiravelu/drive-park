import { describe, expect, it } from "vitest";
import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_URL,
  OG_IMAGE_WIDTH,
  SITE_ORIGIN,
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  buildRootHead,
  canonicalUrl,
} from "../src/lib/seo-meta";

describe("canonicalUrl", () => {
  it("builds an absolute apex URL and keeps the root slash", () => {
    expect(canonicalUrl("/")).toBe("https://usop.in/");
    expect(canonicalUrl("/map")).toBe("https://usop.in/map");
    expect(canonicalUrl("/slot/abc")).toBe("https://usop.in/slot/abc");
  });

  it("drops query and hash and trailing slashes", () => {
    expect(canonicalUrl("/map?x=1#y")).toBe("https://usop.in/map");
    expect(canonicalUrl("/map/")).toBe("https://usop.in/map");
  });

  it("never produces a foreign origin", () => {
    expect(canonicalUrl("//evil.example")).toBe("https://usop.in/");
    expect(canonicalUrl("https://evil.example/x")).toBe("https://usop.in/x");
    expect(canonicalUrl("javascript:alert(1)")).toBe("https://usop.in/");
    expect(canonicalUrl("javascript:alert(1)")).not.toContain("javascript:");
  });

  it("collapses non-http(s) schemes to the apex root", () => {
    for (const value of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "/javascript:alert(1)",
      "/data:text/html,x",
      "/javascript%3Aalert(1)",
    ]) {
      const result = canonicalUrl(value);
      expect(result).toBe("https://usop.in/");
      expect(result).not.toMatch(/javascript:|data:|vbscript:/i);
    }
  });

  it("normalises http(s) input from any host or scheme to the apex", () => {
    expect(canonicalUrl("https://evil.example/x")).toBe("https://usop.in/x");
    expect(canonicalUrl("http://usop.in/map")).toBe("https://usop.in/map");
    expect(canonicalUrl("https://usop.in/map?x=1#y")).toBe("https://usop.in/map");
  });

  it("is safe for empty or non-string input", () => {
    expect(canonicalUrl("")).toBe("https://usop.in/");
    expect(canonicalUrl(undefined as unknown as string)).toBe("https://usop.in/");
  });
});

describe("buildRootHead", () => {
  const head = buildRootHead("/map");

  const metaOf = (property: string) =>
    head.meta.find((entry) => "property" in entry && entry.property === property);
  const themeColors = head.meta.filter(
    (entry) => "name" in entry && entry.name === "theme-color",
  );

  it("has a canonical link and matching og:url", () => {
    const canonical = head.links.find((link) => link.rel === "canonical");
    expect(canonical?.href).toBe("https://usop.in/map");
    expect(metaOf("og:url")?.content).toBe("https://usop.in/map");
    expect(metaOf("og:url")?.content).toBe(canonical?.href);
  });

  it("declares the og:image at the absolute apex URL with its dimensions", () => {
    expect(metaOf("og:image")?.content).toBe("https://usop.in/og-image.png");
    expect(metaOf("og:image")?.content).toBe(OG_IMAGE_URL);
    expect(metaOf("og:image:width")?.content).toBe("1200");
    expect(metaOf("og:image:height")?.content).toBe("630");
    expect(String(OG_IMAGE_WIDTH)).toBe("1200");
    expect(String(OG_IMAGE_HEIGHT)).toBe("630");
  });

  it("uses the new theme colours and not the old hexes", () => {
    expect(THEME_COLOR_LIGHT).toBe("#F8F5EE");
    expect(THEME_COLOR_DARK).toBe("#100F22");
    expect(themeColors).toHaveLength(2);
    expect(themeColors.map((entry) => entry.content)).toEqual([
      THEME_COLOR_LIGHT,
      THEME_COLOR_DARK,
    ]);
    const serialised = JSON.stringify(head);
    expect(serialised).not.toContain("#443A78");
    expect(serialised).not.toContain("#1B1730");
    expect(serialised).not.toContain("www.usop.in");
  });

  it("keeps the existing title, description and twitter card", () => {
    expect(head.meta.some((entry) => "title" in entry)).toBe(true);
    expect(head.meta.some((entry) => "name" in entry && entry.name === "description")).toBe(true);
    expect(
      head.meta.find((entry) => "name" in entry && entry.name === "twitter:card")?.content,
    ).toBe("summary_large_image");
  });

  it("uses the apex origin and is deterministic", () => {
    expect(SITE_ORIGIN).toBe("https://usop.in");
    expect(buildRootHead("/park")).toEqual(buildRootHead("/park"));
  });
});

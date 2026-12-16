import { describe, expect, it } from "vitest";
import { authErrorUrl, canonicalAuthOrigin } from "../src/lib/safe-next";

describe("canonicalAuthOrigin", () => {
  it("maps the www host to the apex origin", () => {
    expect(canonicalAuthOrigin("https://www.usop.in")).toBe("https://usop.in");
    expect(canonicalAuthOrigin("http://www.usop.in")).toBe("https://usop.in");
  });

  it("leaves the apex and non-production origins untouched", () => {
    expect(canonicalAuthOrigin("https://usop.in")).toBe("https://usop.in");
    expect(canonicalAuthOrigin("http://localhost:8080")).toBe("http://localhost:8080");
    expect(canonicalAuthOrigin("https://preview.example.test")).toBe("https://preview.example.test");
  });

  it("does not rewrite unrelated hosts that merely contain the name", () => {
    expect(canonicalAuthOrigin("https://www.usop.in.evil.example")).toBe(
      "https://www.usop.in.evil.example",
    );
  });

  it("is idempotent", () => {
    expect(canonicalAuthOrigin(canonicalAuthOrigin("https://www.usop.in"))).toBe(
      "https://usop.in",
    );
  });
});

describe("authErrorUrl", () => {
  it("builds the error URL with the encoded next path", () => {
    expect(authErrorUrl("oauth", "/map")).toBe("/auth?error=oauth&next=%2Fmap");
    expect(authErrorUrl("callback", "/slot/abc?t=12:30")).toBe(
      "/auth?error=callback&next=%2Fslot%2Fabc%3Ft%3D12%3A30",
    );
  });

  it("omits next when there is none or it is unsafe", () => {
    expect(authErrorUrl("callback")).toBe("/auth?error=callback");
    expect(authErrorUrl("callback", null)).toBe("/auth?error=callback");
    expect(authErrorUrl("callback", "//evil.example")).toBe("/auth?error=callback");
    expect(authErrorUrl("callback", "https://evil.example")).toBe("/auth?error=callback");
  });

  it("encodes only the error code and never a token", () => {
    const url = authErrorUrl("callback", "/map");
    expect(url).not.toMatch(/access_token|refresh_token|code=/);
  });
});

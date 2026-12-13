import { describe, expect, it } from "vitest";
import { guardDecision, signInNext } from "../src/lib/guard-decision";

describe("guardDecision", () => {
  it("allows a visitor with a readable session", () => {
    expect(guardDecision({ hasSession: true })).toEqual({ action: "allow" });
    expect(guardDecision({ hasSession: true, readFailed: false })).toEqual({ action: "allow" });
  });

  it("redirects when there is no session at all", () => {
    expect(guardDecision({ hasSession: false })).toEqual({
      action: "redirect",
      reason: "no-session",
    });
    expect(guardDecision({ hasSession: false, readFailed: true })).toEqual({
      action: "redirect",
      reason: "no-session",
    });
  });

  it("treats an unreadable session as its own case, not as signed out", () => {
    expect(guardDecision({ hasSession: true, readFailed: true })).toEqual({
      action: "redirect",
      reason: "unreadable",
    });
  });

  it("never allows without a session, whatever the error flag says", () => {
    for (const readFailed of [undefined, false, true]) {
      expect(guardDecision({ hasSession: false, readFailed }).action).toBe("redirect");
    }
  });
});

describe("signInNext", () => {
  it("round-trips an ordinary path", () => {
    expect(signInNext("/map", "")).toBe("/map");
    expect(signInNext("/slot/abc-123", "")).toBe("/slot/abc-123");
  });

  it("keeps the query, including a colon that is a time and not a scheme", () => {
    expect(signInNext("/map", "?t=12:30")).toBe("/map?t=12:30");
    expect(signInNext("/map", "?t=12:30&d=2")).toBe("/map?t=12:30&d=2");
  });

  it("falls back to /home when the result is not a usable same-origin path", () => {
    expect(signInNext("", "")).toBe("/home");
    expect(signInNext("map", "")).toBe("/home");
    expect(signInNext("//evil.example", "")).toBe("/home");
  });
});

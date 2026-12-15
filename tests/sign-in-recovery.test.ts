import { describe, expect, it } from "vitest";
import {
  SIGN_IN_FAILURE_REASONS,
  SIGN_OUT_WINDOW_MS,
  decideSignOutAction,
  isRefreshableUnauthorized,
  parseSignInProblem,
  parseSignOutTimes,
  reasonFromDiagnosis,
} from "../src/lib/sign-in-recovery";

describe("decideSignOutAction", () => {
  const now = 1_000_000_000_000;

  const cases: Array<{
    name: string;
    previousTimes: number[];
    expectedAction: string;
    expectedTimes: number[];
  }> = [
    { name: "no history", previousTimes: [], expectedAction: "sign-out-redirect", expectedTimes: [now] },
    {
      name: "last sign-out 61s ago",
      previousTimes: [now - 61_000],
      expectedAction: "sign-out-redirect",
      expectedTimes: [now],
    },
    {
      name: "last sign-out 59s ago",
      previousTimes: [now - 59_000],
      expectedAction: "sign-out-panel",
      expectedTimes: [now - 59_000, now],
    },
    {
      name: "exactly at the window edge (not recent)",
      previousTimes: [now - SIGN_OUT_WINDOW_MS],
      expectedAction: "sign-out-redirect",
      expectedTimes: [now],
    },
    {
      name: "two within the window",
      previousTimes: [now - 50_000, now - 10_000],
      expectedAction: "suppress",
      expectedTimes: [now - 50_000, now - 10_000],
    },
    {
      name: "old entries outside the window are ignored",
      previousTimes: [now - 120_000, now - 5_000],
      expectedAction: "sign-out-panel",
      expectedTimes: [now - 5_000, now],
    },
    {
      name: "NaN and future entries are ignored",
      previousTimes: [Number.NaN, now + 5_000, now - 10_000],
      expectedAction: "sign-out-panel",
      expectedTimes: [now - 10_000, now],
    },
  ];

  for (const testCase of cases) {
    it(testCase.name, () => {
      const result = decideSignOutAction({ previousTimes: testCase.previousTimes, now });
      expect(result.action).toBe(testCase.expectedAction);
      if (testCase.expectedAction === "suppress") {
        expect(result.nextTimes).toEqual(testCase.expectedTimes);
      } else {
        expect(result.nextTimes).toEqual(testCase.expectedTimes);
      }
    });
  }

  it("honours a custom window", () => {
    const result = decideSignOutAction({
      previousTimes: [now - 5_000],
      now,
      windowMs: 1_000,
    });
    expect(result.action).toBe("sign-out-redirect");
  });
});

describe("reasonFromDiagnosis", () => {
  it("maps the three failure diagnoses and treats ok as no reason", () => {
    expect(reasonFromDiagnosis("ok")).toBeNull();
    expect(reasonFromDiagnosis("no-session")).toBe("no-session");
    expect(reasonFromDiagnosis("cookie-unreadable")).toBe("cookie-unreadable");
    expect(reasonFromDiagnosis("token-rejected")).toBe("token-rejected");
  });
});

describe("isRefreshableUnauthorized", () => {
  it("is true only for a 401 on a request that carried a user token", () => {
    expect(isRefreshableUnauthorized({ status: 401, carriedUserToken: true })).toBe(true);
    expect(isRefreshableUnauthorized({ status: 401, carriedUserToken: false })).toBe(false);
    expect(isRefreshableUnauthorized({ status: 403, carriedUserToken: true })).toBe(false);
    expect(isRefreshableUnauthorized({ status: 500, carriedUserToken: true })).toBe(false);
  });
});

describe("sign-in failure reason codes", () => {
  it("are exactly the five the panel understands", () => {
    expect([...SIGN_IN_FAILURE_REASONS]).toEqual([
      "no-session",
      "cookie-unreadable",
      "token-rejected",
      "refresh-failed",
      "callback-failed",
    ]);
  });
});

describe("parseSignOutTimes", () => {
  it("returns finite numbers only", () => {
    expect(parseSignOutTimes("[1,2,3]")).toEqual([1, 2, 3]);
    expect(parseSignOutTimes('[1,"x",null,2]')).toEqual([1, 2]);
    expect(parseSignOutTimes("not json")).toEqual([]);
    expect(parseSignOutTimes(null)).toEqual([]);
    expect(parseSignOutTimes('{"a":1}')).toEqual([]);
  });
});

describe("parseSignInProblem", () => {
  it("accepts only known reason codes", () => {
    expect(parseSignInProblem("token-rejected")).toBe("token-rejected");
    expect(parseSignInProblem("refresh-failed")).toBe("refresh-failed");
    expect(parseSignInProblem("made-up")).toBeNull();
    expect(parseSignInProblem("")).toBeNull();
    expect(parseSignInProblem(null)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { isHostIntentNext, signupRoleForNext } from "@/lib/auth-intent";

describe("host intent on the auth page", () => {
  it("recognises host onboarding paths, with or without query strings", () => {
    for (const next of [
      "/add-slot",
      "/add-slot?from=landing",
      "/my-slots",
      "/verification",
      "/bookings",
      "/bookings?r=1",
    ]) {
      expect(isHostIntentNext(next)).toBe(true);
      expect(signupRoleForNext(next)).toBe("landowner");
    }
  });

  it("keeps guest/driver and unsafe next values on the driver default", () => {
    for (const next of [
      null,
      undefined,
      "",
      "/park",
      "/park/abc",
      "/map",
      "/slot/abc?start=x",
      "/reservations",
      "//evil.example/add-slot",
      "https://evil.example/add-slot",
      "/\\evil.example/add-slot",
    ]) {
      expect(isHostIntentNext(next)).toBe(false);
      expect(signupRoleForNext(next)).toBe("driver");
    }
  });

  it("does not treat a lookalike prefix as host intent", () => {
    expect(isHostIntentNext("/add-slot-evil")).toBe(false);
    expect(isHostIntentNext("/my-slots-other")).toBe(false);
    expect(isHostIntentNext("/verification-notes")).toBe(false);
  });
});

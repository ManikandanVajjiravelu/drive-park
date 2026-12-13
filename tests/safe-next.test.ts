import { describe, expect, it } from "vitest";
import { safeNextPath } from "../src/lib/safe-next";

describe("safeNextPath", () => {
  it("accepts ordinary relative paths", () => {
    expect(safeNextPath("/map")).toBe("/map");
    expect(safeNextPath("/park")).toBe("/park");
    expect(safeNextPath("/slot/abc-123")).toBe("/slot/abc-123");
    expect(safeNextPath("/map#frag")).toBe("/map#frag");
  });

  it("accepts a colon inside the query — a time is not a scheme", () => {
    expect(safeNextPath("/map?t=12:30")).toBe("/map?t=12:30");
    expect(safeNextPath("/map?t=12:30&d=2")).toBe("/map?t=12:30&d=2");
  });

  it("accepts a nested next that is itself encoded", () => {
    expect(safeNextPath("/slot/abc?next=%2Fmap")).toBe("/slot/abc?next=%2Fmap");
  });

  it("rejects a missing, empty, non-string or overlong value", () => {
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath("")).toBeNull();
    expect(safeNextPath(`/${"a".repeat(3000)}`)).toBeNull();
  });

  it("rejects anything that does not start with a slash", () => {
    expect(safeNextPath("map")).toBeNull();
    expect(safeNextPath("./map")).toBeNull();
    expect(safeNextPath("?next=/map")).toBeNull();
  });

  it("rejects protocol-relative, backslash and mixed-slash forms", () => {
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath("\\\\evil.example")).toBeNull();
    expect(safeNextPath("/\\/evil.example")).toBeNull();
  });

  it("rejects absolute URLs and schemes", () => {
    expect(safeNextPath("https://evil.example")).toBeNull();
    expect(safeNextPath("http://evil.example")).toBeNull();
    expect(safeNextPath("javascript:alert(1)")).toBeNull();
    expect(safeNextPath("data:text/html,x")).toBeNull();
  });

  it("rejects the encoded forms of all of the above after one decode", () => {
    expect(safeNextPath("/%2F%2Fevil.example")).toBeNull();
    expect(safeNextPath("/%5Cevil.example")).toBeNull();
    expect(safeNextPath("%2F%2Fevil.example")).toBeNull();
    expect(safeNextPath("/%00admin")).toBeNull();
  });

  it("rejects control characters and malformed escapes", () => {
    expect(safeNextPath("/map\u0000")).toBeNull();
    expect(safeNextPath("/map\t")).toBeNull();
    expect(safeNextPath("/%zz")).toBeNull();
  });
});

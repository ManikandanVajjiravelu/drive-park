import { describe, expect, it } from "vitest";
import { walkEtaFromWalkLabel } from "../src/components/MapSlotSheet";

describe("walkEtaFromWalkLabel", () => {
  const cases: {
    name: string;
    walk: string | null | undefined;
    expected: string | null;
  }[] = [
    { name: "null walk (/park) → no ETA", walk: null, expected: null },
    { name: "undefined walk → no ETA", walk: undefined, expected: null },
    { name: "empty walk → no ETA", walk: "", expected: null },
    {
      name: "short walk with destination → ~N min walk",
      walk: "~400m - about 5 min walk to Phoenix Mall",
      expected: "~5 min walk",
    },
    {
      name: "short walk without destination → ~N min walk",
      walk: "~800m - about 10 min walk",
      expected: "~10 min walk",
    },
    {
      name: "one-minute walk → ~1 min walk",
      walk: "~50m - about 1 min walk to Anna Nagar",
      expected: "~1 min walk",
    },
    {
      name: "maximum walking distance (15 min) → ~15 min walk",
      walk: "~1200m - about 15 min walk to Guindy",
      expected: "~15 min walk",
    },
    {
      name: "bare phrase without distance still parses",
      walk: "about 7 min walk",
      expected: "~7 min walk",
    },
    {
      name: "trailing text after the phrase still parses",
      walk: "~400m - about 5 min walk to Phoenix Mall (gate 2)",
      expected: "~5 min walk",
    },
    {
      name: "long distance label has no walking minutes → no ETA",
      walk: "~1.5 km to Phoenix Mall",
      expected: null,
    },
    {
      name: "long distance label without destination → no ETA",
      walk: "~1.5 km",
      expected: null,
    },
    {
      name: "distance only → no ETA",
      walk: "~400m",
      expected: null,
    },
    {
      name: "plain Directions text → no ETA",
      walk: "Directions",
      expected: null,
    },
    {
      name: "zero minutes is not a valid ETA",
      walk: "~10m - about 0 min walk",
      expected: null,
    },
    {
      name: "unrelated numeric text is ignored",
      walk: "about 5 min drive",
      expected: null,
    },
  ];
  it.each(cases)("$name", ({ walk, expected }) => {
    expect(walkEtaFromWalkLabel(walk)).toBe(expected);
  });

  it("derives the ETA from the exact strings walkTimeLabel produces", () => {
    // Mirrors walkTimeLabel's two walking formats (rounded metres + ceiling minutes).
    expect(walkEtaFromWalkLabel("~400m - about 5 min walk to Phoenix Mall")).toBe("~5 min walk");
    expect(walkEtaFromWalkLabel("~750m - about 10 min walk")).toBe("~10 min walk");
    expect(walkEtaFromWalkLabel("~1.5 km to Phoenix Mall")).toBeNull();
  });
});

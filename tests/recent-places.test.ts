import { describe, expect, it } from "vitest";
import {
  RECENT_PLACES_KEY,
  RECENT_PLACES_LIMIT,
  addRecentPlace,
  clearRecentPlaces,
  parseRecentPlaces,
  readRecentPlaces,
  type RecentStorage,
} from "../src/lib/recent-places";

class MemoryStorage implements RecentStorage {
  private map = new Map<string, string>();
  failOnGet = false;
  failOnSet = false;
  failOnRemove = false;

  getItem(key: string): string | null {
    if (this.failOnGet) throw new Error("blocked");
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failOnSet) throw new Error("QuotaExceededError");
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failOnRemove) throw new Error("blocked");
    this.map.delete(key);
  }

  has(key: string): boolean {
    return this.map.has(key);
  }
}

const place = (label: string, lat: number, lng: number, pickedAt = "2026-12-01T10:00:00.000Z") => ({
  label,
  lat,
  lng,
  pickedAt,
});

describe("recent places storage", () => {
  it("returns no recents when the key is missing", () => {
    expect(readRecentPlaces(new MemoryStorage())).toEqual([]);
  });

  it("returns no recents when the stored value is not JSON", () => {
    const storage = new MemoryStorage();
    storage.setItem(RECENT_PLACES_KEY, "{not json");
    expect(readRecentPlaces(storage)).toEqual([]);
  });

  it("drops a non-array payload and bad rows inside an array", () => {
    expect(parseRecentPlaces('{"label":"Nope"}')).toEqual([]);
    expect(
      parseRecentPlaces(
        JSON.stringify([
          { label: "Good", lat: 13.01, lng: 80.22, pickedAt: "2026-12-01T10:00:00.000Z" },
          { label: "", lat: 13.01, lng: 80.22, pickedAt: "2026-12-01T10:00:00.000Z" },
          { label: "No coords", lat: "13.01", lng: 80.22, pickedAt: "2026-12-01T10:00:00.000Z" },
          { label: "NaN", lat: Number.NaN, lng: 80.22, pickedAt: "2026-12-01T10:00:00.000Z" },
          { label: "No time", lat: 13.02, lng: 80.23 },
          null,
        ]),
      ),
    ).toEqual([{ label: "Good", lat: 13.01, lng: 80.22, pickedAt: "2026-12-01T10:00:00.000Z" }]);
  });

  it("puts the newest pick first", () => {
    const storage = new MemoryStorage();
    addRecentPlace(place("First", 13.01, 80.22), storage);
    const list = addRecentPlace(place("Second", 13.02, 80.23), storage);
    expect(list.map((p) => p.label)).toEqual(["Second", "First"]);
  });

  it("de-duplicates by coordinates and keeps the newest label", () => {
    const storage = new MemoryStorage();
    addRecentPlace(place("Phoenix Mall", 13.01, 80.22), storage);
    const list = addRecentPlace(place("Phoenix Mall (P2)", 13.01, 80.22), storage);
    expect(list).toHaveLength(1);
    expect(list[0].label).toBe("Phoenix Mall (P2)");
  });

  it("treats coordinates within a metre as the same place", () => {
    const storage = new MemoryStorage();
    addRecentPlace(place("Phoenix", 13.010001, 80.220001), storage);
    const list = addRecentPlace(place("Phoenix again", 13.010004, 80.220003), storage);
    expect(list).toHaveLength(1);
  });

  it("keeps at most the limit and drops the oldest", () => {
    const storage = new MemoryStorage();
    for (let i = 0; i < RECENT_PLACES_LIMIT; i += 1) {
      addRecentPlace(place(`Place ${i}`, 13 + i / 100, 80 + i / 100), storage);
    }
    const list = addRecentPlace(place("Fresh", 14.5, 81.5), storage);
    expect(list).toHaveLength(RECENT_PLACES_LIMIT);
    expect(list[0].label).toBe("Fresh");
    expect(list.map((p) => p.label)).not.toContain("Place 0");
  });

  it("does not throw when the write fails", () => {
    const storage = new MemoryStorage();
    storage.failOnSet = true;
    const list = addRecentPlace(place("Phoenix", 13.01, 80.22), storage);
    expect(list.map((p) => p.label)).toEqual(["Phoenix"]);
    expect(storage.has(RECENT_PLACES_KEY)).toBe(false);
  });

  it("does not throw when the read fails", () => {
    const storage = new MemoryStorage();
    storage.failOnGet = true;
    expect(readRecentPlaces(storage)).toEqual([]);
    expect(addRecentPlace(place("Phoenix", 13.01, 80.22), storage).map((p) => p.label)).toEqual([
      "Phoenix",
    ]);
  });

  it("clears the key, and tolerates a failing remove", () => {
    const storage = new MemoryStorage();
    addRecentPlace(place("Phoenix", 13.01, 80.22), storage);
    clearRecentPlaces(storage);
    expect(storage.has(RECENT_PLACES_KEY)).toBe(false);

    const broken = new MemoryStorage();
    addRecentPlace(place("Phoenix", 13.01, 80.22), broken);
    broken.failOnRemove = true;
    expect(() => clearRecentPlaces(broken)).not.toThrow();
  });

  it("rejects a place with a blank label or non-finite coordinates", () => {
    const storage = new MemoryStorage();
    addRecentPlace(place("Phoenix", 13.01, 80.22), storage);

    expect(addRecentPlace(place("   ", 13.5, 80.5), storage)).toHaveLength(1);
    expect(addRecentPlace(place("Bad", Number.POSITIVE_INFINITY, 80.5), storage)).toHaveLength(1);
    expect(addRecentPlace(place("Bad", 13.5, Number.NaN), storage)).toHaveLength(1);
  });

  it("leaves untouched entries and their timestamps intact", () => {
    const storage = new MemoryStorage();
    addRecentPlace(place("Older", 13.01, 80.22, "2026-11-01T09:00:00.000Z"), storage);
    const list = addRecentPlace(place("Newer", 13.02, 80.23, "2026-12-01T09:00:00.000Z"), storage);

    expect(list[0].pickedAt).toBe("2026-12-01T09:00:00.000Z");
    expect(list[1].pickedAt).toBe("2026-11-01T09:00:00.000Z");
  });
});

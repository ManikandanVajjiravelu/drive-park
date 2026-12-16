import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REQUIRED_SERVER_ENV } from "../src/lib/health-config";

type HealthHandlers = {
  handlers: { GET: (args: { request: Request }) => Promise<Response> };
};

async function getHealth(headers: Record<string, string> = {}): Promise<Response> {
  const { Route } = await import("@/routes/api/public/health");
  const handlers = (Route.options.server as HealthHandlers).handlers;
  return handlers.GET({ request: new Request("http://x/api/public/health", { headers }) });
}

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of REQUIRED_SERVER_ENV) saved[key] = process.env[key];
});

afterEach(() => {
  for (const key of REQUIRED_SERVER_ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("GET /api/public/health", () => {
  it("returns only status and time with no header (public probe)", async () => {
    process.env.HEALTH_TOKEN = "health-token-sentinel-123";
    const res = await getHealth();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["status", "time"]);
    expect(body.status).toBe("ok");
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("config");
    expect(raw).not.toContain("health-token-sentinel-123");
    for (const key of REQUIRED_SERVER_ENV) expect(raw).not.toContain(key);
  });

  it("still answers the public probe when HEALTH_TOKEN is not configured", async () => {
    delete process.env.HEALTH_TOKEN;
    const res = await getHealth();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["status", "time"]);
  });

  it("returns an empty 404 for a wrong header", async () => {
    process.env.HEALTH_TOKEN = "health-token-sentinel-123";
    const res = await getHealth({ "x-health-token": "wrong" });
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("");
  });

  it("returns an empty 404 for any header when HEALTH_TOKEN is unset (fail closed)", async () => {
    delete process.env.HEALTH_TOKEN;
    const res = await getHealth({ "x-health-token": "anything" });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns booleans only for the detailed view with the correct header", async () => {
    process.env.HEALTH_TOKEN = "health-token-sentinel-123";
    const sentinel = "env-value-sentinel-xyz";
    for (const key of REQUIRED_SERVER_ENV) {
      if (key !== "HEALTH_TOKEN") process.env[key] = sentinel;
    }

    const res = await getHealth({ "x-health-token": "health-token-sentinel-123" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(typeof body.time).toBe("string");
    expect(Object.keys(body.config).sort()).toEqual([...REQUIRED_SERVER_ENV].sort());
    for (const value of Object.values(body.config)) {
      expect(typeof value).toBe("boolean");
    }
    expect(Object.values(body.config).every((value) => value === true)).toBe(true);

    const raw = JSON.stringify(body);
    expect(raw).not.toContain("health-token-sentinel-123");
    expect(raw).not.toContain(sentinel);
  });

  it("reports a missing variable as false without revealing it", async () => {
    process.env.HEALTH_TOKEN = "health-token-sentinel-123";
    delete process.env.SCAN_TOKEN_SECRET;
    process.env.SUPABASE_URL = "https://example.supabase.co";

    const res = await getHealth({ "x-health-token": "health-token-sentinel-123" });
    const body = await res.json();
    expect(body.config.SCAN_TOKEN_SECRET).toBe(false);
    expect(body.config.SUPABASE_URL).toBe(true);
    expect(JSON.stringify(body)).not.toContain("example.supabase.co");
  });
});

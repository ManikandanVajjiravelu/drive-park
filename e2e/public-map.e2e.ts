import { test, expect, type Page } from "@playwright/test";

// Phone layout, matching the rest of the map specs.
test.use({ viewport: { width: 390, height: 844 } });

// Server-function requests are distinguishable without guessing at a header name:
// TanStack Start's client RPC (`serverFnFetcher` in @tanstack/start-client-core) POSTs to
// `/_serverFn/<functionId>` — the default `serverFns.base` is "/_serverFn" and this app's
// vite.config.ts does not override it — and sets `x-tsr-serverFn: true`, which the browser
// lower-cases to `x-tsr-serverfn`. Match the URL path and that exact header.
const SERVER_FN_PREFIX = "/_serverFn/";

function collectServerFnPosts(page: Page): string[] {
  const bodies: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    if (!new URL(request.url()).pathname.startsWith(SERVER_FN_PREFIX)) return;
    const marker = Object.entries(request.headers()).find(
      ([name]) => name.toLowerCase() === "x-tsr-serverfn",
    );
    if (marker?.[1] !== "true") return;
    const body = request.postData();
    if (body) bodies.push(body);
  });
  return bodies;
}

// No credentials on purpose: these specs are about what a signed-out visitor gets.
test.describe("public map", () => {
  test("a signed-out visitor sees spaces without signing in", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/park");

    const status = page.getByTestId("public-map-status");
    // Check that the map loads and displays the status line without redirecting
    await expect(status).toContainText(/spaces shown\./, { timeout: 20_000 });
    await expect(page.getByText(/Unauthorized/)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("landing prioritizes guest discovery and preselects host signup", async ({ page }) => {
    await page.goto("/");
    const findParking = page.getByRole("link", { name: /Find parking/ });
    await expect(findParking).toBeVisible();
    await expect(findParking).toHaveAttribute("href", "/park");

    await page.getByRole("link", { name: "List your parking space" }).click();
    await page.waitForURL((u) => u.pathname.startsWith("/auth"), { timeout: 20_000 });
    const url = new URL(page.url());
    expect(url.searchParams.get("mode")).toBe("signup");
    expect(url.searchParams.get("next")).toBe("/add-slot");
    // A cold dev server compiles the auth route on first visit; allow that first paint.
    await expect(page.getByRole("heading", { name: "Create your host account" })).toBeVisible({
      timeout: 20_000,
    });
    const hostRole = page.getByRole("button", { name: /Landowner/ });
    await expect(hostRole).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Create host account" })).toBeVisible({
      timeout: 20_000,
    });
  });

  test("a guest views public details, picks duration, then signs in with the space preserved", async ({
    page,
  }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/park");

    const status = page.getByTestId("public-map-status");
    await expect(status).toContainText(/spaces shown\./, { timeout: 20_000 });

    // Skip this test if the database is empty so CI does not fail.
    const statusText = await status.textContent();
    if (statusText?.startsWith("0 ")) {
      test.skip(true, "Skipping guest detail test because the test database has 0 spaces.");
    }

    await page.getByRole("button", { name: "List" }).click();
    const view = page.getByRole("button", { name: /^View details for / }).first();
    await expect(view).toBeVisible({ timeout: 20_000 });
    await view.click();

    await page.waitForURL((u) => /^\/park\/[0-9a-f-]+$/i.test(u.pathname), { timeout: 20_000 });
    const slotId = new URL(page.url()).pathname.split("/").pop();
    await expect(page.getByRole("heading", { name: /Choose your time/ })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/Exact address and entry details/)).toBeVisible({
      timeout: 20_000,
    });

    // Public details and duration selection work signed out. No address/access text is
    // present; the guest only sees the allow-listed public fields.
    await expect(page.getByText(/full address|access instructions/i)).toHaveCount(0);

    await page.getByRole("button", { name: "Daily", exact: true }).click();
    await page.getByLabel(/Length \(days\)/).fill("3");
    await page.getByRole("button", { name: /Continue to book/ }).click({ timeout: 20_000 });

    await page.waitForURL((u) => u.pathname.startsWith("/auth"), { timeout: 20_000 });
    const next = new URL(page.url()).searchParams.get("next");
    expect(next).toBeTruthy();
    // A relative path only: no scheme, no protocol-relative host.
    expect(next?.startsWith("/")).toBe(true);
    expect(next?.startsWith("//")).toBe(false);
    const nextUrl = new URL(next!, "https://usop.local");
    expect(nextUrl.pathname).toBe(`/slot/${slotId}`);
    expect(nextUrl.searchParams.get("rate")).toBe("daily");
    expect(nextUrl.searchParams.get("length")).toBe("3");
    expect(nextUrl.searchParams.get("start")).toBeTruthy();
  });

  test("the window form is visible signed-out and Search is wired", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/park");

    const status = page.getByTestId("public-map-status");
    await expect(status).toContainText(/spaces shown\./, { timeout: 20_000 });
    await expect(status).toContainText(/No destination selected/);

    // The form is client-side only: its default arrive (now + 15 min, browser-local time)
    // and length (2 h) are valid in every timezone, so Search is enabled straight away
    // and no validation hint is shown before the first click.
    await expect(page.getByLabel(/When\? Arrive/)).toBeVisible();
    await expect(page.getByLabel(/Length/)).toBeVisible();
    await expect(
      page.getByText(/Length must be|Choose a valid arrival time|Arrival time can't/),
    ).toHaveCount(0);
    const search = page.getByRole("button", { name: "Search", exact: true });
    await expect(search).toBeEnabled();

    await search.click();

    // CI runs with no populated database (and no server-side Supabase key), so the window
    // search either succeeds with an empty result — the status line becomes
    // "0 of 0 spaces available for your time." — or fails and the form shows its error
    // alert. Both are correct signed-out outcomes; wait for either terminal state instead
    // of requiring a non-empty database.
    const searchFailed = page
      .getByRole("alert")
      .filter({ hasText: "Search failed. Please try again." });
    await expect
      .poll(
        async () => {
          const text = (await status.textContent()) ?? "";
          if (/spaces available for your time/.test(text)) return "searched";
          if ((await searchFailed.count()) > 0) return "unavailable";
          return "pending";
        },
        { timeout: 15_000 },
      )
      .not.toBe("pending");

    if (/spaces available for your time/.test((await status.textContent()) ?? "")) {
      // Search ran, possibly with 0 spaces on an empty database.
      await expect(searchFailed).toHaveCount(0);
      await expect(status).toContainText(/No destination selected/);
    } else {
      // Search backend unavailable in this environment: the form reports it rather than
      // pretending the search ran, and the guest stays on the public map.
      await expect(searchFailed).toBeVisible();
      await expect(status).toContainText(/spaces shown\./);
      await expect(search).toBeEnabled();
    }

    await expect(page.getByText(/Unauthorized/)).toHaveCount(0);
    await expect(page.getByLabel(/When\? Arrive/)).toBeVisible();
  });

  test("with location allowed, the map requests spaces near the visitor", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 13.0827, longitude: 80.2707 });
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    const bodies = collectServerFnPosts(page);

    await page.goto("/park");
    const status = page.getByTestId("public-map-status");
    await expect(status).toContainText(/spaces shown\./, { timeout: 20_000 });

    // Prove the capture predicate matched at least one server-fn POST first, so a broken
    // predicate cannot make this pass vacuously; then require the visitor's point in a
    // captured body (the nearest-first listPublicSlotsFn request).
    await expect.poll(() => bodies.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          bodies.some(
            (body) =>
              body.includes('"limit"') && body.includes("13.0827") && body.includes("80.2707"),
          ),
        { timeout: 15_000 },
      )
      .toBe(true);
    await expect(status).toContainText(/Using your location/);
  });

  test("a denied location falls back to the no-coordinate list without an error", async ({
    page,
  }) => {
    // Deterministic denial: replace geolocation before any page script runs.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (
            _success: PositionCallback,
            error?: PositionErrorCallback | null,
          ) => {
            window.setTimeout(
              () =>
                error?.({
                  code: 1,
                  message: "Permission denied",
                  PERMISSION_DENIED: 1,
                  POSITION_UNAVAILABLE: 2,
                  TIMEOUT: 3,
                } as GeolocationPositionError),
              0,
            );
          },
        },
      });
    });
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    const bodies = collectServerFnPosts(page);

    await page.goto("/park");
    const status = page.getByTestId("public-map-status");
    await expect(status).toContainText(/spaces shown\./, { timeout: 20_000 });

    // The fallback request must exist and must be today's no-coordinate call: limit only.
    await expect.poll(() => bodies.length, { timeout: 15_000 }).toBeGreaterThan(0);
    const slotsBodies = bodies.filter((body) => body.includes('"limit"'));
    expect(slotsBodies.length).toBeGreaterThan(0);
    for (const body of slotsBodies) {
      expect(body).not.toContain('"lat"');
      expect(body).not.toContain('"lng"');
    }

    await expect(status).not.toContainText(/Using your location/);
    await expect(
      page.getByText(/Unauthorized|Location permission is off|Couldn't get your location/),
    ).toHaveCount(0);
    // The explicit retry stays available; the automatic failure never blocks the map.
    await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  });

  test("the signed-in map is still behind the guard", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/map");
    await page.waitForURL((u) => u.pathname.startsWith("/auth"), { timeout: 20_000 });
  });

  test("sign-in link carries the same relative next path", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/park");
    await page.getByRole("link", { name: "Sign in" }).click();
    await page.waitForURL((u) => u.pathname.startsWith("/auth"));
    expect(new URL(page.url()).searchParams.get("next")).toBe("/park");
  });
});

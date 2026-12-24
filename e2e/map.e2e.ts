import { test, expect, type Page } from "@playwright/test";

// These specs assert the phone layout (Map/List toggle, bottom sheet). At lg the map is a
// split view and the toggle is intentionally hidden, so pin the viewport rather than let the
// project matrix run them at 1280px.
test.use({ viewport: { width: 390, height: 844 } });

// Signed-in map specs. Skipped unless E2E login secrets are set.
const EMAIL = process.env.E2E_USER_EMAIL;
const PASSWORD = process.env.E2E_USER_PASSWORD;

async function signIn(page: Page) {
  await page.goto("/auth");
  await page.locator('input[type="email"]').first().fill(EMAIL!);
  await page.locator('input[type="password"]').first().fill(PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/auth"));
}

/**
 * A3.3: When? Arrive / Length / Search live in the expandable editor behind the compact
 * date/duration button. Accessible names are unchanged; only opening the editor is new.
 */
async function openDateEditor(page: Page) {
  await page.getByRole("button", { name: /^Date and duration/ }).click();
}

test.describe("map screen", () => {
  test.skip(!EMAIL || !PASSWORD, "E2E_USER_EMAIL / E2E_USER_PASSWORD not set");

  test("shows Retry and list fallback when Google Maps is blocked", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    const alert = page.getByRole("alert").filter({ hasText: "The map couldn't load" });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await page.getByRole("button", { name: "Show list instead" }).click();
    await expect(page.getByText(/\d+ spots? near/)).toBeVisible();
  });

  test("switching to Monthly does not hide every slot", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: "List" }).click();
    const count = page.getByText(/\d+ spots? near/);
    await expect(count).toBeVisible();
    test.skip((await count.textContent())?.startsWith("0 ") ?? true, "no slots in this database");
    await page.getByRole("button", { name: "Filter" }).click();
    await page.getByRole("button", { name: "monthly" }).click();
    await expect(page.getByText("No slots match your filters.")).toHaveCount(0);
  });
});

test.describe("time-window search", () => {
  test.skip(!EMAIL || !PASSWORD, "E2E_USER_EMAIL / E2E_USER_PASSWORD not set");

  test("entering a window shows totals and greys unavailable slots", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: "List" }).click();
    await openDateEditor(page);
    await page.getByLabel(/When\? Arrive/).fill("2030-01-15T11:00");
    await page.getByLabel(/Length/).fill("2");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText(/free for your time/)).toBeVisible({ timeout: 15_000 });
    const totals = page.getByText(/₹\d+\s*total/);
    test.skip((await totals.count()) === 0, "no slots in this database");
    await expect(totals.first()).toBeVisible();
    // Any unavailable slot carries a reason label.
    const reasons = page.getByText(/Booked at that time|Closed at that time|Not available/);
    if (await reasons.count()) await expect(reasons.first()).toBeVisible();
  });
});

test.describe("map search and listing improvements", () => {
  test.skip(!EMAIL || !PASSWORD, "E2E_USER_EMAIL / E2E_USER_PASSWORD not set");

  test("sort tabs reorder the list and keep the active window", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: "List" }).click();
    await openDateEditor(page);
    await page.getByLabel(/When\? Arrive/).fill("2030-01-15T11:00");
    await page.getByLabel(/Length/).fill("2");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText(/free for your time/)).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole("button", { name: "Best match" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "Cheapest" }).click();
    await expect(page.getByRole("button", { name: "Cheapest" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Sorting is presentation only: the window results survive it (no refetch, no reset).
    await expect(page.getByText(/free for your time/)).toBeVisible();
    await expect(page.getByText(/₹\d+\s*total/).first()).toBeVisible();
  });

  test("filter labels carry live counts", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: /^Filter/ }).click();
    await expect(page.getByRole("button", { name: /^CCTV \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Covered \(\d+\)$/ })).toBeVisible();
    // The count region is announced politely, not assertively.
    await expect(page.locator('[aria-live="polite"]').first()).toBeVisible();
  });

  test("demand is host-only and identity-free", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/demand");
    const demandHeading = page.getByRole("heading", { name: "Demand" });
    const mapHeading = page.getByRole("heading", { name: "Find parking" });
    await expect(demandHeading.or(mapHeading)).toBeVisible({ timeout: 15_000 });

    if (await demandHeading.isVisible()) {
      // A host sees the aggregate view: score, median (or the suppression copy), no peers.
      await expect(page.getByText(/No other host's space/)).toBeVisible();
      await expect(page.getByText(/score \/100/).first()).toBeVisible();
      await expect(page.getByText(/Median hidden|Nearby median/).first()).toBeVisible();
    } else {
      // A driver is redirected away by the route itself, and never sees the tab.
      await expect(page).toHaveURL(/\/map$/);
      await expect(page.getByRole("link", { name: "Demand" })).toHaveCount(0);
    }
  });
});

function localInput(ms: number): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test.describe("map reliability", () => {
  test.skip(!EMAIL || !PASSWORD, "E2E_USER_EMAIL / E2E_USER_PASSWORD not set");

  test("arrival more than five minutes in the past is rejected with visible text", async ({
    page,
  }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: "List" }).click();
    await openDateEditor(page);

    const search = page.getByRole("button", { name: "Search", exact: true });
    await page.getByLabel(/When\? Arrive/).fill(localInput(Date.now() - 10 * 60_000));
    await expect(
      page.getByText(/Arrival time can't be more than 5 minutes in the past\./),
    ).toBeVisible();
    await expect(search).toBeDisabled();

    await page.getByLabel(/When\? Arrive/).fill(localInput(Date.now() + 60 * 60_000));
    await expect(search).toBeEnabled();
  });

  test("hidden status line describes the window search and never shows Unauthorized", async ({
    page,
  }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: "List" }).click();
    await openDateEditor(page);

    const status = page.getByTestId("map-status");
    await expect(status).toContainText(/No destination selected|Destination:/);
    await expect(status).toContainText(/spaces shown|spaces available for your time/);

    await page.getByLabel(/When\? Arrive/).fill("2030-01-15T11:00");
    await page.getByLabel(/Length/).fill("2");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(status).toContainText(/spaces available for your time/, { timeout: 15_000 });
    await expect(status).toContainText(/No destination selected|Destination:/);
    await expect(page.getByText(/Unauthorized/)).toHaveCount(0);
  });

  test("My location is reachable and does not throw", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await expect(page.getByRole("button", { name: "My location" })).toBeVisible();
    await page.getByRole("button", { name: "My location" }).click();
    await expect(page.getByText(/Unauthorized/)).toHaveCount(0);
  });

  test("recent destination chips re-search and never shadow a toolbar button", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    // One saved place is deliberately named after a toolbar button: the chip must be
    // addressed by its "Recent: " prefix so "List" still resolves exactly once.
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "usop:recent-places:v1",
        JSON.stringify([
          { label: "List", lat: 13.0101, lng: 80.2201, pickedAt: "2026-12-02T10:00:00.000Z" },
          {
            label: "Phoenix Mall",
            lat: 13.0202,
            lng: 80.2302,
            pickedAt: "2026-12-01T10:00:00.000Z",
          },
        ]),
      );
    });
    await signIn(page);
    await page.goto("/map");

    const status = page.getByTestId("map-status");
    await expect(status).toContainText("No destination selected");
    await expect(page.getByRole("button", { name: "List", exact: true })).toBeVisible();

    // Recent destinations live in the expandable search editor (compact bar keeps only the
    // destination summary/date), still addressable by their "Recent: " prefix.
    await openDateEditor(page);
    await page.getByRole("button", { name: "Recent: Phoenix Mall" }).click();
    await expect(status).toContainText("Destination: Phoenix Mall");
    await expect(page.getByRole("button", { name: "Recent: Phoenix Mall" })).toHaveCount(0);
  });
});

test.describe("map discovery URL state and deep links", () => {
  test.skip(!EMAIL || !PASSWORD, "E2E_USER_EMAIL / E2E_USER_PASSWORD not set");

  test("filter and view state survive a reload through the URL", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");

    const openNow = page.getByRole("button", { name: "Open Now" });
    await openNow.click();
    await expect(openNow).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/open=1/);

    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page).toHaveURL(/view=list/);

    await page.reload();
    await expect(page.getByRole("button", { name: "Open Now" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The URL restored the List view, so the List control is pressed and the list is shown.
    await expect(page.getByRole("button", { name: "List", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("a selected-slot deep link opens outside active filters and keeps the filters", async ({
    page,
  }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await signIn(page);
    await page.goto("/map");
    await page.getByRole("button", { name: "List", exact: true }).click();

    const count = page.getByText(/\d+ spots? near/);
    await expect(count).toBeVisible();
    test.skip((await count.textContent())?.startsWith("0 ") ?? true, "no slots in this database");

    // Open the first result to learn a real public slot id, then deep-link to it with a
    // max-price filter that hides it (every listed rate is above ₹1).
    await page.locator(".card-elevated button").first().click();
    await page.waitForURL(/\/slot\//);
    const slotId = new URL(page.url()).pathname.split("/").filter(Boolean).pop();
    test.skip(!slotId, "no slot id in the slot URL");

    await page.goto(`/map?slot=${slotId}&max=1&sort=price`);
    const sheet = page.getByRole("region", { name: /^Selected space:/ });
    await expect(sheet).toBeVisible({ timeout: 15_000 });
    await expect(sheet.getByText("This place is outside your active filters.")).toBeVisible();
    // The filters were not cleared or rewritten: max=1, sort=price and the slot all remain.
    await expect(page).toHaveURL(/max=1/);
    await expect(page).toHaveURL(/sort=price/);
    await expect(page).toHaveURL(new RegExp(`slot=${slotId}`));

    // Closing the sheet removes the selection but keeps the active filters.
    await page.getByRole("button", { name: "Close selected space" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/max=1/);
    await expect(page).not.toHaveURL(/slot=/);
  });
});

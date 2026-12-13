import { test, expect } from "@playwright/test";

// Phone layout, matching the rest of the map specs.
test.use({ viewport: { width: 390, height: 844 } });

// No credentials on purpose: these specs are about what a signed-out visitor gets.
test.describe("public map", () => {
  test("a signed-out visitor sees spaces without signing in", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/park");

    const status = page.getByTestId("public-map-status");
    await expect(status).toContainText(/spaces shown\./, { timeout: 20_000 });
    await expect(status).not.toContainText("0 spaces shown");
    await expect(page.getByText(/Unauthorized/)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("the map is browsable in a list, and Book is what asks for an account", async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (r) => r.abort());
    await page.goto("/park");

    await page.getByRole("button", { name: "List" }).click();
    const book = page.getByRole("button", { name: /^Book / }).first();
    await expect(book).toBeVisible({ timeout: 20_000 });
    await book.click();

    await page.waitForURL((u) => u.pathname.startsWith("/auth"));
    const next = new URL(page.url()).searchParams.get("next");
    expect(next).toBe("/park");
    // A relative path only: no scheme, no protocol-relative host.
    expect(next?.startsWith("/")).toBe(true);
    expect(next?.startsWith("//")).toBe(false);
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

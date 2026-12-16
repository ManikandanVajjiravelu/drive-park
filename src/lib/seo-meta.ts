/**
 * Root SEO metadata, pure so it can be unit-tested and shared by the browser theme
 * updater. The canonical origin is the apex host — www is not used anywhere.
 */

export const SITE_ORIGIN = "https://usop.in";

/**
 * Derived from the oklch --background tokens in src/styles.css:
 *   light: oklch(0.97 0.01 85)  -> #F8F5EE
 *   dark:  oklch(0.18 0.04 285) -> #100F22
 * (The CSS comment on the light token says #FAF6EF; the computed value is used.)
 */
export const THEME_COLOR_LIGHT = "#F8F5EE";
export const THEME_COLOR_DARK = "#100F22";

export const OG_IMAGE_PATH = "/og-image.png";
export const OG_IMAGE_URL = `${SITE_ORIGIN}${OG_IMAGE_PATH}`;
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

/**
 * A path that looks like a scheme must never reach the canonical URL, even when it was
 * smuggled in after a leading slash or percent-encoded (`/javascript:…`,
 * `/javascript%3A…`). Such input collapses to the apex root.
 */
const SCHEME_IN_PATH = /(?:^|\/)(?:javascript|data|vbscript):/i;

function pathHasScheme(path: string): boolean {
  if (SCHEME_IN_PATH.test(path)) return true;
  try {
    return SCHEME_IN_PATH.test(decodeURIComponent(path));
  } catch {
    return false;
  }
}

/**
 * Absolute canonical URL for a route path, always on the apex origin.
 *
 * Parsed with `new URL(input, SITE_ORIGIN)`: query and hash are dropped, a non-http(s)
 * scheme (javascript:, data:, vbscript:, …) collapses to the root, and an http(s) URL
 * with a foreign host contributes only its pathname. Repeated slashes collapse and the
 * root keeps its trailing slash — matching public/sitemap.xml.
 */
export function canonicalUrl(pathname: string): string {
  const raw = typeof pathname === "string" ? pathname : "/";

  let parsed: URL;
  try {
    parsed = new URL(raw, SITE_ORIGIN);
  } catch {
    return `${SITE_ORIGIN}/`;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `${SITE_ORIGIN}/`;
  }

  let path = parsed.pathname;
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/{2,}/g, "/");

  if (pathHasScheme(path)) return `${SITE_ORIGIN}/`;
  if (path === "/" || path === "") return `${SITE_ORIGIN}/`;
  return `${SITE_ORIGIN}${path.replace(/\/$/, "")}`;
}

export function buildRootHead(pathname: string) {
  const canonical = canonicalUrl(pathname);

  return {
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Usop — Find & rent parking" },
      {
        name: "description",
        content:
          "Usop is a two-sided parking marketplace: drivers find nearby spots, landowners rent their space.",
      },
      { name: "theme-color", content: THEME_COLOR_LIGHT, media: "(prefers-color-scheme: light)" },
      { name: "theme-color", content: THEME_COLOR_DARK, media: "(prefers-color-scheme: dark)" },
      { property: "og:title", content: "Usop — Find & rent parking" },
      { property: "og:description", content: "Find nearby parking or rent out your space." },
      { property: "og:type", content: "website" },
      { property: "og:url", content: canonical },
      { property: "og:image", content: OG_IMAGE_URL },
      { property: "og:image:width", content: String(OG_IMAGE_WIDTH) },
      { property: "og:image:height", content: String(OG_IMAGE_HEIGHT) },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:alt", content: "Usop — Your Spot, Sorted." },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "canonical", href: canonical },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/favicon.png", type: "image/png", sizes: "64x64" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "" as const },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap",
      },
    ],
  };
}

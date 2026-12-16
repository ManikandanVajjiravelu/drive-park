/**
 * How a key would be unsafe in the browser.
 *
 * The value itself is never returned, logged, or included in an error: callers only get
 * a kind. `sb_secret_` keys are Supabase's new secret keys; a legacy JWT whose payload
 * says `role: "service_role"` is equally forbidden in a browser.
 */

export type SecretSupabaseKeyKind = "secret-prefix" | "service-role-jwt";

function decodeBase64Url(segment: string): string {
  const normalised = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalised.length % 4)) % 4;
  const binary = atob(normalised + "=".repeat(padding));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function detectSecretSupabaseKey(key: string | null | undefined): SecretSupabaseKeyKind | null {
  if (typeof key !== "string" || key.length === 0) return null;
  if (key.startsWith("sb_secret_")) return "secret-prefix";
  if (key.startsWith("sb_publishable_")) return null;

  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload: unknown = JSON.parse(decodeBase64Url(parts[1]));
    if (
      payload &&
      typeof payload === "object" &&
      (payload as { role?: unknown }).role === "service_role"
    ) {
      return "service-role-jwt";
    }
  } catch {
    return null;
  }
  return null;
}

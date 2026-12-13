import { Link } from "@tanstack/react-router";

/**
 * The only chrome a signed-out visitor gets: the name and a way in.
 * No phone number, no email, no vehicle details before they can look at prices.
 */
export function PublicHeader() {
  return (
    <header className="flex items-center justify-between gap-2 px-4 py-3">
      <Link to="/" className="text-lg font-black tracking-tight">
        Usop
      </Link>
      <Link
        to="/auth"
        search={{ next: "/park" }}
        className="min-h-11 rounded-full border border-border px-4 py-2 text-sm font-semibold"
      >
        Sign in
      </Link>
    </header>
  );
}

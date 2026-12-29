# Usop map and growth playbook (for the DeepSeek / Cline harness)

Put this file in docs/. Read it together with AGENTS.md, docs/PRODUCT_CONTEXT.md and docs/WORKFLOW.md.
Do the tasks IN ORDER, one per branch and pull request. Do not start a task until the previous one is merged and green.

## Harness rules (apply to every task)

1. PLAN FIRST. Output the plan and the exact file list, then STOP. Do not edit anything until the person replies with the word APPROVED.
2. Touch only the files the task allows. If you think another file needs changing, stop and ask.
3. STOP AND ASK if the plan needs any of: a database migration, a new dependency, a change to payment, refund, auth or row-level-security code beyond what the task says, or an environment variable.
4. Never run git commit, git push or SQL. Never open or print .env files, keys, tokens or connection strings.
5. Every new rule gets a test (unit test for pure logic, Playwright for visible behaviour). Canvas map pins cannot be inspected, so use a visually hidden aria-live status line for e2e assertions.
6. Run and show the full output of: bun run typecheck, bun run test, node scripts/check-repo.mjs.
7. Final report, in this exact shape: Files changed | Tests added | Commands run and their output | Risks | What I did NOT do.
8. Style: use the Day Asphalt / Night Asphalt tokens from src/styles.css. Never hard-code hex colours in components. Honest copy only: no "verified", "insured" or "real-time" claims the product cannot back.

## T1. Search rate limit and auth debug cleanup (do first)
Files allowed: src/lib/rate-limit-key.ts (new), src/lib/search.functions.ts, src/integrations/supabase/auth-middleware.ts, tests/.
Prompt:
```
Task T1. Plan first, then stop and wait for APPROVED.
Problem: the public search server function rate-limits every caller under the single key "guest-search", so the whole app shares one bucket (search_window is 30 per minute). One script can lock everyone out. A one-line console.error in auth-middleware.ts also dumps the whole error object.
Do:
1. Make the rate-limit key per caller: the user id when a valid session token is present (use an optional version of the auth check that never throws), otherwise the client IP from the CF-Connecting-IP header, then x-forwarded-for, then "unknown". Put the key choice in a small pure function and test it. Keep the response identical.
2. Use the same validator method as the other server functions (.inputValidator) and remove the byte order mark at the start of search.functions.ts.
3. In auth-middleware.ts remove the debug dump; log only the error name and message. Keep the fails-closed behaviour.
Acceptance: two different IPs get separate buckets; a signed-in user keeps their own bucket across IPs; no behaviour change otherwise.
```

## T2. Honest distance labels
Files allowed: src/lib/map-helpers.ts, the files that call its walking-time label helper, tests/map-helpers.test.ts.
Prompt:
```
Task T2. Plan first, then stop and wait for APPROVED.
Problem: labels say "~N min from you" even when the space is kilometres away (a walking time nobody will walk), and pins use an approximate location, so exact-looking numbers mislead.
Do: up to 1.2 km show "<distance rounded to 50 m> - about N min walk". Beyond 1.2 km show kilometres with one decimal and no walking minutes. With no destination typed, never describe anything beyond 1.2 km as a walk. Always say "about". Handle null, negative, exactly 1.2 km and very large values. Update every caller so list rows, the bottom sheet and the pin tooltip use the same helper.
Acceptance: table-driven unit tests for all the cases above.
```

## T3. Map visuals: tokens, status icons, one selection screen
Files allowed: src/components/SlotMap.tsx, the file that defines pricePinIcon and pinIcon, tests/.
Prompt:
```
Task T3. Plan first, then stop and wait for APPROVED.
Problem: pin, destination and "you are here" colours are hard-coded from the old palette; status is shown by colour alone; a pin tap opens a hand-built popup AND the bottom sheet.
Do: read the pin colours from the CSS tokens at runtime (getComputedStyle on the document element) and refresh them when light or dark mode changes. Show each status as colour plus an icon (available, taken, selected, EV). Remove the InfoWindow so a pin tap only selects the space and opens the existing bottom sheet. Keep the selected pin visibly larger. Do not change search, camera or fit-to-results behaviour.
Acceptance: no hex colours left in the pin code; unit tests for the token-to-colour mapping with a fallback when a token is missing; existing e2e tests still pass.
```

## T4. Recent destinations and Navigate
Files allowed: src/lib/recent-places.ts (new), src/routes/_authenticated/map.tsx, src/routes/_authenticated/reservations.tsx (the booking card), tests/, e2e/map.e2e.ts.
Prompt:
```
Task T4. Plan first, then stop and wait for APPROVED. Client code only.
1. src/lib/recent-places.ts (pure functions with tests): keep the last 5 picked destinations (label, lat, lng, time) in localStorage under one key, de-duplicated, every storage access in try/catch. Store nothing else.
2. map.tsx: when no destination is set show the recents as tappable chips under the destination box; tapping one behaves exactly like picking it. Add "Clear recent" and an aria-label on each chip.
3. On the booking card for a PAID booking add a Navigate button that opens https://www.google.com/maps/dir/?api=1&destination=<URL-encoded address> in a new tab, using only the unlocked address already on that screen. Do not fetch or expose new location data. Never show it for unpaid bookings.
4. The booking card is reservations.tsx. Its existing Navigate link currently builds its destination from slot.lat and slot.lng, which are the approximate coordinates. Change it to use only the unlocked full address already on that screen, and never fall back to approximate coordinates.
Acceptance: unit tests for the storage helpers (corrupt JSON, full storage, duplicates, limit of 5); one e2e test for the chips.
```

## T5. Public map, login only at checkout (CAREFUL: auth)
Why: Chennai's city parking app needed a mobile number, email, address and vehicle details before use, and few people installed it. Let people see prices first.
Facts about this repo (do not change them): anonymous visitors have NO read access to the slots table (all column grants go to signed-in users only), exact coordinates and full addresses are private, and the search-window server function is already public. So public browsing must use a server function, NOT new database policies or grants.
Files allowed: a new server function file (for example src/lib/public-slots.functions.ts and .server.ts), src/routes/ (a new public map route), src/components/ for a small public header, src/routes/auth.tsx (only to honour a "next" parameter), tests/.
Prompt:
```
Task T5. Plan first, then stop and wait for APPROVED. If the plan needs a migration, a new policy or a new column grant, STOP and ask.
Do:
1. A public server function listPublicSlots (service-role client, like the public search) that returns only approved, available, non-archived spaces and ONLY these fields: id, name, approximate area, approximate coordinates (public_lat and public_lng, never lat, lng, full_address or access_instructions), rates, rating, amenity flags, slot type. Rate-limit per caller using the per-caller key from T1. Test that no private field can appear in the response.
2. A public map route that reuses the existing map components and the public search function. Visitors can search and see price pins. Tapping Book or a space that needs account data sends them to /auth with a safe "next" parameter (relative paths only; reject anything that starts with // or contains a scheme).
3. Keep every other route behind the sign-in guard. Do not change RLS, grants, payments, bookings or the slot booking page.
Acceptance: a test that the response schema has no private field; a test that unsafe "next" values are rejected; an e2e test that a signed-out visitor sees pins and is sent to sign-in when they tap Book.
```

## Later tasks (design with  deepseekfirst, do not start them from this file)
- Review the public guard scanner route src/routes/scan.$token.tsx: token strength and expiry, rate limiting, what it returns. Send the code to deeseek before launch.
- First-party funnel analytics (search, view, book, pay): needs a migration and a retention decision.
- Tamil interface: a small dictionary approach first, translations reviewed by a native speaker.
- Marker clustering and area-based loading: only after roughly 200 listings; needs a server change.
- Honest drive and walk times from the Routes API for the top 3 to 5 results: check Google's caching terms and the cost first.
- Phone OTP sign-in: needs an SMS provider.

## After every task, send deepseek
git --no-pager diff --stat, the three command outputs, and the diffs of any server, auth or SQL files. Do not merge before that review.

# Nexus — Agent Guide

Nexus is a software marketplace with a Next.js App Router frontend. Client code reads Firestore through the Firebase Web SDK; server-only code in `src/lib/server/` uses the Admin SDK for payments and fulfillment. The active gateway (Razorpay or Stripe) comes from `settings/payment`.

## Setup and checks

- Use npm only; `package-lock.json` is the sole lockfile, so never add pnpm or yarn lockfiles. CI pins Node 24.12.0 to satisfy the locked Firebase packages' Node `>=24.12.0` engine requirement. Keep the CI and Vercel production runtimes on Node 24.x with an installed version of at least 24.12.0.
- Copy `.env.example` to `.env.local`; it is the application configuration template, not an exhaustive list (`scripts/restore-catalogue.mts` also uses `NEXUS_API_URL`). `FIREBASE_SERVICE_ACCOUNT` is required by Admin-SDK-backed routes and admin authentication (`getDb()` throws when unset). Run Nexus on port 3001: `npm run dev -- -p 3001` (SaaSWaitlist uses 3000).
- `firebase-tools` is not a project dependency; install it globally for the emulator and Firestore deploy.
- The Vercel CLI is intentionally not a project dependency: its builder/CLI tree introduced transitive advisories. Production deploys use the existing GitHub-to-Vercel integration; use the Vercel dashboard for deployment and environment inspection. If a separately installed CLI is needed, review its current advisory status and keep it outside this repository's dependency tree; `vercel env add` does not overwrite an existing variable unless `--force` is supplied.
- Gateway readiness is code-defined: Razorpay requires `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `NEXT_PUBLIC_RAZORPAY_KEY_ID`; Stripe requires `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
- CI runs this order on Node 24.12.0: `npm ci` -> `npm run lint` -> `npx tsc --noEmit` -> `npm test` -> `npm run build`. Run the same order before pushing.
- Focused Vitest: `npm test -- src/lib/currency.test.ts`; one case: `npm test -- src/lib/currency.test.ts -t "isFreeProduct"`.
- `DOCUMENTATION.md` is historical and conflicts with current rules/payment code. Prefer source, config, scripts, and this file.

## Shared Firebase and SaaSWaitlist

- Nexus and SaaSWaitlist share Firebase project `company-24267`. `firestore.rules` covers both apps, and a deploy replaces the whole file. It must retain Nexus `products`, `content`, `settings`, `contacts`, `orders`, `licenses` and SaaSWaitlist `projects`, `waitlist`, `taxonomy`, `requests`; keep `~/Development/SaaSWaitlist/firestore.rules` byte-identical before deploy.
- `isAdmin()` is a cross-app contract: its email list is the union of both apps' admins and must match `NEXT_PUBLIC_ADMIN_EMAILS` in both repos. Do not hard-code an admin identity into sync code.
- SaaSWaitlist's browser calls its same-origin `/api/nexus/products` proxy; that server proxy forwards the signed-in admin's bearer token to Nexus. `POST /api/products` accepts canonical and legacy aliases. The companion sends `live` only for `active` projects and maps non-numeric pricing to `price: 0`, so `isFreeProduct()` must suppress checkout.
- `src/lib/cors.ts` protects direct browser calls; the current companion sync uses its server proxy. A missing origin is browser-blocked even though the API may return 200, looking like an empty result; extend previews via `ALLOWED_ORIGINS`.
- `/api/products` hides drafts, `downloadUrl`, and `repoUrl`, but Firestore rules allow anonymous reads of every product document. The API projection is not a confidentiality boundary; split or tighten product data before protecting paid fields, without breaking the companion app.
- `userProfiles` and `users` are orphaned legacy collections. The catch-all deny is intentional; do not add rules for them.

## Rules and live operations

- `npm run test:rules` runs the local Auth+Firestore emulator suite for both apps; it is not in CI. Run it after every rules edit and before every deploy.
- Treat `npm run verify:rules:live`, `npm run verify:writes`, `npm run verify:state`, and `npm run verify:cleanup` as live-mutating operations, not read-only checks: they create/delete probe data and adjust waitlist counters. Cleanup is best-effort, `verify:state` deletes IDs containing `probe`, and `verify:rules:live` probes behavior rather than comparing rules text.
- `scripts/restore-catalogue.mts` mutates the live catalogue and settings; `scripts/mint-admin-token.mjs` writes a bearer token to a file. Use both only for their intended recovery/auth flows.
- Deploy manually with `firebase deploy --only firestore`; `.firebaserc` targets `company-24267`.
- If editing the rules harness, keep the `.cjs` entrypoint because `firebase emulators:exec` loads CommonJS. Emulator REST `PATCH` replaces documents, so resend the full document for a partial update.

## Architecture and authorization

- `src/app` is flat and page components are mostly `"use client"`; `@/*` aliases `src/*`. Never import `firebase-admin` into client code.
- `src/lib/firebase.ts` uses placeholder env defaults so CI can build without secrets; do not add bare `process.env.X!` client reads.
- Admin-protected API routes expect `Authorization: Bearer <Firebase ID token>`. `src/lib/server/verifyIdToken.ts` validates the token and exposes `emailVerified`; `src/lib/server/adminAuth.ts` separately applies the admin allowlist and returns 503 when it is empty. Client `isAdminEmail()` is only a legacy UI check. Do not reintroduce `firebase-admin/auth` in route handlers (recorded ESM/Turbopack failure). Preserve the one-hour JWKS cache, `kid`-miss refetch, and `AbortSignal.timeout`.
- `orders` and `licenses` deny browser writes and non-admin direct reads. `/api/orders` is admin-only; `/api/licenses` requires a verified signed-in user and scopes to the token email; `/api/orders/lookup` is intentionally unauthenticated and email-only (rate-limited), so it can enumerate orders for a known email and is a privacy boundary.

## Payments — non-negotiable

- Never trust a client amount. Razorpay accepts `productId`; Stripe accepts `productId`, currency, and customer/display metadata, but no amount. The server loads `products/{id}`, applies server FX (`src/lib/server/currency.ts`), and ignores client amount. Only `live`, positive-price products may be purchased.
- Verification recomputes the amount from the product's current price and current server FX. Changing either between checkout creation and verification can reject a legitimate payment; the current flow does not persist a server-issued quote.
- `/api/razorpay` and `/api/stripe` enforce `settings/payment` server-side and return 503 for a non-active gateway. `/admin/settings` may switch only after `/api/admin/gateway-health` reports the target configured.
- Verify/webhook routes recompute the expected amount. Razorpay verification must confirm capture, order id, and amount, and read `productId` from `order.notes.productId` (the receipt is truncated).
- `src/lib/server/fulfill.ts` issues orders/licenses in a Firestore transaction with deterministic IDs derived from gateway + order id. Deterministic IDs prevent duplicate order/license documents and purchase increments, but the current replay path can rotate an existing license key because the initial order omits `licenseKey`; preserve the existing key and add replay/concurrency tests before treating fulfillment as idempotent. Browser code must not write financial collections.
- Checkout processors return `"ok" | "error" | "fallback"`; `handleCheckout` retries the other gateway once on `"fallback"`. Processors must not call each other.

## Other contracts

- Client data helpers cache products/CMS/orders for five minutes and payment settings for 30 seconds; writes clear the relevant cache. `MOCK_PRODUCTS` is intentionally empty, so an unreachable API yields an empty catalogue.
- `vercel.json` schedules `/api/github/sync-all` at `0 2 * * *`, but Vercel Cron Jobs send GET while the route currently exports only POST, so the schedule cannot invoke it. Export a secret-protected GET (and optionally retain POST) before relying on nightly sync. `CRON_SECRET` is mandatory and the route must fail closed. Sync preserves manual fields through `mergeSyncedWithManual`.
- Vitest does not cover payment creation, verification, webhook fulfillment/idempotency, contact submission, order lookup, licenses, or admin authorization. Add focused tests when changing those paths.
- `.opencode/skills/ui-ux-pro-max` is an optional local-only, untracked UI/UX skill; do not assume it exists in other clones. Theme tokens are shared between `src/app/globals.css` and `tailwind.config.ts`.
- Root smooth scrolling uses Lenis 1.3.31 through the client component `src/components/SmoothScroll.tsx`, mounted by `src/app/layout.tsx`. It creates core Lenis directly and owns an explicit requestAnimationFrame lifecycle; cleanup must cancel the pending frame and call `lenis.destroy()`. Retain native CSS `scroll-behavior: smooth` for programmatic/anchor scrolling, preserve `respectReducedMotion: true` and the reduced-motion CSS override, and mark nested independently scrollable containers (currently the admin product modal body) with `data-lenis-prevent`.
- Development-only origin handling in `next.config.ts` sets `allowedDevOrigins` from `127.0.0.1`, active IPv4 interface addresses, and optional comma-separated `ALLOWED_DEV_ORIGINS` entries. This permits local cross-origin dev/HMR requests (including `/_next/hmr`); it does not change production routing, CORS, authentication, or security.
- The homepage theme-dependent inline styles use a hydration-safe `useSyncExternalStore` snapshot: server snapshot false, client snapshot true, and `dark = themeMounted ? resolvedTheme !== "light" : true`. Preserve this to avoid server/hydration markup disagreement.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

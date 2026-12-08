# TripSplit — Collaborative Multi-Stop Trip Planner & Fair Expense Settlement

Built for the **GDG IIT Patna × Hack2Skill PromptWars Hackathon**.

- **Live Deployed App:** https://trip-split-psi-eight.vercel.app
- **GitHub Repository:** https://github.com/Prasanthsundaralingam/TripSplit

**TripSplit** is a real-time, multi-user collaborative group trip planner and deterministic expense settlement web application. Friends can plan multi-stop journeys with per-leg travel modes, join mid-trip or leave early without unfair charges, track shared and up-front fixed expenses in exact integer-paise arithmetic, and settle debts in the provably minimum number of transactions.

---

## 1. Core Features (Section 4 Compliance)

### 4.1 Trip & Group Management
- **Instant Trip Creation:** Name, origin, destination, start/end dates, base currency (`INR`, `USD`, `EUR`, `GBP`, `JPY`, `AED`, `SGD`, `THB`), optional group budget, and optional profile photo/avatar.
- **Zero-Friction Collaboration:** Invite friends via a **6-character Join Code**, **shareable `/join/[CODE]` URL**, or **scannable QR code** (with automatic LAN IP override for local Wi-Fi phone scanning) — no email-verification login wall blocking evaluators.
- **Late Joiners, Retrospective Join Dates & Early Leavers:** Exact `joined_at` and `left_at` timestamps are recorded in PostgreSQL. Friends joining via an invite link get their current timestamp recorded automatically, or can optionally pick their **actual earlier join date & time** (bounded within `[trip.start_date, trip.end_date]`) if they received the invite link late. Members marked left/inactive from any given date & time are automatically excluded from subsequent expenses.
- **Up-Front Active Identity & Presence:** The signed-in user's avatar, display name, and role badge (`Admin` / `Member`) are always visible in the top header (tap to edit name, photo, or UPI ID anytime), alongside live green online presence indicators visible to both Admins and Members.
- **Role-Based Access Control:** Enforced in PostgreSQL (`SECURITY DEFINER` RPCs + Row-Level Security) for **Trip Admin** vs. **Member**, with last-admin demotion protection.
- **Live Multi-User Sync & Human Activity Feed:** Supabase Realtime WebSocket invalidation + Presence + natural-language collaboration feed (e.g., *"Neha updated their profile (UPI ID)"*, *"Aman updated trip settings (dates)"*).

### 4.2 Multi-Stop Route Planning
- **Unlimited Intermediate Stops:** Insert a new stop **between any two existing stops**, prepend a new origin, append stops, edit details, or reorder at any time.
- **Per-Leg Travel Modes:** Every consecutive journey supports **Car/Cab, Bus, Train, Flight, Bike/Two-Wheeler, Walking**, plus Ferry and Other.
- **Stop Metadata & Trip-Date Guardrails:** Planned arrival/departure date & time (strictly validated within `[trip.start_date, trip.end_date]` in both UI and SQL), automatic stay-duration calculation, stop notes, and journey notes (e.g., train/flight number).

### 4.3 Deterministic Expense Tracking
- **Pure Money Engine (`lib/settlement.ts`):** 100% deterministic TypeScript module with **zero I/O, zero `Date.now()`, zero `Math.random()`, and zero floating-point money math**.
- **Exact Time-of-Day (`occurred_at`) & All-Day Modes:** Expenses support both an exact time (`HH:MM` in the trip's timezone) and an optional **All-day** toggle. When a time is set, `joined_at <= occurred_at < left_at` is enforced to the minute (e.g., someone who left at 6:00 AM on Dec 7 is automatically excluded from a 9:00 AM expense on Dec 7).
- **Trip-Date Guardrails & Exited-Member Missed-Expense UX:** Expenses after `trip.end_date` are blocked; expenses before `trip.start_date` are allowed only when **Up-Front / Fixed Booking** is ticked. An exited member who remembers a forgotten expense from earlier in the trip can still log it — the modal automatically defaults to their active window before `left_at`.
- **Split Methods:** **Equal** (across everyone active at that date/time or selected subset), **Exact amounts**, plus bonus **Percentage (%)** and **Shares (1x, 2x…)**.
- **Up-Front / Fixed Bookings:** Dedicated `Fixed Cost` mode for hotel bookings, cabs, rentals, and tickets shared among a committed payer list.
- **Exact Rounding Guarantee:** Integer minor-unit (paisa/cent) arithmetic + Largest-Remainder (`BigInt` Hamilton method) guarantees $\sum \text{shares} \equiv \text{expense total}$ on every possible split (e.g., ₹100 ÷ 3 → ₹33.34 + ₹33.33 + ₹33.33).

### 4.4 Live Running Balances
- Per-member running net balance (`Paid − Consumed + Sent − Received`), interactive **Balance Timeline Slider** ("at any point in the trip"), and expandable **"Why this amount?"** line-by-line expense audit.

### 4.5 End-of-Trip Analysis & Minimized Settlement
- Trip closure lock (Admin can close/reopen; closing automatically opens the End-of-Trip Report).
- Total trip cost, **Daily Group Spend** (`Total ÷ Trip Days`) with personal consumed share highlight, and per-person Paid vs. Consumed summary table (no misleading naive `Total ÷ Headcount` average when late joiners are present).
- **Interactive Charts (Recharts):**
  1. Category-wise spend breakdown (Donut chart + % breakdown)
  2. Day-wise spending trend (Bar chart across trip days)
  3. Paid Out-of-Pocket vs. Actual Consumed Share comparison chart
- **Minimized Debt Simplification:** Exact zero-sum-subset bitmask DP ($k \le 16$) with greedy min-cash-flow fallback cancels circular debts ($A \to B \to C \to A$) and minimizes transfer count.

---

## 2. Section 5 Edge Cases & Automated Test Coverage

All 9 Section 5 edge cases are verified by **62 automated tests** (including **6,000+ randomized `fast-check` property-test runs**) in `tests/`:

| Section 5 Edge Case | How TripSplit Handles It | Verified In |
|---|---|---|
| **Person joins mid-trip** | `eligibilityOf()` compares expense date & exact time against `joined_at` in trip timezone; auto-excludes unless Admin sets `includeOverride = true` | `tests/settlement.unit.test.ts` |
| **Person leaves early** | `left_at` timestamp auto-excludes member from all expenses after exit (down to exact minute on the exit day, e.g., 6:00 AM exit vs. 9:00 AM expense) | `tests/settlement.unit.test.ts` |
| **Expense split among subset** | `'selected'` scope allocates strictly across chosen eligible participants; non-participants have ₹0 effect | `tests/settlement.unit.test.ts` |
| **Same person pays & is in split** | `net = paid − consumed`; payer's own share is part of `consumed` and never owed to themselves (`from !== to` invariant) | `tests/settlement.unit.test.ts` & `property.test.ts` |
| **Amounts that don't divide evenly** | Integer paise `floor(total / n)` + remainder `r` distributed 1 paisa each (payer first, then join order); $\sum \equiv \text{total}$ | `tests/settlement.unit.test.ts` & `property.test.ts` |
| **Circular debts ($A \to B \to C \to A$)** | Computed from net balances, so pure cycles cancel to **0 transfers** and partial cycles collapse to minimal transfers | `tests/settlement.unit.test.ts` |
| **Two people editing at the same time** | Row `version` trigger + `PT409 VERSION_CONFLICT` RPC check + side-by-side **Conflict Resolution Dialog**; route mutations serialized via `SELECT … FOR UPDATE` | `supabase/schema.sql` & `ConflictModal.tsx` |
| **New stop added between two stops** | Intent-based `add_stop(trip_id, after_stop_id)` shifts trailing stops atomically, inherits split leg mode, and broadcasts via Realtime | `supabase/schema.sql` & `route/page.tsx` |
| **Travel mode changed between stops** | Stored on destination stop (`stops.leg_mode`), recalculated with Haversine ETA, saved via `update_stop`, and synced live | `supabase/schema.sql` & `route/page.tsx` |

---

## 3. Extra / Bonus Features Implemented (Section 6)

*(All extra features below are live on the deployed site:)*
1. **1-Click Rajasthan Demo Sandbox (Guided + Completed Modes) & Live Persona Role Switcher:** Evaluators can launch an isolated pre-Day-3 trip with an auto-ticking evaluation checklist, or load the completed Day-6 trip, and switch live between Aman (Admin), Riya, Karan, and Neha.
2. **Interactive OpenStreetMap / Leaflet Route Visualizer:** Free, API-key-free route map with numbered stop pins and per-mode styled polylines + offline Indian city coordinate gazetteer fallback.
3. **Deterministic Travel Distance & Duration Estimator:** Haversine great-circle distance × per-mode detour factor & speed (`lib/travel.ts`) suggests realistic travel times for every leg without LLM dependency.
4. **Live Collaborator Presence, Custom Profile Photos & Editing Indicators:** Upload custom profile photos (client-side 128×128 WebP/JPEG compression) or choose travel icon presets; shows green online indicators for both Admins and Members and live `"Riya is editing..."` banners via Supabase Realtime Presence.
5. **Balance As-Of Day Timeline Slider & "Why This Amount?" Ledger:** Scrub from Day 1 to Final Day to inspect running balances at any point in the trip, and expand any member to verify every expense line item and exclusion reason.
6. **Visible Copyable UPI IDs, UPI Deep-Links & Scannable UPI QR Settlement:** Displays every member's UPI handle visibly across Overview, Settings, Balances, and Final Report with 1-click **Copy UPI**, standard `upi://pay` deep-links, scannable QR codes pre-filled with the exact settlement amount in INR, and **Mark Paid** recording.
7. **1-Click WhatsApp Settlement Summary & Audit-Ready CSV Export:** Copy formatted WhatsApp text or download an RFC-4180 CSV (protected against formula injection) showing every member's exact share column per expense.
8. **AI / Curated Destination Guide per Stop:** Suggests places to visit, local food, and group travel tips via Gemini (`gemini-2.0-flash`) with seamless curated fallback when `GEMINI_API_KEY` is omitted or rate-limited.
9. **Percentage (%) & Shares (1x, 2x…) Split Types + Group Budget Progress Tracker + Soft-Delete Undo Toasts.**

---

## 4. How the Late-Joiner & Settlement Math Works

### Late-Joiner & Early-Leaver Eligibility
- Every member has `joined_at` (`timestamptz`) and optional `left_at` (`timestamptz`).
- Every trip has an IANA `timeZone` (default `Asia/Kolkata`).
- For **date-only expenses** (`occurredOn = 'YYYY-MM-DD'`), a member is eligible iff they were active at any moment of that local calendar day:
  $$\text{localDate}(\text{joined\_at}) \le \text{occurredOn} \le \text{localDate}(\text{left\_at} - 1\text{ ms})$$
  Thus, when **Neha joins on Day 4**, she is automatically excluded from Day 1–3 expenses and automatically included in Day 4 expenses — unless a Trip Admin explicitly toggles `includeOverride = true`.
- For **timestamped expenses** (`occurredAt`), exact instants are compared: $\text{joined\_at} \le \text{occurredAt} < \text{left\_at}$.

### Worked Illustrative Example (Section 9 Numbers)
- **Hotel (Day 1, Fixed ₹9,000, paid by Aman, split Aman/Riya/Karan):** ₹3,000 each (Neha: ₹0).
- **Dinner (Day 2, ₹2,400, paid by Riya, everyone active):** ₹800 each for Aman/Riya/Karan (Neha: ₹0 — joined Day 4).
- **Scooter (Day 4, ₹1,200, paid by Karan, everyone active):** ₹300 each for Aman/Riya/Karan/Neha.
- **Net Balances:**
  - Aman: Paid ₹9,000 − Consumed ₹4,100 = **+₹4,900**
  - Riya: Paid ₹2,400 − Consumed ₹4,100 = **−₹1,700**
  - Karan: Paid ₹1,200 − Consumed ₹4,100 = **−₹2,900**
  - Neha: Paid ₹0 − Consumed ₹300 = **−₹300**
  - Invariant check: $+4900 - 1700 - 2900 - 300 = 0$.
- **Minimized Settlement (3 transfers):** Riya → Aman ₹1,700; Karan → Aman ₹2,900; Neha → Aman ₹300.

### Optimal Debt Simplification Algorithm
Given $k$ members with non-zero net balances summing to $0$, the minimum number of transfers is $k - m$, where $m$ is the maximum number of disjoint zero-sum subsets. For $k \le 16$, `simplifyDebts()` solves this **exactly** via an $O(2^k \cdot k)$ bitmask dynamic program and settles each zero-sum partition greedily; for larger groups ($k > 16$), it falls back to deterministic greedy min-cash-flow ($\le k - 1$ transfers).

---

## 5. Tech Stack & Declared Open-Source Libraries (Section 10)

- **Framework:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4
- **Backend & Realtime Sync:** Supabase (PostgreSQL, Row-Level Security, `SECURITY DEFINER` RPCs, Supabase Realtime & Presence, Anonymous Auth)
- **Charts & Maps:** `recharts` (analytics charts), `leaflet` + `react-leaflet` + OpenStreetMap tiles & Nominatim geocoding
- **Utilities & UI Icons:** `lucide-react`, `sonner` (toast notifications), `qrcode` (invite & UPI QR generation), `clsx`, `tailwind-merge`, `zod`
- **Testing:** `vitest` + `fast-check` (property-based testing)

---

## 6. Local Setup Instructions

1. **Clone & Install Dependencies**
   ```bash
   git clone https://github.com/Prasanthsundaralingam/TripSplit.git
   cd TripSplit
   npm install
   ```

2. **Configure Supabase**
   - Create a free project at [supabase.com](https://supabase.com).
   - Enable **Authentication → Providers → Anonymous Sign-Ins** (and raise the Anonymous sign-in rate limit under **Authentication → Rate Limits** for shared event Wi-Fi).
   - Open **SQL Editor → New Query**, paste the full contents of [`supabase/schema.sql`](./supabase/schema.sql), and click **Run**.
   - *(Upgrading an existing V1 database? Paste and run [`supabase/patch_v2.sql`](./supabase/patch_v2.sql) once in SQL Editor to add `avatar_url`, custom join timestamps, and server-side trip-date bounds without wiping existing trips.)*

3. **Environment Variables**
   Copy `.env.example` to `.env.local` and fill in your keys:
   ```bash
   cp .env.example .env.local
   ```

   | Variable | Required | Description |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | **Yes** | Your Supabase project URL (`https://<ref>.supabase.co`) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Yes** | Your Supabase publishable / `anon` key (protected by RLS + RPC checks) |
   | `NEXT_PUBLIC_APP_URL` | Recommended | Public base URL used for invite links (e.g. `http://localhost:3000` or your Vercel URL) |
   | `NOMINATIM_CONTACT_EMAIL` | Recommended | Contact header for OSM Nominatim geocoding policy |
   | `GEMINI_API_KEY` | Optional | Free Google AI Studio key for Gemini stop travel/food guides (falls back gracefully if omitted) |

4. **Run Tests & Start Dev Server (Desktop + Mobile Wi-Fi Ready)**
   ```bash
   npm test
   npm run dev
   ```
   - On your computer: open `http://localhost:3000`.
   - On your phone (same Wi-Fi): `npm run dev` binds `-H 0.0.0.0` and automatically allowlists your PC's LAN IPv4 in `next.config.ts`. Open the `Network: http://192.168.x.x:3000` URL printed in the terminal (or type your PC's IP in the Invite Modal to generate a phone-scannable LAN QR code). Once deployed to **Vercel**, the HTTPS URL works universally on any phone over 4G/5G/Wi-Fi.

# TripSplit — Collaborative Multi-Stop Trip Planner & Fair Expense Settlement

Built for the **GDG IIT Patna × Hack2Skill PromptWars Hackathon**.

- **Live Deployed App:** https://trip-split-psi-eight.vercel.app
- **GitHub Repository:** https://github.com/Prasanthsundaralingam/TripSplit
- **2-Min Demo Video (Google Drive):** https://drive.google.com/file/d/1Hf5X3jiXWag3QfhXZVtiIPctLn3_2wkk/view?usp=drivesdk

**TripSplit** is a real-time, multi-user collaborative group trip planner and deterministic expense settlement web application. Friends can plan multi-stop journeys with per-leg travel modes, join mid-trip or leave early without unfair charges, track shared and up-front fixed expenses in exact integer-paise arithmetic, and settle debts in the provably minimum number of transactions.

> **Evaluator Note — Pre-Filled Demo Trip (Section 8.1 Recommendation):**
> As recommended in Section 8 (Deliverable #1) of the Problem Statement, the landing page features a **1-Click Pre-Filled Rajasthan Demo Trip** card (*Instant Evaluator Sandbox* — offering both **Guided Mid-Trip Mode** and **Completed Day-6 Report Mode** with a live persona role switcher) right alongside the production **Create / Join a Trip** flow on the left card. Real groups start from **Create a New Trip** or **Join with Invite Code**, while evaluators can test either flow immediately with zero login friction.

---

## Project Overview, Vertical, Approach & Assumptions

- **Chosen Vertical & Target Persona:** **Collaborative Group Travel Planning & Smart FinTech Expense Settlement** (`TripSplit` — built for friend groups, student trips, and Trip Admins managing multi-stop itineraries with dynamic member join/leave windows).
- **Approach & Core Logic:**
  1. **Strict Separation of Pure Money Math vs. I/O:** All currency parsing, time-window eligibility (`joined_at <= occurred_at < left_at`), equal/exact/percent/shares allocation (`BigInt` Largest-Remainder Hamilton rounding), running net balance calculation, and exact bitmask-DP debt simplification ($O(2^k \cdot k)$ zero-sum subset partitioning) live in a pure, deterministic TypeScript engine (`lib/settlement.ts`) with zero floats and zero side effects — mirrored by PostgreSQL `SECURITY DEFINER` RPC guards.
  2. **Context-Aware Dynamic Decision Making:** The app automatically adapts split eligibility by date and exact minute in the trip's IANA timezone, locks up-front fixed bookings against accidental late-joiner dilution, defaults forgotten-expense timestamps to an exited member's active window, estimates multi-mode travel distances/ETAs via Haversine detour factors, and resolves concurrent edits via row-version optimistic locking (`PT409 VERSION_CONFLICT`).
- **How the Solution Works (End-to-End Flow):**
  1. **Create & Invite:** Admin creates a trip (origin, destination, dates, currency, optional budget) and shares a 6-char Join Code, link, or QR code (zero email login wall via persistent Supabase Anonymous Auth).
  2. **Plan Multi-Stop Routes:** Any member can insert intermediate stops mid-journey, reorder stops, pick per-leg travel modes (train, cab, bus, flight, bike, walk, ferry), view live polylines on OpenStreetMap, and open AI/curated stop food & sightseeing guides.
  3. **Track Fair Expenses:** Members log fixed or day-to-day expenses; late joiners and early leavers are automatically excluded outside their active window unless an Admin explicitly overrides.
  4. **Analyze & Settle Minimally:** Live running balances update over Supabase Realtime WebSockets (with a day-by-day timeline slider and line-item audit ledger). Closing the trip generates category/day/paid-vs-consumed Recharts visualizations, copyable UPI handles + scannable INR UPI QR codes, WhatsApp summaries, CSV exports, and the provably minimum number of settlement transfers.
- **Key Assumptions Made:**
  1. All expenses within a single trip are recorded in that trip's chosen base currency (`INR`, `USD`, `EUR`, `GBP`, `JPY`, `AED`, `SGD`, or `THB`) using exact integer minor units (paise/cents).
  2. For frictionless collaboration without an email/OTP wall, member sessions persist per browser via Supabase Anonymous Auth; claimed profiles are locked to the joining device to prevent link-based impersonation (with a 1-click Admin **Unlink Device** control in Settings for cross-device migration).
  3. When an expense specifies an exact time (`HH:MM`), eligibility is evaluated to the minute (`joined_at <= occurred_at < left_at`); when marked **All-day**, any member active during that calendar day in the trip's timezone is eligible.
  4. When optional external APIs (`GEMINI_API_KEY` or OSM Nominatim) are omitted or rate-limited, the app degrades gracefully to built-in curated destination guides and an offline city coordinate gazetteer so core workflows never break.

---

## 1. Core Features (Section 4 Compliance)

### 4.1 Trip & Group Management
- **Instant Trip Creation:** Name, origin, destination, start/end dates, base currency (`INR`, `USD`, `EUR`, `GBP`, `JPY`, `AED`, `SGD`, `THB`), optional group budget, and optional profile photo/avatar.
- **Zero-Friction Collaboration:** Invite friends via a **6-character Join Code**, **shareable `/join/[CODE]` URL**, or **scannable QR code** (with automatic LAN IP override for local Wi-Fi phone scanning) — no email-verification login wall blocking evaluators.
- **Session Persistence & Cross-Device Identity Protection:**
  - *Same browser/device:* Closing and reopening the tab or `/join/[CODE]` link automatically restores the user's exact member profile via persistent Supabase Anonymous Auth (`localStorage`) and **Your Recent Trips** (never creating duplicate members).
  - *Cross-device (e.g., Phone → Laptop):* Once claimed, a member's profile is locked to their device session so another person opening the shared group invite link cannot impersonate them or alter their UPI ID. To move a profile to a new device (e.g., from Phone to Laptop), the **Trip Admin** clicks **Settings → Unlink Device**, allowing the member to tap **`"That's me →"`** on `/join/[CODE]` on their new device with 100% of their expenses, balances, and history preserved.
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

## 3. Extra / Bonus Features Implemented (Section 6 Highlights)

> **All 14 bonus features below are live on https://trip-split-psi-eight.vercel.app and verified end-to-end:**

| # | Extra Feature | What It Adds Beyond Core Requirements | Where to Try It Live |
|---|---|---|---|
| **1** | **1-Click Rajasthan Demo Sandbox (Guided + Completed) & Live Persona Switcher** | Seeds an isolated live trip per click with an auto-ticking 5-step evaluator checklist and 1-click role switching (`Aman` Admin, `Riya`, `Karan`, `Neha`) | Home → **Start Guided Demo** & top header role dropdown |
| **2** | **Real-Time WebSocket Sync, Online Green Bubbles & `"Member is editing…"` Banners** | Live Supabase Realtime + Presence shows online status dots for both Admins & Members and live `"Nila is editing the route"` collaboration banners | Open same trip in 2 tabs / laptop + phone |
| **3** | **Custom Profile Picture Upload & Travel Icon Presets** | Client-side 128×128 WebP/JPEG square-crop compressor (zero external storage setup) + 6 travel avatar presets | Top-bar user chip, `/join/[code]`, or **Settings** |
| **4** | **Minute-Accurate Time-of-Day (`occurred_at`) Rules & Retrospective Actual Join Date** | Enforces `joined_at <= occurred_at < left_at` to the exact minute (e.g. 6:00 AM exit vs. 9:00 AM expense) with an **All-day** toggle, smart active-window defaults for exited members logging missed expenses, and an optional *"Joined earlier?"* date/time picker on invite links | **Expenses → Add Expense** & `/join/[code]` |
| **5** | **Interactive OpenStreetMap / Leaflet Multi-Mode Route Map + Offline Gazetteer** | Numbered stop pins, travel-mode-styled polylines, auto-fitting bounds, and offline Indian city coordinate fallback | **Route** tab |
| **6** | **Deterministic Travel Distance & Duration Estimator (`lib/travel.ts`)** | Haversine great-circle distance × per-mode detour factor & speed estimates km and travel time for every leg without LLM dependency | **Route** leg connectors |
| **7** | **AI / Curated Destination Sightseeing & Local Food Guide (`/api/suggest`)** | Per-stop places to visit, must-try local food, and group tips via Google Gemini (`gemini-2.0-flash`) with instant curated fallback | **Route → ✨ Guide** on any stop |
| **8** | **Visible Copyable UPI Handles, `upi://pay` Deep-Links & Scannable UPI Payment QR** | Shows payee UPI IDs across Overview, Settings, Balances & Report with 1-click **Copy UPI**, exact-paisa scannable UPI QR codes, mobile UPI app launch, and **Mark Paid** settlement tracking | **Balances → UPI / QR** & **Mark Paid** |
| **9** | **Balance Timeline Day-Slider & `"Why This Amount?"` Per-Expense Audit Ledger** | Scrub to any day of the trip to inspect historical running balances, and expand any member to audit `paid − share = net` and exclusion reasons line by line | **Balances** tab |
| **10** | **Exact Optimal Debt Simplification (Bitmask DP)** | Exact $O(2^k \cdot k)$ zero-sum-subset dynamic program ($k \le 16$, greedy fallback for $k > 16$) guarantees the theoretical minimum transfer count and cancels circular debts ($A \to B \to C \to A$) | **Balances** & **Report** |
| **11** | **1-Click WhatsApp Settlement Summary & Formula-Safe Audit CSV Export** | Formatted WhatsApp share text + downloadable RFC-4180 CSV (protected against formula injection) with per-member share columns | **Report → Copy WhatsApp / Export CSV** |
| **12** | **Percentage (`%`) & Shares (`1x, 2x…`) Splits + 8 Currencies** | Extends Equal & Exact splits with basis-point Percentage and weighted Shares across `INR`, `USD`, `EUR`, `GBP`, `JPY`, `AED`, `SGD`, `THB` using `BigInt` Largest-Remainder rounding | **Expenses → Add Expense** |
| **13** | **Concurrent-Edit Optimistic Locking & Side-by-Side Conflict Resolution Modal** | PostgreSQL row `version` triggers (`PT409 VERSION_CONFLICT`) open a comparison dialog (*Keep Theirs* vs. *Overwrite Mine*) instead of silently losing simultaneous edits | Simultaneous edit in 2 tabs |
| **14** | **Group Budget Progress Bar, Trip-Date Guardrails, QR Invite Links & Undo Toasts** | Visual budget burn bar on Overview, strict UI + SQL `[start_date, end_date]` stop/expense validation, scannable Invite QR codes, and 1-click **Undo** on deleted stops/expenses | **Overview**, **Invite**, **Route**, **Expenses** |

---

## 4. Live Application Screenshots

### Overview — Live Online Presence, Custom Profile Photos, Editing Banner & Collaboration Feed
![TripSplit Overview with Live Presence and Activity Feed](./Screenshots/1.%20Homepage%20with%20active%20status%20of%20members.png)

### Late-Joiner Line-by-Line Audit Proof ("Why This Amount?") & Debt Simplification (11 → 5 Payments)
![Late Joiner Excluded Proof and Debt Simplification](./Screenshots/6.%20Late%20Joiner.png)

### Early-Leaver Fairness, Multi-Mode 5-Stop Route, Budget Progress & Copyable UPI Handle
![Early Leaver Fairness, Budget Tracker and Visible Copyable UPI ID](./Screenshots/7.%20Early%20leaver.png)

### Multi-Stop Route Planner — Interactive OpenStreetMap, Mid-Route Stop Insertion & Per-Leg Modes
![Multi-Stop Route Planner and OpenStreetMap](./Screenshots/3.%20Multi%20route.png)

### Deterministic Shared Expense Modal — Time-of-Day Eligibility & 4 Split Modes
![Add Shared Expense Modal with Time-of-Day and Integer-Paisa Guarantee](./Screenshots/2.%20Add%20expense.png)

### End-of-Trip Analysis & Minimized Debt Settlement Report
![End-of-Trip Analysis Charts and Minimized Settlement](./Screenshots/4.%20Dashboard.png)

---

## 5. How the Late-Joiner & Settlement Math Works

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

## 6. Tech Stack & Declared Open-Source Libraries (Section 10)

- **Framework:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4
- **Backend & Realtime Sync:** Supabase (PostgreSQL, Row-Level Security, `SECURITY DEFINER` RPCs, Supabase Realtime & Presence, Anonymous Auth)
- **Charts & Maps:** `recharts` (analytics charts), `leaflet` + `react-leaflet` + OpenStreetMap tiles & Nominatim geocoding
- **Utilities & UI Icons:** `lucide-react`, `sonner` (toast notifications), `qrcode` (invite & UPI QR generation), `clsx`, `tailwind-merge`, `zod`
- **Testing:** `vitest` + `fast-check` (property-based testing)

---

## 7. Local Setup Instructions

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

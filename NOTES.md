# NomMigo — Project Notes

**Last verified against live DB / workflow exports: 2026-07-18**

## What This Is

NomMigo ("Nom" + "amigo") is an AI-powered food companion app: meal logging, nutrition tracking, AI chat, menu scanning, social feed, and group "Food DNA" for deciding where to eat with friends.

**Stack:** Vite + React + TypeScript + Tailwind CSS · Supabase (project `vvfefrmedmbqljqwgsuy`, still named "Digital Food Twin") · n8n Cloud (`exponentmarketing.app.n8n.cloud`) for all AI/backend logic · Deployed on Vercel.

**Rebrand status:** Frontend is rebranded to NomMigo (index.html title/OG tags done). Everything infrastructure-side still says "Digital Food Twin": the repo folder, the Supabase project name, the n8n parent workflow name, and `package.json` (still `vite-react-typescript-starter`). Backend was intentionally untouched during the reskin.

**Design system:** `design/DESIGN.md` is the single source of truth for colors/typography/components — read it before any visual change. Key tokens: Signature #FF6B6B, Accent #FFA62B, Background #FFFAF5, Surface #FFF0E5, Text #1A1A2E, Success #4ECDC4. Plus Jakarta Sans only. No circular progress rings, no 1px borders, no gray shadows, no sharp corners.

## Architecture (do not modify casually)

- Data hooks: `src/hooks/`
- Routes: `src/routes/`
- Shared UI: `src/components/ui/`
- Supabase client: `src/lib/`
- n8n webhook URLs: `src/config/api.ts` — chat (`/webhook/chat`), nutrition estimate (`/webhook/estimate-nutrition`), scanner (UUID webhook)

## n8n Workflow Architecture

Parent workflow **Food Twin Chat** (id `yfreVgfO3v4edGgH`): Webhook → AI Agent (OpenAI Chat Model, "OpenAi account" credential, Simple Memory) → Respond to Webhook. The agent calls **4 tools**, each a separate sub-workflow invoked via `toolWorkflow` nodes **by workflow ID** (renaming a tool workflow is safe; deleting/recreating one breaks the parent until the ID is re-linked):

| Tool | Workflow ID | Data source |
|---|---|---|
| Tool - Find Restaurants | `jXfFYO4pUtW4t5KF` | Google Places v1 searchText (no Supabase) |
| Tool - Get Daily Nutrition | `ZecyT6CoFo883i3c` | Supabase (`meal_logs`); trigger takes `user_id` (migrated from device_id) |
| Tool - Get Group Food DNA | `z3nG7EyWN3wQ9ozg` | Supabase; takes `user_id` + `friend_names` (names-input rebuild, resolves UUIDs internally). Old `covntvo2jufHt1CU` = "(OLD - broken HTTP)", unreferenced, safe to delete |
| Tool - Find Friends by Name | `aBnKquRFZaLH842o` | Supabase (`user_friends`, `user_public_profiles`) |
| Tool - Get Optimal Restaurants | `GDdG6cdLe3HPOjt4` | Ranking engine: internally calls Group DNA (`z3nG7EyWN3wQ9ozg`) + Google Places; cascade w/ keyword-level constraint elimination |

Local exports live in `n8n-workflows/` (Group DNA fixed 2026-07-13; Find Friends 2026-07-17). Separate webhook workflows exist for nutrition estimation and menu scanning.

**Credential:** every Supabase node in the tool workflows uses the **"Supabase account"** credential, which holds the **service_role key and therefore bypasses RLS entirely**. This is deliberate — it's the precondition that made the July RLS cleanup safe (documented in the migration itself). Any new n8n workflow touching these tables must use the same credential, or it will silently read zero rows.

> Note 2026-07-19: full live n8n access now works via the `n8n-api` MCP server (n8n public REST API, key in `Claude Code Projects\.mcp.json` — expires per key settings; never commit that file). The built-in n8n MCP server (`/mcp-server/http`) only sees workflows explicitly opted in via workflow Settings, which is why it returned zero results for months. Table above verified against the LIVE instance 2026-07-19.

## Known Debt: Dual Profile System (unresolved)

Two parallel representations of a user's food profile exist:

1. **Legacy:** JSONB columns on `user_profiles` (`core_profile`, `taste_profile`, `dislikes`, plus `device_id` from the pre-auth localStorage era)
2. **Normalized "Food DNA" tables:** `user_cuisine_preferences`, `user_dietary_constraints`, `user_flavor_profile`, `user_food_dislikes`

`src/contexts/ProfileContext.tsx` reads the Food DNA tables first and **falls back to the JSONB columns when Food DNA is absent**. The Group Food DNA n8n tool reads both. Nothing migrates legacy JSONB into the normalized tables. Flagged as known debt — do not "clean up" one side without a migration plan.

## RLS State (verified live 2026-07-18)

**Migration `20260717231502_drop_legacy_permissive_policies_and_fix_dining_events`** (July 17) did three things:

1. `meal_logs`: dropped wide-open legacy policies — "Allow public access to meal_logs", "Enable insert for public", "Enable read for public"
2. `user_profiles`: dropped "Allow public access for MVP" and the inert `auth.uid() = id` policies (view/update/insert "own profile" — inert because ownership is `user_id`, not `id`)
3. `dining_events`: recreated "Users can view own dining events" to fix a self-comparison bug so participants (not just creators) can see events

**Current policy state:** all user-owned tables are owner-scoped via `auth.uid()`. `meal_logs` and `user_profiles` carry duplicate-but-equivalent policy pairs (one set on role `authenticated`, one on `public`) — harmless, could be consolidated. `user_public_profiles` is readable by any authenticated user (by design, for friend search).

**5 tables still have RLS disabled** (fully open through the anon key):

- `scans` (has an orphaned "Enable insert for everyone" policy that does nothing while RLS is off)
- `restaurants`
- `menu_items`
- `generic_menu_items`
- `nutrition_contributions`

The last four are shared/reference data so exposure is low-stakes, but they're writable by anyone with the anon key. Enabling RLS with public-read policies is an open item.

## Scanner Structured Output (deployed 2026-07-21)

The menu scanner (workflow `HcQsl1GTRyyyJAhW`) emits a dual payload on image scans: `output` (human markdown, unchanged) + `menu_analysis` (schema v1: restaurant read from menu header, per-dish `allergen_tags` with `contains`/`likely`/`possible` levels + mandatory evidence strings, dietary flags, coverage report). Stored whole in `scans.ai_response` (old rows are plain strings — handle both). Scans with a known restaurant name auto-populate `restaurant_menu_items` (deduped by unique index, service_role, post-response so it never delays the user).

**LAYER 1 CONTRACT (non-negotiable):** `menu_analysis: null` = "couldn't analyze reliably" → allergy analysis must REFUSE and tell the user to confirm with the server. The markdown prose is NEVER a fallback source for safety decisions. Tag vocabulary (12): shellfish, fish, gluten, dairy, egg, peanut, tree_nut, soy, sesame, pork, beef, alcohol — same normalized terms as the restaurant engine's constraint map. No "safe" tag exists by design; absence of tags ≠ safety.

## Open Items

- **Supabase Phase 2 for Tech Review** — next phase of the Technician Review App's Supabase build (separate project `yhjhnkdqpzzsloaduize`)
- ~~Enable RLS on the 5 open tables~~ — DONE 2026-07-21, migration `enable_rls_on_remaining_tables`: scans locked to service_role (orphaned public-insert policy dropped first), reference tables public-read, nutrition_contributions owner-scoped. Advisor flag cleared; smoke-tested (service_role writes OK, anon blocked).
- **Advisor follow-ups (lower severity):** `popular_menu_items` view is SECURITY DEFINER (advisor ERROR — bypasses caller RLS; low practical risk since menu tables are public-read, but should be converted to security_invoker); several functions have mutable search_path (WARN).
- **Ranking engine** — restaurant/menu ranking based on Food DNA; not built yet
- **API-Ninjas key leak + rotation** — the key is hardcoded in the Smart Nutrition Estimate HTTP node and sits in plaintext in `n8n-workflows/Tool - Smart Nutrition Estimate (1).json` and `(cache-writeback).json` in the repo (same leak class as a committed service_role key). Also: that key returned **"Invalid API Key"** when tested 2026-07-18 — either it was already rotated (live workflow may hold a newer one) or the miss path has been silently AI-only for months. Move to an n8n credential, rotate, and update the workflow.
- **Cache write-back: import + test** — built 2026-07-18 in `n8n-workflows/Tool - Smart Nutrition Estimate (cache-writeback).json`, not yet imported to n8n. Adds: Normalize Name node (shared normalization for read + write), Should Cache? gate (calories 0–5000, source `combined`/`api-ninjas` only — AI-only and defaults never cached), Insert Cache Row (onError: continue, dedup via existing UNIQUE constraint on `name_normalized`), terminal Return Estimate node (response always comes from Cross-Reference & Merge, never the insert). Insert-only, first-write-wins, `generic_menu_items` only — no touch on `nutrition_contributions`. Test plan: estimate a novel dish → confirm one row written → repeat same dish → confirm served from cache → confirm a failed write doesn't break the estimate.

## Test Users

| Username | Person | UUID |
|---|---|---|
| `wayne_w` | Wayne Willingham | `26507b7e-b2f3-4bbd-b78d-eeb1f79a95c8` |
| `arieslash` | Tamarah "Tam" Quarles | `d7be3ea9-2fa6-45a6-93d1-d9a072f4515d` |

A third, older profile also exists: `wayne_willingham` (`1a933c87-2b41-45ca-81df-7f6a546cb595`) — likely a duplicate Wayne account; don't confuse it with `wayne_w` when testing.

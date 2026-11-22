# 05 - Workspace Settings UI (`/settings`) & Trial Meter

Status: resolved

## Goal
Provide a dedicated `/settings` page where users view their Discord profile, track their `X / 10` free cloud trial listings, switch between `Cloud Trial (direct_api)` and `Local Subscription Worker (cli_queue)`, and generate/revoke scoped Workspace Worker Tokens.

## Tasks
1. Add `Settings` link to `src/app/(app)/_components/nav-links.tsx`.
2. Create `src/app/(app)/settings/page.tsx` and client component:
   - **Discord Profile Card:** Displays `discord_username` and `discord_avatar_url` from `user_profiles`.
   - **Cloud Trial Meter:** Progress bar showing `trial_listings_used / trial_listings_limit` (default `10`).
   - **Execution Mode Switcher:** Toggle between `direct_api` (Cloud Trial) and `cli_queue` (My Local Claude / Antigravity).
   - **Worker Token Manager:** Generate new `els_wk_...` token (shown once on creation), list/revoke active tokens, and copy-paste 1-line terminal command:
     `npx tsx src/cli/worker.ts --api-url=https://... --token=els_wk_...`
3. Add API routes `GET/POST /api/workspaces/[workspaceId]/worker-tokens` and `DELETE /api/workspaces/[workspaceId]/worker-tokens/[tokenId]`.

## Acceptance Criteria
- Owners can switch modes and generate/revoke worker tokens from `/settings`.
- Token secret is displayed only once upon creation and never stored in plaintext.

## Answer
Implemented `/settings` UI, navigation link, and Worker Token API routes on `feat/ticket-05`:
- Added `Settings` navigation item to `src/app/(app)/_components/nav-links.tsx`.
- Added `GET`/`POST /api/workspaces/[workspaceId]/worker-tokens` and `DELETE /api/workspaces/[workspaceId]/worker-tokens/[tokenId]` backed by `getApiAuthContext` and `worker-token-service`.
- Created `src/app/(app)/settings/page.tsx` and `src/app/(app)/settings/settings-client.tsx` with Account & Discord Profile, Cloud Trial Meter, AI Execution Mode Switcher (`setCopywritingModeAction`), and Local Worker Token manager with one-time `rawToken` reveal and copyable CLI command.
- Added unit tests in `tests/unit/worker-tokens-route.test.ts`.

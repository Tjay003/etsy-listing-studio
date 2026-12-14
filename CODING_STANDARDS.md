# Coding Standards (Review Reference)

Read during `/code-review`. Keep rules concise and judgement-based; mechanical syntax/types belong in ESLint and `tsc`.

## 1. Auth & `service_role` Boundary
- Any non-session token resolved in [`src/lib/api-auth.ts`](src/lib/api-auth.ts) that returns a `SUPABASE_SERVICE_ROLE_KEY` client must require an explicit route opt-in flag (e.g. `{ allowWorkerToken: true }`). Never grant `service_role` access to general workspace routes by default.

## 2. Design System Status Tokens
- Use only the semantic status color pairs defined in [`src/app/tokens.css`](src/app/tokens.css) (`bg-ok-bg text-ok-fg`, `bg-warn-bg text-warn-fg`, `bg-info-bg text-info-fg`, `bg-danger-bg text-danger-fg`). Do not invent ad-hoc classes like `bg-err-bg`.

## 3. Postgres `SECURITY DEFINER` RPCs
- Every `SECURITY DEFINER` function must set `search_path = public`.
- **Tenant-scoped RPCs** must enforce tenant membership (`public.is_workspace_member(...)` or `public.is_workspace_owner(...)`) and `revoke execute ... from public, anon`.
- **Credit-granting & admin RPCs** (such as `admin_adjust_credits` and `topup_credits`) must require `auth.role() = 'service_role'` and `revoke execute ... from public, anon, authenticated` (granting only to `service_role`).

## 4. Built-Artifact Lifecycle
- Any new per-product built table (`listing_drafts`, `jobs`, `scene_prompt_packs`, `scene_variants`) must be wired into `resetBuiltRecords`, `hasBuiltRecords`, Catalog status badges, and Studio rail state syncing.

## 5. Validator Pattern Precision
- Banned-phrase regexes in `BUYER_COPY_BANNED_PATTERNS` (`src/lib/domain/contracts.ts`) must be context-anchored so legitimate buyer-facing specs (e.g., `"tools not provided"`) are not falsely rejected. Pair every new pattern with both a positive (allowed) and negative (blocked) assertion in `tests/unit/contracts.test.ts`.

## 6. Journeys Follow the UI
- When a change alters a role, label or visible text, search `.claude/skills/verify-etsy-studio/scripts/journeys` for the old one and update it in the same change.

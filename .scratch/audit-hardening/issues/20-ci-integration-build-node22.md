# 20: CI integration tests, build step, Node 22

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** CI
**Estimated Effort:** Low–Medium

## Problem
`.github/workflows/ci.yml` runs lint, typecheck, `extension:check` and `test:unit` only. The 11 files in `tests/integration/` (RLS, credit wallet, scene and export routes) never run in CI, and nothing runs `next build`, so build-only errors and RLS regressions reach `main`. CI and local use Node 20, which reached end of life in April 2026; `@supabase/supabase-js` already prints a deprecation warning.

## What to do
1. Add an `integration` job: `supabase/setup-cli@v1`, `supabase start` (only the services the tests need: `-x studio,imgproxy,inbucket,edge-runtime,logflare,vector,supavisor`), `supabase db reset`, export the local `NEXT_PUBLIC_SUPABASE_URL` / anon / service keys from `supabase status -o env`, then `pnpm test`.
2. Add `pnpm build` to the `verify` job (with dummy public env vars so the build does not need secrets).
3. Set `node-version: 22` in CI; add `"engines": { "node": ">=22" }` to `package.json`; set Node 22 in Vercel project settings (note it in `MEMORY.md`).
4. Add `pnpm audit --prod --audit-level high` as a non-blocking step for now (blocking after ticket 21).
5. Document the commands in `README.md` ("Run it locally" section: db, dev, worker, extension).

## Files
- `.github/workflows/ci.yml`, `package.json`, `README.md`, `MEMORY.md`

## Acceptance Criteria
- A PR to `main` runs lint, typecheck, unit, integration and build, all green.
- Integration job completes in under 10 minutes.

## Comments
- `ci.yml`: Node 22. `verify` now also runs `pnpm build` (dummy `NEXT_PUBLIC_SUPABASE_*`, checked locally: the build passes with only those) and a non-blocking `pnpm audit --prod --audit-level high` (`continue-on-error`). The new `integration` job (15 min timeout) uses `supabase/setup-cli@v1` pinned to 3.1.0 (same as the devDependency), runs `supabase start -x ...`, `supabase db reset`, exports `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` from `supabase status -o env` to `$GITHUB_ENV` (the names `tests/helpers/setup.ts` reads), then `pnpm test`. Added workflow `concurrency`.
- Deviation: the exclude list uses `mailpit` instead of `inbucket`, because CLI 3.1.0 renamed that container.
- The YAML parses (js-yaml). The workflow hasn't run on GitHub yet (nothing pushed), so the "all green" and "under 10 min" checks still need a real PR run.
- `engines.node >=22` added (local Node 20 only gets a pnpm warning). README "Run it locally" section added. `MEMORY.md` notes Node 22, plus a TODO for the owner to set Node 22.x in the Vercel project settings, which can't be done from the repo.

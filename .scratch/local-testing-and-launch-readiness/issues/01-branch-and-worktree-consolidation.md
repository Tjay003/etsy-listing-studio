# 01: Consolidate Branches & Prune Stale Worktrees

**Parent Spec:** [Local Testing & Launch Readiness Spec](./spec.md)
**Status:** `ready-for-human` (or coordinator after user approval)
**Estimated Effort:** Low (git operations only)

## What to do
- Verify `integration/etsy-fullstack-studio` (`ef02be2`) contains all commits from `subagent-Ticket-07..11`, `subagent-Code-Review-Fixer-self-4c7e5fba`, and `list-installed-skills` (`git branch --no-merged integration/etsy-fullstack-studio` is empty).
- Merge/fast-forward `main` up to `integration/etsy-fullstack-studio` (or coordinate with `EtsyFullStack/design-handoff/` so no untracked files are lost).
- Run `git worktree prune` to clean up the 6 stale `prunable` subagent worktree entries.
- Delete the 7 merged temporary branches (`subagent-Ticket-07..11`, `subagent-Code-Review-Fixer-self-4c7e5fba`, `list-installed-skills`).

## Acceptance Criteria
- [ ] `main` points to the latest tested studio code (not `03fe1a4 Initial commit`).
- [ ] `git worktree list` shows only active worktree(s), zero `prunable` entries.
- [ ] `git branch` is clean with no orphaned `subagent-*` branches.

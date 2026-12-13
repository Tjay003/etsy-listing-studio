# 24 – agy still starts the Operator's own MCP servers inside a sandboxed worker job

**Parent Spec:** ../spec.md (follow-up to ticket 23)
**Blocked by:** none
**Status:** ready-for-agent
**Labels:** security
**Estimated Effort:** S–M

## Problem
The end-to-end proof of ticket 23 on Windows (2026-12-14, evidence: `.verify-evidence/2026-12-13T19-22-38-677Z-sandbox-worker-e2e/jail-*.json`, in the sandbox worktree) showed that, even with the ticket 22 flag set (`--sandbox`, settings `deny mcp(*)`, `command(*)`):

- `agy.exe` started `npx chrome-devtools-mcp@latest --autoConnect` twice per job. The server is configured in the Operator's global `~/.gemini/antigravity-cli/settings.json`, and `--autoConnect` attaches to the Operator's open Chrome.
- agy also ran `powershell -EncodedCommand …` (its own session setup: `$ProgressPreference…; Set-ExecutionPolicy -Scope Process Bypass`).
- No tool call was made or auto-denied; all processes ended with the run.

The deny rule appears to block tool *use*, not server *start*. A started browser-automation server connected to the Operator's real Chrome is unnecessary attack surface for a job that runs on supplier-written text.

## What to do
1. Confirm with agy's docs or flags how to run with NO user MCP servers. Options to test, in order:
   - a flag that disables MCP or user config
   - pointing agy at an empty settings or config dir for the job (env var or `--settings` replacing rather than merging)
   - a per-job `HOME`/`USERPROFILE` or config-dir override to the jail
2. Apply it in `src/lib/cli-sandbox.ts`, so both `src/cli/worker.ts` and the downloadable worker (`src/lib/standalone-worker-script.ts`) get it.
3. Check whether the `powershell -EncodedCommand` start-up is agy-internal and unavoidable. Record the finding.

## Acceptance Criteria
- A real copy job via agy completes, and the worker's process tree during the run contains no `chrome-devtools-mcp` (or any MCP server) process.
- Unit test: the agy spawn plan contains the chosen disable-MCP mechanism.
- The Operator's own agy setup outside the worker still loads their MCP servers, so it is unchanged.
- `## Comments` note with the evidence folder.

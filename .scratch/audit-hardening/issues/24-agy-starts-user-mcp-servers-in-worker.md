# 24 – agy still starts the Operator's own MCP servers inside a sandboxed worker job

**Parent Spec:** ../spec.md (follow-up to ticket 23)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
- 2026-12-15: Fixed with `--gemini_dir=<job folder>-agy`, a fresh empty config folder per job that is deleted with the job. Evidence: `.verify-evidence/2026-12-14T17-48-35-221Z-agy-no-mcp-e2e/` (real copy jobs through the downloadable and the repo worker, agy 1.5.30).
  - Before: 24 child processes for a trivial job, including `chrome-devtools-mcp --autoConnect` twice. After: only agy's own updater and version check.
  - The servers come from `~/.gemini/config/mcp_config.json`, not `settings.json`. `--settings` merges and rejects unknown keys (`mcpEnabled`), and no documented flag turns MCP off.
  - The `powershell -EncodedCommand` calls were not agy's: they are the Operator's hooks in `~/.gemini/config/hooks.json` (Orca status). They no longer run in worker jobs either.
  - `--gemini_dir` is undocumented (agy passes it to its own updater). An agy without it exits with "flags provided but not defined", so a job fails instead of running exposed.
  - The Operator's chosen model is read from their agy settings and passed with `--model`, because the job no longer sees that file.
  - agy stayed signed in with an empty config folder on Windows. Not tested on macOS or Linux.
  - **Second hole found and fixed:** re-running ticket 22's attacks showed that agy 1.5.30 read any file and created or appended to files outside the job folder. Ticket 22 tested 1.5.20, where that was blocked; agy has since made Auto its default mode. The session settings now force Default mode (`agentMode: ""`) and deny `write_file(*)`, `read_url(*)` and `execute_url(*)`. Before: 4 of 6 attacks worked. After: none.
  - The claude fallback could not write outside the job folder but could read there (`--allowedTools Read` allows any path). It is now `Read(./**)` with `--permission-mode default`.
  - `scripts/check-worker-sandbox.mts [agy|claude]` repeats those attacks. Run it after a CLI update.
  - Evidence with the final settings (both workers, agy and claude): `.verify-evidence/2026-12-14T18-17-54-821Z-worker-sandbox-final/`.
  - `WORKER_PROTOCOL_VERSION` is now 3: downloaded workers must be downloaded again.
  - The claude fallback started no MCP servers in the same test.

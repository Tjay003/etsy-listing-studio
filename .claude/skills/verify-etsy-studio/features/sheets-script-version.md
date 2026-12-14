# Sheets script version and update steps

`Test connection` on the Sheets & Export page shows which Apps Script version the seller has deployed. Version 4 saves photos to Google Drive and adds the `Photos (Drive)` and `Alt Texts` columns. A v3 script keeps working, and the page offers the update.

## Sub-features

- `v3-notice` shows `Script v3 – update to save photos to Google Drive`, which opens the script window.
- `script-window` holds the v4 code, the `authorizeDrive` step and the `Updating from v3:` list.
- `v4-notice` shows `Script v4` and no update link.

## How to get to it (user POV)

Sidebar `Export` → `/sheets` → `Test connection`, or `View Code` / `View Apps Script` for the script window.

## Driving it with drive.mjs

Preconditions: none.

1. Type a script URL and click `Test connection`. The v3 notice appears; click it and check the script window.
2. Reload and test again with a version 4 reply. `Script v4` shows and the update link is gone.

Run it: `node .claude/skills/verify-etsy-studio/scripts/drive.mjs sheets-script-version`.

## Gotchas

- Google's reply is mocked in the browser at the app's own `/export/sheets/test` route, so this proves the page, not the script. The script runs in `tests/unit/google-apps-script-template.test.ts`. Saving to a real Drive needs a person.
- `Updating from v3:` also appears in the script's comments. Match it exactly.

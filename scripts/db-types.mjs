// Writes src/lib/database.types.ts from the local database, formatted so a schema change gives a small diff.
//   node scripts/db-types.mjs          write the file
//   node scripts/db-types.mjs --check  exit 1 if the committed file is out of date
import { execSync } from "node:child_process";
import fs from "node:fs";
import { format } from "prettier";

const FILE = "src/lib/database.types.ts";
const raw = execSync("corepack pnpm exec supabase gen types typescript --schema public", {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  maxBuffer: 64 * 1024 * 1024,
});
const next = await format(raw, { parser: "typescript", semi: false });

if (!process.argv.includes("--check")) {
  fs.writeFileSync(FILE, next);
  console.log(`Wrote ${FILE}`);
} else if (fs.readFileSync(FILE, "utf8").replaceAll("\r\n", "\n") !== next) {
  console.error(`${FILE} does not match the local database. Run: corepack pnpm db:migrate:local, then corepack pnpm db:types`);
  process.exit(1);
} else {
  console.log(`${FILE} matches the local database`);
}

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

function readMigrations(): Array<{ file: string; sql: string }> {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  return files.map((file) => ({
    file,
    sql: fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"),
  }));
}

describe("SQL migration security guardrails", () => {
  it("ensures every SECURITY DEFINER function pins search_path = public", () => {
    const migrations = readMigrations();
    const violations: string[] = [];

    for (const { file, sql } of migrations) {
      const fnRegex =
        /create\s+(?:or\s+replace\s+)?function\s+([a-z0-9_.]+)\s*\([\s\S]*?\)\s*returns[\s\S]*?as\s+\$\$/gi;
      let match: RegExpExecArray | null;
      while ((match = fnRegex.exec(sql)) !== null) {
        const header = match[0];
        if (/security\s+definer/i.test(header) && !/set\s+search_path\s*=\s*public/i.test(header)) {
          violations.push(`${file}: ${match[1]}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("revokes credit-granting RPCs (topup_credits, admin_adjust_credits) from authenticated users in the latest migration state", () => {
    const combinedSql = readMigrations()
      .map((m) => m.sql)
      .join("\n");

    for (const fnName of ["admin_adjust_credits", "topup_credits"]) {
      const revokeMatches = [
        ...combinedSql.matchAll(
          new RegExp(
            `revoke\\s+execute\\s+on\\s+function\\s+public\\.${fnName}\\s*\\([^)]*\\)\\s+from\\s+([^;]+);`,
            "gi"
          )
        ),
      ];
      expect(revokeMatches.length).toBeGreaterThan(0);
      const lastRevoke = revokeMatches[revokeMatches.length - 1][1].toLowerCase();
      expect(lastRevoke).toContain("public");
      expect(lastRevoke).toContain("anon");
      expect(lastRevoke).toContain("authenticated");

      const grantMatches = [
        ...combinedSql.matchAll(
          new RegExp(
            `grant\\s+execute\\s+on\\s+function\\s+public\\.${fnName}\\s*\\([^)]*\\)\\s+to\\s+([^;]+);`,
            "gi"
          )
        ),
      ];
      expect(grantMatches.length).toBeGreaterThan(0);
      const lastGrant = grantMatches[grantMatches.length - 1][1].toLowerCase().trim();
      expect(lastGrant).toBe("service_role");
    }
  });
});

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

  it.each([
    "reclaim_stale_jobs",
    "complete_copywriting_job",
    "complete_scene_prompt_job",
    "reserve_credits",
    "settle_reservation",
    "protect_last_shop_profile",
    "try_add_workspace_storage",
    "subtract_workspace_storage",
  ])(
    "locks %s to members/service_role: definer, pinned search_path, revoked from public and anon",
    (fnName) => {
      const combinedSql = readMigrations()
        .map((m) => m.sql)
        .join("\n");

      const header = combinedSql.match(
        new RegExp(
          `create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${fnName}\\s*\\([\\s\\S]*?\\)\\s*returns[\\s\\S]*?as\\s+\\$\\$`,
          "i"
        )
      );
      expect(header).not.toBeNull();
      expect(header![0]).toMatch(/security\s+definer/i);
      expect(header![0]).toMatch(/set\s+search_path\s*=\s*public/i);

      const revokes = [
        ...combinedSql.matchAll(
          new RegExp(
            `revoke\\s+execute\\s+on\\s+function\\s+public\\.${fnName}\\s*\\([^)]*\\)\\s+from\\s+([^;]+);`,
            "gi"
          )
        ),
      ];
      expect(revokes.length).toBeGreaterThan(0);
      const lastRevoke = revokes[revokes.length - 1][1].toLowerCase();
      expect(lastRevoke).toContain("public");
      expect(lastRevoke).toContain("anon");
    }
  );

  it("revokes credit-granting, settling and storage-counter RPCs from authenticated users in the latest migration state", () => {
    const combinedSql = readMigrations()
      .map((m) => m.sql)
      .join("\n");

    // settle_reservation: a member releasing a hold mid-call would skip the charge.
    for (const fnName of [
      "admin_adjust_credits",
      "topup_credits",
      "settle_reservation",
      "try_add_workspace_storage",
      "subtract_workspace_storage",
    ]) {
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

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDirectory = resolve(process.cwd(), "supabase/migrations");
const retiredMigration = readFileSync(
  resolve(migrationsDirectory, "20261117112128_restore_account_ui_language.sql"),
  "utf8",
);
const canonicalMigration = readFileSync(
  resolve(migrationsDirectory, "20261120151353_restore_account_ui_language.sql"),
  "utf8",
);

function stripSqlComments(sql: string) {
  return sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("account locale migration replay", () => {
  it("keeps the earlier version slot but leaves function creation to the canonical restore", () => {
    expect(stripSqlComments(retiredMigration)).not.toMatch(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/i);
    expect(stripSqlComments(canonicalMigration)).toMatch(/CREATE\s+FUNCTION\s+app_private\.get_my_preferred_locale/i);
    expect(stripSqlComments(canonicalMigration)).toMatch(/CREATE\s+FUNCTION\s+app_private\.set_my_preferred_locale/i);
    expect(stripSqlComments(canonicalMigration)).toMatch(/CREATE\s+FUNCTION\s+public\.get_my_preferred_locale/i);
  });
});

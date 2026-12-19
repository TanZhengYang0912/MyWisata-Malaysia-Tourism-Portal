import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// CI guard for the guest boundary (docs/adr/032-guest-access-boundary.md).
// CI has no database, so this reads migration SQL. The runtime proof is
// supabase/tests/anon_access_contract.sql, run against the linked project.

const migrationsDir = resolve(process.cwd(), "supabase/migrations");
const contractPath = resolve(process.cwd(), "supabase/tests/anon_access_contract.sql");
const firstGuardedVersion = "20261219041500";

function markerList(marker: string) {
  const contract = readFileSync(contractPath, "utf8");
  const block = contract.match(new RegExp(`-- ${marker}:start([\\s\\S]*?)-- ${marker}:end`));
  if (!block) throw new Error(`missing ${marker} block in anon_access_contract.sql`);
  return [...block[1].matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((match) => match[1]);
}

const anonReadable = new Set(markerList("anon-readable"));
const anonCallable = new Set(markerList("anon-callable"));

// Splits on ";" outside dollar-quoted bodies and drops line comments.
function statements(sql: string) {
  const text = sql.replace(/--[^\n]*/g, "");
  const result: string[] = [];
  let current = "";
  let dollarTag: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const tag = text.slice(index).match(/^\$[a-zA-Z_]*\$/)?.[0];
    if (tag && (dollarTag === null || dollarTag === tag)) {
      dollarTag = dollarTag === null ? tag : null;
      current += tag;
      index += tag.length - 1;
      continue;
    }
    if (text[index] === ";" && dollarTag === null) {
      if (current.trim()) result.push(current.trim().replace(/\s+/g, " "));
      current = "";
      continue;
    }
    current += text[index];
  }
  if (current.trim()) result.push(current.trim().replace(/\s+/g, " "));
  return result;
}

function roleList(text: string) {
  return text.split(",").map((role) => role.trim().replace(/"/g, "").toLowerCase()).filter(Boolean);
}

function policyRoles(statement: string) {
  // Drop the policy name first: a quoted name may itself contain "to".
  const header = statement
    .replace(/^(?:CREATE|ALTER) POLICY\s+(?:"(?:[^"]|"")*"|\S+)/i, "")
    .split(/\bUSING\b|\bWITH CHECK\b/i)[0];
  const match = header.match(/\bTO\s+(.+)$/i);
  return match ? roleList(match[1]) : null;
}

function relationName(target: string) {
  const match = target.trim().match(/^(?:TABLE\s+)?(?:"?([a-z_][a-z0-9_]*)"?\.)?"?([a-z_][a-z0-9_]*)"?/i);
  return match ? { schema: (match[1] ?? "public").toLowerCase(), name: match[2].toLowerCase() } : null;
}

// SQL keywords and built-ins that may precede "(" in a guest policy.
const guestSafeCalls = new Set([
  "all", "and", "any", "as", "cast", "check", "coalesce", "exists", "in", "lower", "not", "now", "nullif", "or",
  "select", "upper", "using", "where",
]);

// Anon must be able to execute every function its policy names, or the whole read fails.
function closedCalls(statement: string) {
  const text = statement.replace(/'(?:[^']|'')*'/g, "''").replace(/"/g, "");
  return [...text.matchAll(/(?:\b([a-z_]\w*)\.)?\b([a-z_]\w*)\s*\(/gi)]
    .filter(([, schema, name]) => {
      const call = name.toLowerCase();
      if (schema) return schema.toLowerCase() !== "public" || !anonCallable.has(call);
      return !guestSafeCalls.has(call) && !anonCallable.has(call);
    })
    .map(([, schema, name]) => (schema ? `${schema}.${name}` : name));
}

function violations(sql: string) {
  const found: string[] = [];
  for (const statement of statements(sql)) {
    // DO bodies may build SQL from strings, so any guest grant or policy there is refused.
    if (/^DO\b/i.test(statement)) {
      if (/\b(?:GRANT|POLICY)\b[^;]*\bTO\b[^;]*\b(?:anon|public)\b(?!\.)/i.test(statement)) {
        found.push(`guest access opened inside a DO block: ${statement}`);
      }
      continue;
    }

    const isCreatePolicy = /^CREATE POLICY\b/i.test(statement);
    const isAlterPolicy = /^ALTER POLICY\b/i.test(statement);

    if (isCreatePolicy || isAlterPolicy) {
      const roles = policyRoles(statement);
      if (isCreatePolicy && roles === null) found.push(`policy without TO: ${statement}`);
      if (roles?.includes("public")) found.push(`policy TO public: ${statement}`);
      if (roles?.includes("anon")) {
        if (/has_staff_permission|app_private\.|auth\.uid/i.test(statement)) {
          found.push(`guest policy checks a signed-in identity: ${statement}`);
        }
        for (const call of closedCalls(statement)) {
          found.push(`guest policy calls ${call}, which is not anon-callable: ${statement}`);
        }
        for (const match of statement.matchAll(/\b(?:FROM|JOIN)\s+((?:"?[a-z_][a-z0-9_]*"?\.)?"?[a-z_][a-z0-9_]*"?)/gi)) {
          const relation = relationName(match[1]);
          if (!relation || relation.schema !== "public" || !anonReadable.has(relation.name)) {
            found.push(`guest policy reads a private relation ${match[1]}: ${statement}`);
          }
        }
      }
      continue;
    }

    if (/^ALTER DEFAULT PRIVILEGES\b.*\bGRANT\b.*\bTO\b.*\b(anon|public)\b/i.test(statement)) {
      found.push(`default privileges open to guests: ${statement}`);
      continue;
    }

    const grant = statement.match(/^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+(.+?)(?:\s+WITH GRANT OPTION)?(?:\s+GRANTED BY\s+\S+)?$/i);
    if (!grant) continue;
    const [, , target, grantees] = grant;
    const roles = roleList(grantees);
    const toGuest = roles.includes("anon") || roles.includes("public");

    if (/^ALL TABLES IN SCHEMA\b/i.test(target)) {
      found.push(`schema-wide table grant: ${statement}`);
    } else if (/^ALL (FUNCTIONS|ROUTINES) IN SCHEMA\b/i.test(target)) {
      if (toGuest) found.push(`schema-wide function grant to guests: ${statement}`);
    } else if (/^(FUNCTION|ROUTINE|PROCEDURE)\s/i.test(target)) {
      // Remove argument lists so the commas left separate functions.
      const names = target.replace(/^(FUNCTION|ROUTINE|PROCEDURE)\s+/i, "").replace(/\((?:[^()]|\([^()]*\))*\)/g, "");
      for (const part of names.split(",")) {
        const relation = relationName(part);
        if (toGuest && (!relation || relation.schema !== "public" || !anonCallable.has(relation.name))) {
          found.push(`guest function grant outside anon-callable: ${statement}`);
        }
      }
    } else if (/^(SEQUENCE|SCHEMA|ALL SEQUENCES)\b/i.test(target)) {
      if (toGuest && !/^SCHEMA\b/i.test(target)) found.push(`guest sequence grant: ${statement}`);
    } else if (toGuest) {
      for (const part of target.replace(/^TABLE\s+/i, "").split(",")) {
        const relation = relationName(part);
        if (roles.includes("public") && relation?.schema === "public") {
          found.push(`table grant to PUBLIC: ${statement}`);
        } else if (relation?.schema === "public" && !anonReadable.has(relation.name)) {
          found.push(`guest table grant outside anon-readable: ${statement}`);
        }
      }
    }
  }
  return found;
}

function guardedMigrations() {
  return readdirSync(migrationsDir)
    .filter((file) => /^\d{14}_.+\.sql$/.test(file) && file.slice(0, 14) >= firstGuardedVersion)
    .map((file) => ({ file, sql: readFileSync(resolve(migrationsDir, file), "utf8") }));
}

function violationsIn(rule: RegExp) {
  return guardedMigrations().flatMap(({ file, sql }) =>
    violations(sql).filter((finding) => rule.test(finding)).map((finding) => `${file}: ${finding}`),
  );
}

describe("guest access contract guard", () => {
  it("names a role on every new policy", () => {
    expect(violationsIn(/^policy (without TO|TO public)/)).toEqual([]);
  });

  it("keeps guest policies on public data only", () => {
    expect(violationsIn(/^guest policy/)).toEqual([]);
  });

  it("grants anon only allowlisted tables", () => {
    expect(violationsIn(/table grant|default privileges|sequence grant/)).toEqual([]);
  });

  it("grants anon only allowlisted functions", () => {
    expect(violationsIn(/function grant/)).toEqual([]);
  });

  it("keeps guest access out of DO blocks", () => {
    expect(violationsIn(/^guest access opened inside a DO block/)).toEqual([]);
  });

  it("keeps the allowlists parseable", () => {
    expect(anonReadable.size).toBe(25);
    expect(anonCallable.size).toBe(10);
    expect(anonReadable.has("outlets")).toBe(true);
    expect(anonCallable.has("get_public_promotion_campaigns")).toBe(true);
  });

  it.each([
    "CREATE POLICY x ON public.t FOR SELECT TO public USING (true);",
    "CREATE POLICY x ON public.t FOR SELECT USING (true);",
    "ALTER POLICY x ON public.t TO anon, public;",
    "CREATE POLICY x ON public.outlets FOR SELECT TO anon USING (has_staff_permission(auth.uid(), 'k'));",
    "CREATE POLICY x ON public.outlets FOR SELECT TO anon USING (EXISTS (SELECT 1 FROM outlet_managers m));",
    "CREATE POLICY x ON public.outlets FOR SELECT TO anon USING (EXISTS (SELECT 1 FROM public.vendors v JOIN auth.users u ON u.id = v.owner_id));",
    "GRANT SELECT ON public.orders TO anon;",
    "GRANT SELECT ON TABLE public.places TO PUBLIC;",
    "GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;",
    "GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon;",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon;",
    "GRANT EXECUTE ON FUNCTION public.has_staff_permission(uuid, text) TO anon;",
    "GRANT USAGE ON SEQUENCE public.orders_id_seq TO anon;",
    "GRANT EXECUTE ON FUNCTION public.whoami(), public.has_staff_permission(uuid, text) TO anon;",
    "GRANT SELECT ON public.orders TO anon GRANTED BY postgres;",
    "DO $$ BEGIN GRANT SELECT ON public.orders TO anon; END $$;",
    "DO $$ BEGIN EXECUTE 'GRANT SELECT ON public.orders TO anon'; END $$;",
    "DO $$ BEGIN EXECUTE format('GRANT SELECT ON public.%I TO %I', 'orders', 'anon'); END $$;",
    "DO $$ BEGIN CREATE POLICY x ON public.t FOR SELECT TO public USING (true); END $$;",
    'CREATE POLICY "open to all" ON public.t FOR SELECT USING (true);',
    "CREATE POLICY x ON public.outlets FOR SELECT TO anon USING (status = 'active' OR public.is_admin());",
    "CREATE POLICY x ON public.outlets FOR SELECT TO anon USING (auth.jwt() IS NULL);",
  ])("rejects %s", (sql) => {
    expect(violations(sql)).not.toEqual([]);
  });

  it.each([
    "CREATE POLICY x ON public.outlets FOR SELECT TO anon USING (status = 'active');",
    "CREATE POLICY x ON public.outlet_offers FOR SELECT TO anon USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id));",
    "CREATE POLICY x ON public.orders FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));",
    "GRANT SELECT ON public.places TO anon, authenticated;",
    "GRANT EXECUTE ON FUNCTION public.round_sen(numeric) TO anon;",
    "REVOKE EXECUTE ON FUNCTION public.whoami() FROM PUBLIC, anon;",
    "GRANT EXECUTE ON FUNCTION public.round_sen(numeric), public.match_kb_documents(vector, integer) TO anon;",
    'CREATE POLICY "open to all" ON public.places FOR SELECT TO anon USING (lower(status) IN (\'active\'));',
    "CREATE POLICY x ON public.places FOR SELECT TO anon USING (status = 'is_admin()' AND public.tier_rank(tier) > 0);",
    "DO $$ BEGIN GRANT SELECT ON public.orders TO authenticated; REVOKE ALL ON public.orders FROM anon; END $$;",
    "CREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN GRANT SELECT ON public.orders TO anon; END; $$;",
  ])("allows %s", (sql) => {
    expect(violations(sql)).toEqual([]);
  });
});

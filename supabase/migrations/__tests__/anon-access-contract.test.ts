import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// CI guard for the guest boundary (docs/adr/032-guest-access-boundary.md) and the
// signed-in user boundary (docs/adr/033-member-access-boundary.md).
// CI has no database, so this reads migration SQL. The runtime proofs are
// supabase/tests/anon_access_contract.sql and member_access_contract.sql, run
// against the linked project.

const migrationsDir = resolve(process.cwd(), "supabase/migrations");
const contractPath = resolve(process.cwd(), "supabase/tests/anon_access_contract.sql");
const memberContractPath = resolve(process.cwd(), "supabase/tests/member_access_contract.sql");
const firstGuardedVersion = "20261219041500";

function markerList(marker: string) {
  const contract = readFileSync(contractPath, "utf8");
  const block = contract.match(new RegExp(`-- ${marker}:start([\\s\\S]*?)-- ${marker}:end`));
  if (!block) throw new Error(`missing ${marker} block in anon_access_contract.sql`);
  return [...block[1].matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((match) => match[1]);
}

const anonReadable = new Set(markerList("anon-readable"));
const anonCallable = new Set(markerList("anon-callable"));

// Entries read 'table|PRIVILEGE|columns', with * for a grant on the whole table.
function writeEntry(table: string, privilege: string, columns: string[]) {
  return `${table}|${privilege}|${[...columns].sort().join(",")}`;
}

function memberWritableList() {
  const block = readFileSync(memberContractPath, "utf8").match(/-- member-writable:start([\s\S]*?)-- member-writable:end/);
  if (!block) throw new Error("missing member-writable block in member_access_contract.sql");
  return [...block[1].matchAll(/'([^']+)'/g)].map(([, entry]) => {
    const [table, privilege, columns] = entry.split("|");
    if (!/^[a-z_][a-z0-9_]*$/.test(table) || !/^(INSERT|UPDATE|DELETE)$/.test(privilege) || !columns) {
      throw new Error(`bad member-writable entry: ${entry}`);
    }
    return writeEntry(table, privilege, columns.split(","));
  });
}

const memberWritable = new Set(memberWritableList());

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

// Table privileges other than SELECT that a plain GRANT gives to signed-in users.
function memberWrites(statement: string) {
  const grant = statement.match(/^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+(.+?)(?:\s+WITH GRANT OPTION)?(?:\s+GRANTED BY\s+\S+)?$/i);
  if (!grant || !roleList(grant[3]).includes("authenticated")) return [];
  // Schema-wide table grants are refused for every role by the guest rules above.
  if (/^(?:ALL\s+\w+\s+IN\s+SCHEMA|FUNCTION|ROUTINE|PROCEDURE|SEQUENCE|SCHEMA|TYPE|DOMAIN|LANGUAGE)\s/i.test(grant[2])) return [];
  const privileges = [...grant[1].matchAll(/([a-z]+)(?:\s+PRIVILEGES)?\s*(?:\(([^)]*)\))?/gi)]
    .map(([, privilege, columns]) => ({
      privilege: privilege.toUpperCase(),
      columns: columns ? columns.split(",").map((column) => column.trim().replace(/"/g, "").toLowerCase()) : ["*"],
    }))
    .filter(({ privilege }) => privilege !== "SELECT");
  return grant[2].replace(/^TABLE\s+/i, "").split(",").flatMap((part) => {
    const relation = relationName(part);
    return relation?.schema === "public" ? privileges.map((entry) => ({ table: relation.name, ...entry })) : [];
  });
}

// Signed-in users write only what member-writable records, from close_member_writes on.
function memberWriteViolations(sql: string) {
  const found: string[] = [];
  for (const statement of statements(sql)) {
    if (/^DO\b/i.test(statement)) {
      // SQL built from strings cannot be compared with the list, so any member write grant is refused.
      const opensWrite = statement.split(";").some((part) => {
        const grant = part.match(/\bGRANT\b([\s\S]*)/i)?.[1] ?? "";
        return /\bauthenticated\b/i.test(grant) && /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALL)\b/i.test(grant)
          && !/\bON\s+(?:ALL\s+)?(?:FUNCTIONS?|ROUTINES?|PROCEDURES?|SEQUENCES?|SCHEMA)\b/i.test(grant);
      });
      if (opensWrite) {
        found.push(`member write grant inside a DO block; write it as a plain statement, for example "GRANT INSERT (<columns>) ON public.<table> TO authenticated;": ${statement}`);
      }
      continue;
    }

    if (/^ALTER DEFAULT PRIVILEGES\b.*\bGRANT\b.*\bTO\b.*\bauthenticated\b/i.test(statement)) {
      found.push(`default privileges open to signed-in users; grant the one object instead, for example "GRANT SELECT ON public.<table> TO authenticated;": ${statement}`);
      continue;
    }

    for (const { table, privilege, columns } of memberWrites(statement)) {
      if (memberWritable.has(writeEntry(table, privilege, columns))) continue;
      found.push(
        /^(?:INSERT|UPDATE|DELETE)$/.test(privilege)
          ? `member write on public.${table} is not recorded. Grant only the columns the user's own client writes, then add or replace this line between the member-writable markers in supabase/tests/member_access_contract.sql: '${table}|${privilege}|${columns.join(",")}', from: ${statement}`
          : `members never get ${privilege} on public.${table}; name the single writes instead, for example "GRANT INSERT (<columns>) ON public.${table} TO authenticated;": ${statement}`,
      );
    }
  }
  return found;
}

// New functions start closed to signed-in users, so each file must say who may call them.
function unstatedFunctionAccess(sql: string) {
  const all = statements(sql);
  const stated = new Set(all.flatMap((statement) => {
    const access = statement.match(/^(?:GRANT|REVOKE)\s+.+?\s+ON\s+(?:FUNCTION|ROUTINE|PROCEDURE)\s+(.+)\s+(?:TO|FROM)\s+(.+)$/i);
    if (!access || !/\b(?:authenticated|service_role)\b/i.test(access[2])) return [];
    return access[1].replace(/\((?:[^()]|\([^()]*\))*\)/g, "").split(",").flatMap((part) => {
      const target = relationName(part);
      return target?.schema === "public" ? [target.name] : [];
    });
  }));
  return all.flatMap((statement) => {
    const create = statement.match(/^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([^\s(]+)\s*(\((?:[^()]|\([^()]*\))*\))([\s\S]*)$/i);
    const target = create && relationName(create[1]);
    if (!target || target.schema !== "public" || stated.has(target.name)) return [];
    if (/^\s*RETURNS\s+(?:pg_catalog\.)?trigger\b/i.test(create[3])) return [];
    const signature = `public.${target.name}${create[2].replace(/\s+(?:DEFAULT\s+|:?=\s*)(?:'[^']*'|[^,()']|\([^()]*\))+/gi, "")}`;
    return [`public.${target.name} has no GRANT or REVOKE in this file. New functions start closed to signed-in users. If they call it, add: GRANT EXECUTE ON FUNCTION ${signature} TO authenticated; If only the server calls it, add: REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`];
  });
}

// The version is set when a migration is applied, so each boundary is found by its name.
function versionOf(name: string) {
  const file = readdirSync(migrationsDir).find((entry) => /^\d{14}_/.test(entry) && entry.slice(15) === `${name}.sql`);
  if (!file) throw new Error(`missing migration ${name}.sql`);
  return file.slice(0, 14);
}

function guardedMigrations(firstVersion = firstGuardedVersion) {
  return readdirSync(migrationsDir)
    .filter((file) => /^\d{14}_.+\.sql$/.test(file) && file.slice(0, 14) >= firstVersion)
    .map((file) => ({ file, sql: readFileSync(resolve(migrationsDir, file), "utf8") }));
}

function violationsIn(rule: RegExp) {
  return guardedMigrations().flatMap(({ file, sql }) =>
    violations(sql).filter((finding) => rule.test(finding)).map((finding) => `${file}: ${finding}`),
  );
}

function memberViolationsIn(firstMigration: string, check: (sql: string) => string[]) {
  return guardedMigrations(versionOf(firstMigration)).flatMap(({ file, sql }) =>
    check(sql).map((finding) => `${file}: ${finding}`),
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
    expect(anonReadable.size).toBe(26);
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

describe("signed-in user access contract guard", () => {
  it("records every write opened to signed-in users", () => {
    expect(memberViolationsIn("close_member_writes", memberWriteViolations)).toEqual([]);
  });

  it("states who may call every new public function", () => {
    expect(memberViolationsIn("close_member_access_by_default", unstatedFunctionAccess)).toEqual([]);
  });

  it("grants every recorded write in a migration", () => {
    const granted = new Set(guardedMigrations(versionOf("close_member_writes")).flatMap(({ sql }) =>
      statements(sql).flatMap(memberWrites).map(({ table, privilege, columns }) => writeEntry(table, privilege, columns)),
    ));
    expect([...memberWritable].filter((entry) => !granted.has(entry))).toEqual([]);
  });

  it("keeps the write list parseable", () => {
    expect(memberWritable.size).toBe(25);
    expect(memberWritable.has("notifications|UPDATE|read_at")).toBe(true);
    expect(memberWritable.has("customer_wishlists|DELETE|*")).toBe(true);
  });

  it.each([
    "GRANT UPDATE ON public.users TO authenticated;",
    "GRANT UPDATE (full_name, city, country, updated_at, city_id, country_code, city_source, tier) ON public.users TO authenticated;",
    "GRANT INSERT ON public.orders TO authenticated;",
    "GRANT SELECT, DELETE ON TABLE public.places, public.orders TO anon, authenticated;",
    "GRANT ALL ON public.customer_wishlists TO authenticated;",
    "GRANT ALL PRIVILEGES ON TABLE public.orders TO service_role, authenticated;",
    "DO $$ BEGIN GRANT INSERT, DELETE ON public.customer_wishlists TO authenticated; END $$;",
    "DO $$ BEGIN EXECUTE format('GRANT %s ON public.%I TO %I', 'INSERT', 'orders', 'authenticated'); END $$;",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO authenticated;",
    "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role, authenticated;",
  ])("rejects %s", (sql) => {
    expect(memberWriteViolations(sql)).not.toEqual([]);
  });

  it.each([
    "GRANT UPDATE (city, full_name, country, updated_at, city_id, country_code, city_source) ON public.users TO authenticated;",
    "GRANT INSERT, DELETE ON public.customer_wishlists TO authenticated;",
    "GRANT SELECT (id, status) ON public.orders TO authenticated;",
    "GRANT INSERT, UPDATE ON public.orders TO service_role;",
    "GRANT EXECUTE ON FUNCTION public.round_sen(numeric) TO authenticated;",
    "DO $$ BEGIN GRANT SELECT ON public.orders TO authenticated; REVOKE INSERT ON public.orders FROM authenticated; END $$;",
    "DO $$ BEGIN GRANT ALL ON FUNCTION public.round_sen(numeric) TO authenticated; END $$;",
    "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;",
  ])("allows %s", (sql) => {
    expect(memberWriteViolations(sql)).toEqual([]);
  });

  it.each([
    "CREATE FUNCTION public.f() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;",
    "CREATE OR REPLACE FUNCTION f(a integer DEFAULT 1) RETURNS integer LANGUAGE sql AS $$ SELECT a $$; REVOKE ALL ON FUNCTION public.f(integer) FROM PUBLIC, anon;",
    "CREATE FUNCTION public.f() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$; GRANT EXECUTE ON FUNCTION public.g() TO authenticated;",
  ])("asks for a grant or revoke: %s", (sql) => {
    expect(unstatedFunctionAccess(sql)).not.toEqual([]);
  });

  it.each([
    "CREATE FUNCTION public.f(a uuid, b numeric(12,2)) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$; GRANT EXECUTE ON FUNCTION public.f(uuid, numeric) TO authenticated;",
    "CREATE FUNCTION public.f() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$; REVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon, authenticated;",
    "CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;",
    "CREATE FUNCTION app_private.f() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;",
  ])("accepts: %s", (sql) => {
    expect(unstatedFunctionAccess(sql)).toEqual([]);
  });

  it("prints the exact line to add", () => {
    expect(memberWriteViolations("GRANT UPDATE (tier) ON public.users TO authenticated;")[0]).toContain("'users|UPDATE|tier'");
    expect(unstatedFunctionAccess("CREATE FUNCTION public.f(p_a uuid, p_b text DEFAULT NULL::text, p_c numeric(12,2) = 0) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;")[0])
      .toContain("GRANT EXECUTE ON FUNCTION public.f(p_a uuid, p_b text, p_c numeric(12,2)) TO authenticated;");
  });
});

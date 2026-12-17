import type { SupabaseClient } from "@supabase/supabase-js";

// Test-only Supabase stand-in for the event staff helpers and routes: filters
// seeded rows with eq/is/not.is/in/neq and records every write. Embedded relations
// are returned exactly as seeded.
export type Row = Record<string, unknown>;
export type Write = { table: string; op: "insert" | "update" | "upsert"; values: unknown; filters: Array<[string, string, unknown]> };

export function makeFakeDb(seed: Record<string, Row[]>, options: { failTables?: string[]; failWrites?: string[]; failCode?: string } = {}) {
  const writes: Write[] = [];
  const db = {
    from(table: string) {
      const filters: Array<[string, string, unknown]> = [];
      let op: Write["op"] | null = null;
      let values: unknown = null;
      let max = Infinity;
      let conflictKeys: string[] = [];
      const matches = (row: Row) => filters.every(([kind, column, value]) => {
        if (kind === "eq") return row[column] === value;
        if (kind === "neq") return row[column] !== value;
        if (kind === "is") return (row[column] ?? null) === value;
        if (kind === "not.is") return (row[column] ?? null) !== value;
        if (kind === "in") return (value as unknown[]).includes(row[column]);
        return true;
      });
      const run = () => {
        if (op) {
          writes.push({ table, op, values, filters: [...filters] });
          if (options.failWrites?.includes(table)) return { data: null, error: { message: `${table} write failed`, code: options.failCode ?? "XX000" } };
          if (op === "update") {
            const updated = (seed[table] ?? []).filter(matches);
            updated.forEach((row) => Object.assign(row, values as Row));
            return { data: updated, error: null };
          }
          if (op === "upsert") {
            // ON CONFLICT DO NOTHING: persist new rows, return only those.
            const rows = (Array.isArray(values) ? values : [values]) as Row[];
            const added = rows.filter((row) => !(seed[table] ?? []).some((existing) => conflictKeys.every((key) => existing[key] === row[key])))
              .map((row) => ({ id: `new-${table}-${writes.length}`, ...row }));
            (seed[table] ??= []).push(...added);
            return { data: added, error: null };
          }
          const inserted = (Array.isArray(values) ? values : [values]) as Row[];
          return { data: inserted.map((row) => ({ id: `new-${table}-${writes.length}`, ...row })), error: null };
        }
        if (options.failTables?.includes(table)) return { data: null, error: { message: `${table} read failed` } };
        return { data: (seed[table] ?? []).filter(matches).slice(0, max), error: null };
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select: () => query,
        eq: (column: string, value: unknown) => { filters.push(["eq", column, value]); return query; },
        neq: (column: string, value: unknown) => { filters.push(["neq", column, value]); return query; },
        is: (column: string, value: unknown) => { filters.push(["is", column, value]); return query; },
        not: (column: string, operator: string, value: unknown) => { filters.push([`not.${operator}`, column, value]); return query; },
        in: (column: string, value: unknown[]) => { filters.push(["in", column, value]); return query; },
        order: () => query,
        limit: (count: number) => { max = count; return query; },
        insert: (next: unknown) => { op = "insert"; values = next; return query; },
        update: (next: unknown) => { op = "update"; values = next; return query; },
        upsert: (next: unknown, upsertOptions: { onConflict?: string } = {}) => {
          op = "upsert"; values = next; conflictKeys = (upsertOptions.onConflict ?? "id").split(","); return query;
        },
        maybeSingle: () => {
          const result = run();
          return Promise.resolve({ data: Array.isArray(result.data) ? result.data[0] ?? null : result.data, error: result.error });
        },
        single: () => query.maybeSingle(),
        then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(run()).then(onFulfilled, onRejected),
      };
      return query;
    },
    async rpc(name: string, args: Record<string, unknown> = {}) {
      const failWrite = (table: string) => {
        if (options.failWrites?.includes(table)) {
          return { message: `${table} write failed`, code: options.failCode ?? "XX000" };
        }
        return null;
      };
      if (name === "event_staff_set_member_status") {
        const rows = seed.event_staff_members ?? [];
        const target = rows.find((r) => r.id === args.p_member_id && r.vendor_id === args.p_vendor_id && r.event_location_id === args.p_location_id);
        if (!target) return { data: { outcome: "not_found" }, error: null };
        const canUpdate = args.p_action === "approve"
          ? (target.approved_at ?? null) === null && (target.removed_at ?? null) === null
          : (target.removed_at ?? null) !== null;
        if (!canUpdate) {
          if (target.approved_at && !target.removed_at) return { data: { outcome: "already_active" }, error: null };
          return { data: { outcome: "invalid_state" }, error: null };
        }
        const memberErr = failWrite("event_staff_members");
        const auditErr = failWrite("audit_logs");
        if (memberErr || auditErr) return { data: null, error: memberErr ?? auditErr };
        const patch = args.p_action === "approve"
          ? { approved_at: new Date().toISOString(), approved_by: args.p_actor_id }
          : { removed_at: null, removed_by: null, approved_at: new Date().toISOString(), approved_by: args.p_actor_id };
        Object.assign(target, patch);
        writes.push({ table: "event_staff_members", op: "update", values: patch, filters: [] });
        writes.push({
          table: "audit_logs",
          op: "insert",
          values: {
            actor_id: args.p_actor_id,
            action: args.p_action === "approve" ? "event_staff.approved" : "event_staff.restored",
            entity_type: "event_staff_member",
            entity_id: args.p_member_id,
          },
          filters: [],
        });
        return { data: { outcome: "updated" }, error: null };
      }
      if (name === "event_staff_remove_member") {
        const rows = seed.event_staff_members ?? [];
        const target = rows.find((r) => r.id === args.p_member_id && r.vendor_id === args.p_vendor_id && r.event_location_id === args.p_location_id);
        if (!target) return { data: { outcome: "not_found" }, error: null };
        if ((target.removed_at ?? null) !== null) return { data: { outcome: "already_removed" }, error: null };
        const memberErr = failWrite("event_staff_members");
        const auditErr = failWrite("audit_logs");
        if (memberErr || auditErr) return { data: null, error: memberErr ?? auditErr };
        const patch = { removed_at: new Date().toISOString(), removed_by: args.p_actor_id };
        Object.assign(target, patch);
        writes.push({ table: "event_staff_members", op: "update", values: patch, filters: [] });
        writes.push({
          table: "audit_logs",
          op: "insert",
          values: {
            actor_id: args.p_actor_id,
            action: "event_staff.removed",
            entity_type: "event_staff_member",
            entity_id: args.p_member_id,
          },
          filters: [],
        });
        return { data: { outcome: "removed" }, error: null };
      }
      if (name === "event_staff_join_member") {
        const rows = (seed.event_staff_members ??= []);
        const existing = rows.find((r) => r.vendor_id === args.p_vendor_id && r.event_location_id === args.p_location_id && r.user_id === args.p_user_id);
        if (existing) {
          if (existing.removed_at) return { data: { outcome: "removed" }, error: null };
          return { data: { outcome: existing.approved_at ? "active" : "pending" }, error: null };
        }
        const memberErr = failWrite("event_staff_members");
        const auditErr = failWrite("audit_logs");
        if (memberErr || auditErr) return { data: null, error: memberErr ?? auditErr };
        const id = `new-event_staff_members-${writes.length + 1}`;
        const inserted = {
          id,
          vendor_id: args.p_vendor_id,
          campaign_id: args.p_campaign_id,
          event_location_id: args.p_location_id,
          user_id: args.p_user_id,
          display_name: args.p_display_name,
          joined_via: args.p_link_id,
        };
        rows.push(inserted);
        writes.push({ table: "event_staff_members", op: "upsert", values: inserted, filters: [] });
        writes.push({
          table: "audit_logs",
          op: "insert",
          values: { actor_id: args.p_user_id, action: "event_staff.joined", entity_type: "event_staff_member", entity_id: id },
          filters: [],
        });
        return { data: { outcome: "pending", memberId: id }, error: null };
      }
      if (name === "event_staff_upsert_link") {
        const rows = (seed.event_staff_links ??= []);
        const current = rows.find((r) => r.vendor_id === args.p_vendor_id && r.event_location_id === args.p_location_id && (r.revoked_at ?? null) === null);
        if (current && !args.p_rotate) {
          return { data: { linkId: current.id, created: false }, error: null };
        }
        const linkErr = failWrite("event_staff_links");
        if (linkErr?.code === "23505") {
          const winner = rows.find((r) => r.vendor_id === args.p_vendor_id && r.event_location_id === args.p_location_id && (r.revoked_at ?? null) === null);
          if (winner) return { data: { linkId: winner.id, created: false }, error: null };
        }
        const auditErr = failWrite("audit_logs");
        if (linkErr || auditErr) return { data: null, error: linkErr ?? auditErr };
        if (current) {
          current.revoked_at = new Date().toISOString();
          writes.push({ table: "event_staff_links", op: "update", values: { revoked_at: current.revoked_at }, filters: [] });
        }
        const linkId = `new-event_staff_links-${writes.length + 1}`;
        const inserted = {
          id: linkId,
          vendor_id: args.p_vendor_id,
          campaign_id: args.p_campaign_id,
          event_location_id: args.p_location_id,
          created_by: args.p_user_id,
          revoked_at: null,
        };
        rows.push(inserted);
        writes.push({ table: "event_staff_links", op: "insert", values: inserted, filters: [] });
        writes.push({
          table: "audit_logs",
          op: "insert",
          values: {
            actor_id: args.p_user_id,
            action: current ? "event_staff.link_rotated" : "event_staff.link_created",
            entity_type: "event_staff_link",
            entity_id: linkId,
          },
          filters: [],
        });
        return { data: { linkId, created: true }, error: null };
      }
      return { data: null, error: { message: `Unknown rpc: ${name}` } };
    },
  };
  return { db: db as unknown as SupabaseClient, writes };
}

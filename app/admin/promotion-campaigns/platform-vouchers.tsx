"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { AdminPageHeader } from "@/components/admin/admin-page-shell";
import { useAuth } from "@/components/providers/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatMYR } from "@/lib/i18n/format";
import { malaysiaDateTimeLocalToIso } from "@/lib/datetime/malaysia";
import { platformVoucherCodeError, platformVoucherRequest, type PlatformVoucher } from "@/lib/vouchers/platform";

const endpoint = "/api/admin/platform-vouchers";
type HistoryRow = { actor_id: string; state: string; recorded_at: string; terms: PlatformVoucher };
type Decision = { row: PlatformVoucher; action: "publish" | "pause" | "archive" };
const localTime = (iso?: string) => iso ? new Date(Date.parse(iso) + 28800000).toISOString().slice(0, 16) : "";

export function PlatformVouchers() {
  const { currentUser } = useAuth();
  if (currentUser?.role !== "super_admin") return null;
  return <PlatformVoucherManager key={currentUser.id} />;
}

function PlatformVoucherManager() {
  const { t } = useTranslation("admin");
  const label = (key: string) => t("platformVouchers." + key);
  const [loadedAt, setLoadedAt] = useState(0);
  const [rows, setRows] = useState<PlatformVoucher[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyId, setHistoryId] = useState("");
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<PlatformVoucher | "new" | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [percent, setPercent] = useState(false);
  const [budget, setBudget] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [codeError, setCodeError] = useState("");
  const lock = useRef(false);
  const draft = editing && editing !== "new" ? editing : null;

  async function load(next = 1, id = "", signal?: AbortSignal) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint + "?page=" + next + (id ? "&history=" + id : ""), { cache: "no-store", signal });
      if (!response.ok) throw new Error(label("retry"));
      const { data } = await response.json();
      if (signal?.aborted) return;
      setLoadedAt(Date.now());
      setHistoryId(id);
      if (id) setHistory(data.rows);
      else setRows(data.rows);
      setPage(next);
      setMore(data.more);
    } catch {
      if (!signal?.aborted) setError(label("retry"));
    } finally {
      lock.current = false;
      if (!signal?.aborted) setBusy(false);
    }
  }

  const loadInitial = useEffectEvent((signal: AbortSignal) => { void load(1, "", signal); });
  useEffect(() => {
    const controller = new AbortController();
    // Skip a discarded Strict Mode mount before starting the first request.
    queueMicrotask(() => {
      if (!controller.signal.aborted) loadInitial(controller.signal);
    });
    return () => controller.abort();
  }, []);

  async function save(input: unknown) {
    if (lock.current) return;
    const checked = platformVoucherRequest.safeParse(input);
    if (!checked.success) return setError(label("invalid"));
    lock.current = true;
    setBusy(true);
    setError("");
    let success = false;
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(checked.data) });
      const payload = await response.json();
      if (!response.ok || !payload.data?.id) throw new Error(payload.error?.message ?? label("retry"));
      success = true;
    } catch (e) {
      setError(e instanceof Error ? e.message : label("retry"));
    } finally {
      lock.current = false;
      setBusy(false);
      setDecision(null);
    }
    if (success) {
      setEditing(null);
      await load(checked.data.action === "create" ? 1 : page);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const issue = platformVoucherCodeError(String(data.get("code") ?? ""));
    setCodeError(issue);
    if (issue) {
      setError("");
      event.currentTarget.querySelector<HTMLInputElement>('input[name="code"]')?.focus();
      return;
    }
    const value = Number(data.get("value"));
    const terms = {
      name: data.get("name"), code: data.get("code"), voucher_type: percent ? "percent" : "fixed",
      discount_value: value, platform_cap: percent ? Number(data.get("cap")) : value,
      min_spend: Number(data.get("min")), max_uses: Number(data.get("qty")), per_customer_limit: Number(data.get("limit")),
      valid_from: malaysiaDateTimeLocalToIso(String(data.get("from"))),
      valid_until: malaysiaDateTimeLocalToIso(String(data.get("until"))),
    };
    if (draft && Object.entries(terms).every(([key, value]) => {
      const prev = draft[key as keyof PlatformVoucher];
      return key.startsWith("valid_") ? Date.parse(String(value)) === Date.parse(String(prev)) : value === prev;
    })) return setError(label("unchanged"));
    void save(draft ? { action: "edit", id: draft.id, version: draft.updated_at, terms } : { action: "create", terms });
  }

  function start(row: PlatformVoucher | null) {
    setCodeError("");
    setEditing(row ?? "new");
    setPercent(row?.voucher_type === "percent");
    setBudget(row ? row.platform_cap * row.max_uses : 0);
    setError("");
  }

  function field(key: string, value?: string | number, type = "number", step = "0.01") {
    const invalid = key === "code" && Boolean(codeError);
    return <label className="grid min-w-0 content-start gap-1 text-sm font-medium">{label(key)}
      <Input name={key} required type={type} defaultValue={value}
        min={type === "number" ? 0 : undefined} step={type === "number" ? step : undefined}
        aria-invalid={invalid || undefined} aria-describedby={invalid ? "platform-code-error" : undefined}
        onChange={invalid ? event => setCodeError(platformVoucherCodeError(event.currentTarget.value)) : undefined}
      />
      {invalid && <span id="platform-code-error" role="alert" className="text-xs font-normal text-destructive">{label(codeError)}</span>}
    </label>;
  }

  return (
    <>
      <AdminPageHeader title={label(historyId ? "history" : "title")} actions={(
        <>
          <Button disabled={busy} variant="outline" onClick={() => void load(page, historyId)}>{label("refresh")}</Button>
          {historyId ? <Button disabled={busy} onClick={() => void load()}>{label("back")}</Button> : <Button disabled={busy} onClick={() => start(null)}>{label("new")}</Button>}
        </>
      )} />
      {error && !editing && !decision && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div aria-busy={busy} className="space-y-4">
        {!historyId && !rows.length && !busy && loadedAt > 0 && !error && <p>{label("empty")}</p>}
        {historyId ? history.map((item) => (
          <details key={item.recorded_at} className="break-words border-t py-3 text-sm">
            <summary>{label(item.state)} · {localTime(item.recorded_at).replace("T", " ")} {label("timeZone")} · {item.actor_id}</summary>
            <pre className="whitespace-pre-wrap break-all">{JSON.stringify(item.terms, null, 2)}</pre>
          </details>
        )) : rows.map((row) => {
          const state = row.platform_state;
          const expired = Date.parse(row.valid_until) <= loadedAt;
          const status = state === "published" ? expired ? "expired" : Date.parse(row.valid_from) > loadedAt ? "scheduled" : state : state;
          return (
            <section key={row.id} className="space-y-2 rounded-2xl border border-border bg-card p-5 text-sm">
              <h3 className="break-words text-base font-bold">{row.name} · {row.code} · {label(status)}</h3>
              <p>{row.voucher_type === "percent" ? row.discount_value + "% · " + label("cap") + " " : "RM"}{row.platform_cap} · {label("min")} {row.min_spend} · {label("limit")} {row.per_customer_limit}</p>
              <p>{localTime(row.valid_from).replace("T", " ")} – {localTime(row.valid_until).replace("T", " ")} {label("timeZone")}</p>
              <p>{label("claims")} {row.claims} · {label("used")} {row.uses_count}/{row.max_uses} · {label("held")} {formatMYR(row.held_sen / 100)}</p>
              <p>{label("spent")} {formatMYR(row.spent_sen / 100)} / {formatMYR(row.platform_cap * row.max_uses)}</p>
              <div className="flex flex-wrap gap-2">
                {state === "draft" && <Button disabled={busy} variant="outline" onClick={() => start(row)}>{label("edit")}</Button>}
                {state !== "archived" && !expired && <Button disabled={busy} onClick={() => setDecision({ row, action: state === "published" ? "pause" : "publish" })}>{label(state === "published" ? "pause" : state === "paused" ? "resume" : "publish")}</Button>}
                <Button disabled={busy} variant="outline" onClick={() => void load(1, row.id)}>{label("history")}</Button>
                {state !== "archived" && <Button disabled={busy} variant="ghost" onClick={() => setDecision({ row, action: "archive" })}>{label("archive")}</Button>}
              </div>
            </section>
          );
        })}
        <div className="flex gap-2">
          {page > 1 && <Button disabled={busy} variant="outline" onClick={() => void load(page - 1, historyId)}>{label("back")}</Button>}
          {more && <Button disabled={busy} variant="outline" onClick={() => void load(page + 1, historyId)}>{label("next")}</Button>}
        </div>
      </div>
      <Dialog open={Boolean(editing || decision)} onOpenChange={(value) => {
        if (busy || value) return;
        setEditing(null);
        setDecision(null);
        setError("");
      }}>
        <DialogContent aria-describedby={undefined} className="max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
          <DialogTitle>{label(editing ? draft ? "edit" : "new" : decision?.action ?? "title")}</DialogTitle>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {editing ? (
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} onChange={(event) => {
              const data = new FormData(event.currentTarget);
              setBudget(Number(data.get("qty")) * Number(data.get("type") === "percent" ? data.get("cap") : data.get("value")));
            }}>
              {field("name", draft?.name, "text")}{field("code", draft?.code, "text")}
              <label className="grid gap-1 text-sm font-medium">{label("type")}
                <select className="h-9 rounded-md border bg-card px-3" name="type" value={percent ? "percent" : "fixed"} onChange={(event) => setPercent(event.target.value === "percent")}>
                  <option value="fixed">{label("fixed")}</option><option value="percent">{label("percent")}</option>
                </select>
              </label>
              {field("value", draft?.discount_value)}
              {percent && field("cap", draft?.platform_cap)}
              {field("min", draft?.min_spend ?? 0)}
              {field("qty", draft?.max_uses, "number", "1")}{field("limit", draft?.per_customer_limit ?? 1, "number", "1")}
              {field("from", localTime(draft?.valid_from), "datetime-local")}{field("until", localTime(draft?.valid_until), "datetime-local")}
              <strong className="sm:col-span-2">{label("budget")} · {formatMYR(budget)}</strong>
              <Button type="button" variant="outline" disabled={busy} onClick={() => { setEditing(null); setError(""); }}>{label("cancel")}</Button>
              <Button type="submit" disabled={busy}>{label("save")}</Button>
            </form>
          ) : decision ? (
            <div className="space-y-4">
              <strong>{decision.row.name} · {decision.row.code}</strong>
              <p>{label(decision.action === "publish" ? "lock" : "notice")}</p>
              <p>{label("budget")} · {formatMYR(decision.row.platform_cap * decision.row.max_uses)}</p>
              <div className="flex gap-3">
                <Button disabled={busy} variant="outline" onClick={() => setDecision(null)}>{label("cancel")}</Button>
                <Button disabled={busy} onClick={() => void save({ action: decision.action, id: decision.row.id, version: decision.row.updated_at })}>{label(decision.action)}</Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

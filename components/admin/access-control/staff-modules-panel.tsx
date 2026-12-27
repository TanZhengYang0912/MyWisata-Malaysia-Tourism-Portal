"use client";

import { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ApiEnvelope, MutationReceipt, StaffModuleGroupRecord, StaffModuleRecord, StaffPermissionRecord } from "@/components/admin/access-control/types";
import { errorMessage } from "@/components/admin/access-control/types";
import { AdminConfirmDialog } from "@/components/admin/confirm-dialog";
import { adminFilterControlClassName } from "@/components/admin/filter-bar";
import { Button } from "@/components/ui/button";

type Props = {
  modules: StaffModuleRecord[];
  permissions: StaffPermissionRecord[];
  groups: StaffModuleGroupRecord[];
  onSaved: () => Promise<void>;
  onRequestStepUp?: () => Promise<boolean>;
};

type ModuleForm = {
  id: string | null;
  isSystem: boolean;
  key: string;
  label: string;
  description: string;
  sectionKey: string;
  sectionLabel: string;
  sectionSortOrder: number;
  href: string;
  iconKey: string;
  sortOrder: number;
  permissionKeys: string[];
  groupKey: string | null;
  active: boolean;
  reason: string;
};

const EMPTY_FORM: ModuleForm = {
  id: null,
  isSystem: false,
  key: "",
  label: "",
  description: "",
  sectionKey: "governance",
  sectionLabel: "Governance",
  sectionSortOrder: 20,
  href: "/admin/",
  iconKey: "activity",
  sortOrder: 10,
  permissionKeys: [],
  groupKey: null,
  active: true,
  reason: "",
};

export function StaffModulesPanel({ modules, permissions, groups, onSaved, onRequestStepUp = async () => true }: Props) {
  const { t } = useTranslation("admin");
  const [form, setForm] = useState<ModuleForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<MutationReceipt | null>(null);

  const editingSystem = Boolean(form.id && form.isSystem);
  const groupLocked = editingSystem || Boolean(form.id && groups.find((group) => group.key === form.groupKey)?.isSystem);

  function editModule(staffModule: StaffModuleRecord) {
    setReceipt(null);
    setConfirmOpen(false);
    setForm({
      id: staffModule.id,
      isSystem: staffModule.isSystem,
      key: staffModule.key,
      label: staffModule.label,
      description: staffModule.description ?? "",
      sectionKey: staffModule.sectionKey,
      sectionLabel: staffModule.sectionLabel,
      sectionSortOrder: staffModule.sectionSortOrder,
      href: staffModule.href,
      iconKey: staffModule.iconKey,
      sortOrder: staffModule.sortOrder,
      permissionKeys: [...staffModule.permissionKeys],
      groupKey: staffModule.groupKey,
      active: staffModule.isActive,
      reason: "",
    });
    setError("");
  }

  function togglePermission(key: string, selected: boolean) {
    if (editingSystem) return;
    setForm((current) => ({
      ...current,
      permissionKeys: selected
        ? [...current.permissionKeys, key]
        : current.permissionKeys.filter((permissionKey) => permissionKey !== key),
    }));
  }

  function requestSave() {
    if (editingSystem) {
      setConfirmOpen(true);
      return;
    }
    void save();
  }

  async function save() {
    setSaving(true);
    setError("");
    setReceipt(null);
    try {
      if (!(await onRequestStepUp())) return;
      const editing = Boolean(form.id);
      const response = await fetch(
        editing ? `/api/admin/access-control/staff-modules/${form.id}` : "/api/admin/access-control/staff-modules",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(!editing ? { key: form.key.trim() } : {}),
            label: form.label.trim(),
            description: form.description.trim() || null,
            sectionKey: form.sectionKey.trim(),
            sectionLabel: form.sectionLabel.trim(),
            sectionSortOrder: form.sectionSortOrder,
            href: form.href.trim(),
            iconKey: form.iconKey.trim(),
            sortOrder: form.sortOrder,
            permissionKeys: form.permissionKeys,
            groupKey: form.groupKey,
            ...(editing ? { active: form.active } : {}),
            reason: form.reason.trim(),
          }),
        },
      );
      const body = await response.json() as ApiEnvelope<MutationReceipt>;
      if (!response.ok || !body.data) throw new Error(errorMessage(body, t("accessControl.staffModules.saveError")));
      setConfirmOpen(false);
      setReceipt(body.data);
      setForm(EMPTY_FORM);
      await onSaved();
    } catch (caught) {
      setConfirmOpen(false);
      setError(caught instanceof Error ? caught.message : t("accessControl.staffModules.saveError"));
    } finally {
      setSaving(false);
    }
  }

  const saveDisabled = !form.label.trim() || !form.sectionKey.trim() || !form.sectionLabel.trim()
    || !/^\/admin(?:\/.*)?$/.test(form.href.trim()) || form.reason.trim().length < 10
    || (!form.id && !/^[a-z][a-z0-9_]*$/.test(form.key.trim()));

  const sectionRef = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!form.id) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConfirmOpen(false);
        setForm(EMPTY_FORM);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [form.id]);

  return <section ref={sectionRef} className="scroll-mt-24 rounded-2xl border border-border bg-card p-5">
    <button
      type="button"
      aria-expanded={expanded}
      onClick={() => setExpanded((open) => !open)}
      className="flex w-full items-center justify-between gap-3 text-left"
    >
      <div>
        <h2 className="font-semibold">{t("accessControl.staffModules.title")} ({modules.length})</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("accessControl.staffModules.help")}</p>
      </div>
      <span className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground">
        {t(expanded ? "accessControl.staffModules.collapse" : "accessControl.staffModules.expand")}
      </span>
    </button>
    {expanded && <>
    {form.id && (
      <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={form.label || t("accessControl.staffModules.title")}>
        <button type="button" aria-label={t("accessControl.actions.cancel")} onClick={() => { setConfirmOpen(false); setForm(EMPTY_FORM); }} className="fixed inset-0 bg-black/55" />
        <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <h3 className="truncate font-semibold">{form.label || t("accessControl.staffModules.title")}</h3>
            <button type="button" aria-label={t("accessControl.actions.cancel")} onClick={() => { setConfirmOpen(false); setForm(EMPTY_FORM); }} className="relative z-20 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground">✕</button>
          </div>
          <div className="flex-1 overflow-y-auto p-5">
    {editingSystem && (
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
        <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{t("accessControl.staffModules.systemLockNotice")}</span>
      </div>
    )}
    {receipt && <p role="status" className="mt-3 rounded-xl bg-primary/10 p-3 text-sm text-primary">{receipt.receiptAvailable === false ? t("accessControl.feedback.committedReceiptUnavailable") : t("accessControl.feedback.staffModuleUpdated")}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    <div className="mt-4 grid gap-3 md:grid-cols-3">
      <Field label={t("accessControl.staffModules.key")}><input name="module-key" disabled={Boolean(form.id)} value={form.key} onChange={(event) => setForm({ ...form, key: event.target.value })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.label")}><input name="module-label" value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.href")} lockedLabel={editingSystem ? t("accessControl.staffModules.systemLockedBadge") : undefined}>
        <input name="module-href" disabled={editingSystem} value={form.href} onChange={(event) => setForm({ ...form, href: event.target.value })} className={`${adminFilterControlClassName} w-full disabled:cursor-not-allowed disabled:opacity-60`} />
      </Field>
      <Field label={t("accessControl.staffModules.sectionKey")}><input name="module-section-key" value={form.sectionKey} onChange={(event) => setForm({ ...form, sectionKey: event.target.value })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.sectionLabel")}><input name="module-section-label" value={form.sectionLabel} onChange={(event) => setForm({ ...form, sectionLabel: event.target.value })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.iconKey")}><input name="module-icon-key" value={form.iconKey} onChange={(event) => setForm({ ...form, iconKey: event.target.value })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.sectionOrder")}><input name="module-section-order" type="number" value={form.sectionSortOrder} onChange={(event) => setForm({ ...form, sectionSortOrder: Number(event.target.value) })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.order")}><input name="module-order" type="number" value={form.sortOrder} onChange={(event) => setForm({ ...form, sortOrder: Number(event.target.value) })} className={`${adminFilterControlClassName} w-full`} /></Field>
      <Field label={t("accessControl.staffModules.group")} lockedLabel={groupLocked ? t("accessControl.staffModules.systemLockedBadge") : undefined}>
        <select name="module-group" value={form.groupKey ?? ""} disabled={groupLocked} onChange={(event) => setForm({ ...form, groupKey: event.target.value || null })} className={`${adminFilterControlClassName} w-full disabled:cursor-not-allowed disabled:opacity-60`}><option value="">{t("accessControl.staffModules.noGroup")}</option>{groups.filter((group) => group.isActive && (!group.isSystem || group.key === form.groupKey)).map((group) => <option key={group.key} value={group.key}>{group.name}</option>)}</select>
      </Field>
    </div>
    <Field label={t("accessControl.staffModules.description")}><textarea name="module-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="min-h-20 w-full rounded-xl border border-border bg-background p-3 text-sm" /></Field>
    <fieldset className="mt-4">
      <legend className="flex items-center gap-2 text-sm font-semibold">
        <span>{t("accessControl.staffModules.permissions")}</span>
        {editingSystem && <LockBadge label={t("accessControl.staffModules.systemLockedBadge")} />}
      </legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {permissions.map((permission) => (
          <label key={permission.key} className={`flex gap-2 rounded-lg bg-muted/30 p-2 text-xs ${editingSystem ? "opacity-65" : ""}`}>
            <input type="checkbox" data-module-permission={permission.key} disabled={editingSystem} checked={form.permissionKeys.includes(permission.key)} onChange={(event) => togglePermission(permission.key, event.target.checked)} />
            <span><span className="block">{permission.description ?? permission.key.replace(/[._]/g, " ")}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
    {form.id && (
      <label className={`mt-4 flex items-center gap-2 text-sm ${editingSystem ? "opacity-70" : ""}`}>
        <input name="module-active" type="checkbox" disabled={editingSystem} checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} />
        <span>{t("accessControl.staffModules.active")}</span>
        {editingSystem && <LockBadge label={t("accessControl.staffModules.systemLockedBadge")} />}
      </label>
    )}
    <Field label={t("accessControl.forms.reason")}><textarea name="module-reason" value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} className="min-h-20 w-full rounded-xl border border-border bg-background p-3 text-sm" /></Field>
    <div className="mt-4 flex justify-end"><Button disabled={saveDisabled || saving} onClick={requestSave}>{t(form.id ? "accessControl.staffModules.update" : "accessControl.staffModules.create")}</Button></div>
          </div>
        </aside>
      </div>
    )}
    <div className="mt-5 grid gap-2 md:grid-cols-2">
      {modules.map((staffModule) => (
        <article key={staffModule.id} className="rounded-xl border border-border p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">{staffModule.label}</p>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                  {t(staffModule.isSystem ? "accessControl.staffModules.systemTag" : "accessControl.staffModules.customTag")}
                </span>
              </div>
              {staffModule.groupName && <p className="mt-1 text-xs text-primary">{t("accessControl.staffRoles.lockedGroup", { group: staffModule.groupName })}</p>}
            </div>
            <Button size="sm" variant="outline" onClick={() => editModule(staffModule)}>{t("accessControl.staffModules.edit")}</Button>
          </div>
        </article>
      ))}
    </div>
    </>}
    <AdminConfirmDialog
      open={confirmOpen && editingSystem}
      align="center"
      title={t("accessControl.staffModules.confirmTitle")}
      titleIsTranslated
      description={<span>{t("accessControl.staffModules.confirmDescription")}</span>}
      confirmLabel="accessControl.staffModules.confirmAction"
      confirmationPhrase="CONFIRM"
      confirmationResetKey={`${form.id ?? ""}:${form.label}:${form.iconKey}:${form.sortOrder}:${form.reason}`}
      busy={saving}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => void save()}
      content={
        <div className="mt-3 space-y-1.5 rounded-xl bg-muted/60 p-3 text-xs text-foreground">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="font-semibold">{t("accessControl.staffModules.key")}</dt>
            <dd>{form.key}</dd>
            <dt className="font-semibold">{t("accessControl.staffModules.label")}</dt>
            <dd>{form.label.trim()}</dd>
            <dt className="font-semibold">{t("accessControl.staffModules.iconKey")}</dt>
            <dd>{form.iconKey.trim()}</dd>
            <dt className="font-semibold">{t("accessControl.staffModules.order")}</dt>
            <dd>{form.sortOrder}</dd>
            <dt className="font-semibold">{t("accessControl.forms.reason")}</dt>
            <dd>{form.reason.trim()}</dd>
          </dl>
          <p className="text-muted-foreground">{t("accessControl.staffModules.confirmLockedFields")}</p>
        </div>
      }
    />
  </section>;
}

function LockBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
      <Lock size={11} aria-hidden="true" />
      {label}
    </span>
  );
}

function Field({ label, lockedLabel, children }: { label: string; lockedLabel?: string; children: React.ReactNode }) {
  return <label className="mt-3 block text-sm"><span className="mb-1 flex items-center justify-between gap-2 text-muted-foreground"><span>{label}</span>{lockedLabel && <LockBadge label={lockedLabel} />}</span>{children}</label>;
}

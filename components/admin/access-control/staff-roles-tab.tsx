"use client";

import { RefreshCw, Search, ShieldCheck, UserPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { AdminConfirmDialog } from "@/components/admin/confirm-dialog";
import { useAppDialog } from "@/components/providers/app-dialog";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { adminFilterControlClassName } from "@/components/admin/filter-bar";
import type {
  ApiEnvelope,
  AuditFocus,
  MutationReceipt,
  StaffInvitationRecord,
  StaffModuleGroupRecord,
  StaffModuleRecord,
  StaffRoleCandidate,
  StaffPermissionRecord,
  StaffRoleAssignmentRecord,
  StaffRoleRecord,
} from "@/components/admin/access-control/types";
import { errorMessage } from "@/components/admin/access-control/types";
import type { StaffEmployeeAccess } from "@/lib/staff-permissions/employee-access";
import { staffPermissionLabel } from "@/lib/staff-permissions/labels";
import { canDelegateStaffModule } from "@/lib/staff-permissions/types";
import { StaffEmployeesPanel } from "./staff-employees-panel";
import { StaffModulesPanel } from "@/components/admin/access-control/staff-modules-panel";
import { Button } from "@/components/ui/button";
import { adminDateTime } from "@/lib/admin/date";
import { isAppLocale } from "@/lib/i18n/locale";
import { useStaffStepUp } from "@/components/admin/staff-step-up";

type RolesPayload = {
  roles: StaffRoleRecord[];
  assignments: StaffRoleAssignmentRecord[];
};

type ModulesPayload = {
  modules: StaffModuleRecord[];
  permissions: StaffPermissionRecord[];
  groups: StaffModuleGroupRecord[];
};
type CandidatesPayload = { candidates: StaffRoleCandidate[] };
type InvitationsPayload = { invitations: StaffInvitationRecord[]; total?: number; totalPages?: number };

type RoleForm = {
  id: string | null;
  name: string;
  description: string;
  moduleKeys: string[];
  jitPermissionKeys: string[];
  active: boolean;
  reason: string;
  updatedAt: string | null;
};

const EMPTY_FORM: RoleForm = {
  id: null,
  name: "",
  description: "",
  moduleKeys: [],
  jitPermissionKeys: [],
  active: true,
  reason: "",
  updatedAt: null,
};

export function StaffRolesTab({ onMutation = () => undefined }: { onViewAudit?: (focus: AuditFocus) => void; onMutation?: (receipt: MutationReceipt, message: string) => void }) {
  const { t, i18n } = useTranslation("admin");
  const { requestStepUp, stepUpDialog } = useStaffStepUp();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : "en";
  const { prompt } = useAppDialog();
  const { showFeedback } = useActionFeedback();
  const [roles, setRoles] = useState<StaffRoleRecord[]>([]);
  const [assignments, setAssignments] = useState<StaffRoleAssignmentRecord[]>([]);
  const [employeeGeneration, setEmployeeGeneration] = useState(0);
  const [invitationStatus, setInvitationStatus] = useState("pending");
  const [invitationPage, setInvitationPage] = useState(1);
  const [invitationPageSize, setInvitationPageSize] = useState(25);
  const [invitationTotal, setInvitationTotal] = useState(0);
  const [invitationTotalPages, setInvitationTotalPages] = useState(0);
  const [selectedStaffChecked, setSelectedStaffChecked] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<StaffInvitationRecord[]>([]);
  const [permissions, setPermissions] = useState<StaffPermissionRecord[]>([]);
  const [modules, setModules] = useState<StaffModuleRecord[]>([]);
  const [moduleGroups, setModuleGroups] = useState<StaffModuleGroupRecord[]>([]);
  const [form, setForm] = useState<RoleForm>(EMPTY_FORM);
  const [assignmentRoleId, setAssignmentRoleId] = useState("");
  const [staffSearch, setStaffSearch] = useState("");
  const [staffCandidates, setStaffCandidates] = useState<StaffRoleCandidate[]>([]);
  const [staffSearchAttempted, setStaffSearchAttempted] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<StaffRoleCandidate | null>(null);
  const [assignmentReason, setAssignmentReason] = useState("");
  const [invitationEmail, setInvitationEmail] = useState("");
  const [invitationRoleId, setInvitationRoleId] = useState("");
  const [invitationReason, setInvitationReason] = useState("");
  const [inviteConfirmOpen, setInviteConfirmOpen] = useState(false);
  const [subView, setSubView] = useState<"roles" | "employees" | "invites">("roles");
  const [roleSearch, setRoleSearch] = useState("");
  const [roleKind, setRoleKind] = useState<"all" | "custom" | "system">("all");
  const [rolePage, setRolePage] = useState(1);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [assignmentConfirmOpen, setAssignmentConfirmOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchingStaff, setSearchingStaff] = useState(false);
  const [error, setError] = useState("");
  const staffSearchInputRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // The forms are far below the message on this long page.
  useEffect(() => { if (error) errorRef.current?.scrollIntoView?.({ block: "center" }); }, [error]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [modulesResponse, rolesResponse, invitationsResponse] = await Promise.all([
        fetch("/api/admin/access-control/staff-modules", { cache: "no-store" }),
        fetch("/api/admin/access-control/staff-roles", { cache: "no-store" }),
        fetch(`/api/admin/access-control/staff-invitations?page=${invitationPage}&pageSize=${invitationPageSize}&status=${invitationStatus}`, { cache: "no-store" }),
      ]);
      const modulesBody = await modulesResponse.json() as ApiEnvelope<ModulesPayload>;
      const rolesBody = await rolesResponse.json() as ApiEnvelope<RolesPayload>;
      const invitationsBody = await invitationsResponse.json() as ApiEnvelope<InvitationsPayload>;
      if (!modulesResponse.ok || !modulesBody.data) {
        throw new Error(errorMessage(modulesBody, t("accessControl.errors.loadStaffRoles")));
      }
      if (!rolesResponse.ok || !rolesBody.data) {
        throw new Error(errorMessage(rolesBody, t("accessControl.errors.loadStaffRoles")));
      }
      if (!invitationsResponse.ok || !invitationsBody.data) {
        throw new Error(errorMessage(invitationsBody, t("accessControl.errors.loadStaffRoles")));
      }
      setPermissions(modulesBody.data.permissions);
      setModules(modulesBody.data.modules);
      setModuleGroups(modulesBody.data.groups);
      setRoles(rolesBody.data.roles);
      setAssignments(rolesBody.data.assignments);
      setEmployeeGeneration((value) => value + 1);
      setInvitations(invitationsBody.data.invitations);
      setInvitationTotal(invitationsBody.data.total ?? invitationsBody.data.invitations.length);
      setInvitationTotalPages(invitationsBody.data.totalPages ?? 1);
      const firstCustomRole = rolesBody.data.roles.find((role) => role.isActive && !role.isSystem)?.id ?? "";
      setAssignmentRoleId((current) => current || firstCustomRole);
      setInvitationRoleId((current) => current || firstCustomRole);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("accessControl.errors.loadStaffRoles"));
    } finally {
      setLoading(false);
    }
  }, [invitationPage, invitationPageSize, invitationStatus, t]);

  useEffect(() => {
    const timeoutId = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timeoutId);
  }, [load]);

  useEffect(() => {
    if (!selectedStaff) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSelectedStaffChecked(null);
      try {
        const response = await fetch(`/api/admin/access-control/staff-employees/${selectedStaff.id}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json() as ApiEnvelope<StaffEmployeeAccess>;
        const access = body.data;
        if (!response.ok || !access || !Array.isArray(access.assignments)) throw new Error(t("accessControl.staffEmployees.loadError"));
        if (!controller.signal.aborted) {
          setAssignments(access.assignments.map((assignment) => ({ id: assignment.id, roleId: assignment.roleId, userId: access.id, assignedBy: null, revokedAt: null, createdAt: assignment.createdAt })));
          setSelectedStaffChecked(access.id);
        }
      } catch {
        if (!controller.signal.aborted) { setAssignments([]); setError(t("accessControl.staffEmployees.loadError")); }
      }
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [employeeGeneration, selectedStaff, t]);

  const modulesBySection = useMemo(() => {
    const grouped = new Map<string, StaffModuleRecord[]>();
    for (const staffModule of modules.filter((item) => item.isActive)) {
      grouped.set(staffModule.sectionLabel, [...(grouped.get(staffModule.sectionLabel) ?? []), staffModule]);
    }
    return [...grouped.entries()];
  }, [modules]);

  const permissionLabel = (key: string) => staffPermissionLabel(locale, key);
  const selectedAssignmentRole = roles.find((role) => role.id === assignmentRoleId) ?? null;
  const selectedInvitationRole = roles.find((role) => role.id === invitationRoleId && !role.isSystem) ?? null;
  const selectedAssignmentPermissions = selectedAssignmentRole?.permissionKeys.map((key) => ({
    key,
    label: permissionLabel(key),
  })) ?? [];
  const alreadyAssigned = Boolean(selectedStaff && assignments.some((assignment) =>
    assignment.roleId === assignmentRoleId
    && assignment.userId === selectedStaff.id
    && !assignment.revokedAt));

  function editRole(role: StaffRoleRecord) {
    setForm({
      id: role.id,
      name: role.name,
      description: role.description ?? "",
      moduleKeys: [...role.moduleKeys],
      jitPermissionKeys: [...(role.jitPermissionKeys ?? [])],
      active: role.isActive,
      reason: "",
      updatedAt: role.updatedAt,
    });
  }

  function selectRoleForAssignment(roleId: string) {
    setAssignmentRoleId(roleId);
    setAssignmentConfirmOpen(false);
    setTimeout(() => staffSearchInputRef.current?.focus(), 0);
  }

  function copyRoleTemplate(role: StaffRoleRecord) {
    const proposedName = role.name === "Sponsored Placement Manager"
      ? "Sponsor Manager"
      : role.name === "Legacy Wallet Approver"
        ? "Wallet Approver"
        : role.name === "Legacy Admin" ? "Admin Reviewer" : `${role.name} Copy`.slice(0, 20);
    setForm({ ...EMPTY_FORM, name: proposedName, description: role.description ?? "", moduleKeys: [...role.moduleKeys] });
  }

  function toggleModule(module: StaffModuleRecord, selected: boolean) {
    const groupedKeys = module.groupKey
      ? moduleGroups.find((group) => group.key === module.groupKey)?.moduleKeys ?? [module.key]
      : [module.key];
    setForm((current) => ({
      ...current,
      moduleKeys: selected
        ? [...current.moduleKeys, ...groupedKeys.filter((key) => !current.moduleKeys.includes(key))]
        : current.moduleKeys.filter((key) => !groupedKeys.includes(key)),
    }));
  }

  async function saveRole() {
    setSaving(true);
    setError("");
    try {
      if (!(await requestStepUp({ operation: "manage" }))) return;
      const editing = Boolean(form.id);
      const response = await fetch(
        editing ? `/api/admin/access-control/staff-roles/${form.id}` : "/api/admin/access-control/staff-roles",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.description.trim(),
            moduleKeys: [...form.moduleKeys].sort(),
            ...(editing ? { jitPermissionKeys: [...form.jitPermissionKeys].sort() } : {}),
            ...(editing ? { active: form.active } : {}),
            ...(editing ? { updatedAt: form.updatedAt } : {}),
            reason: form.reason.trim(),
          }),
        },
      );
      const body = await response.json() as ApiEnvelope<MutationReceipt>;
      if (!response.ok || !body.data) {
        throw new Error(errorMessage(body, t("accessControl.errors.saveStaffRole")));
      }
      onMutation(body.data, t("accessControl.feedback.staffRoleUpdated"));
      setForm(EMPTY_FORM);
      setConfirmOpen(false);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("accessControl.errors.saveStaffRole"));
      setConfirmOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function assignRole() {
    if (!selectedStaff || !selectedAssignmentRole || alreadyAssigned) return;
    const grantedStaff = selectedStaff;
    const grantedRole = selectedAssignmentRole;
    setSaving(true);
    setError("");
    try {
      if (!(await requestStepUp({ operation: "manage" }))) return;
      const response = await fetch(`/api/admin/access-control/staff-roles/${assignmentRoleId}/assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: selectedStaff.id, reason: assignmentReason.trim() }),
      });
      const body = await response.json() as ApiEnvelope<MutationReceipt>;
      if (!response.ok || !body.data) {
        throw new Error(errorMessage(body, t("accessControl.errors.assignStaffRole")));
      }
      const successMessage = t("accessControl.feedback.staffRoleGranted", {
        employee: grantedStaff.name,
        role: grantedRole.name,
      });
      onMutation(body.data, successMessage);
      showFeedback("success", successMessage);
      setStaffSearch("");
      setStaffCandidates([]);
      setStaffSearchAttempted(false);
      setSelectedStaff(null);
      setAssignmentReason("");
      setAssignmentConfirmOpen(false);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("accessControl.errors.assignStaffRole"));
      setAssignmentConfirmOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function sendInvitation() {
    if (!selectedInvitationRole) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/access-control/staff-invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: invitationEmail.trim(),
          staffRoleId: selectedInvitationRole.id,
          reason: invitationReason.trim(),
        }),
      });
      const body = await response.json() as ApiEnvelope<MutationReceipt & { deliveryStatus?: string }>;
      if (!response.ok || !body.data) throw new Error(errorMessage(body, t("accessControl.staffRoles.invitationError")));
      onMutation(body.data, invitationFeedback(t, "created", body.data.deliveryStatus));
      setInvitationEmail(""); setInvitationReason(""); setInviteConfirmOpen(false);
      await load();
    } catch (caught) {
      setInviteConfirmOpen(false);
      setError(caught instanceof Error ? caught.message : t("accessControl.staffRoles.invitationError"));
    } finally { setSaving(false); }
  }

  async function resendInvitation(invitationId: string) {
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/admin/access-control/staff-invitations/${invitationId}/resend`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
      });
      const body = await response.json() as ApiEnvelope<MutationReceipt & { deliveryStatus?: string }>;
      if (!response.ok || !body.data) throw new Error(errorMessage(body, t("accessControl.staffRoles.invitationError")));
      onMutation(body.data, invitationFeedback(t, "resent", body.data.deliveryStatus));
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : t("accessControl.staffRoles.invitationError")); }
    finally { setSaving(false); }
  }

  async function revokeInvitation(invitationId: string) {
    const reason = (await prompt(t("accessControl.staffRoles.revokeReasonPrompt")))?.trim();
    if (!reason || reason.length < 10) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/admin/access-control/staff-invitations/${invitationId}/revoke`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
      });
      const body = await response.json() as ApiEnvelope<MutationReceipt>;
      if (!response.ok || !body.data) throw new Error(errorMessage(body, t("accessControl.staffRoles.invitationError")));
      onMutation(body.data, t("accessControl.staffRoles.invitationRevoked"));
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : t("accessControl.staffRoles.invitationError")); }
    finally { setSaving(false); }
  }

  async function searchStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const search = staffSearch.trim();
    if (!search) return;
    setSearchingStaff(true);
    setStaffSearchAttempted(false);
    setError("");
    setSelectedStaff(null);
    try {
      const query = new URLSearchParams({ search });
      const response = await fetch(`/api/admin/access-control/staff-candidates?${query.toString()}`, {
        cache: "no-store",
      });
      const body = await response.json() as ApiEnvelope<CandidatesPayload>;
      if (!response.ok || !body.data) {
        throw new Error(errorMessage(body, t("accessControl.errors.loadStaffCandidates")));
      }
      setStaffCandidates(body.data.candidates);
      setStaffSearchAttempted(true);
    } catch (caught) {
      setStaffCandidates([]);
      setStaffSearchAttempted(true);
      setError(caught instanceof Error
        ? caught.message
        : t("accessControl.errors.loadStaffCandidates"));
    } finally {
      setSearchingStaff(false);
    }
  }

  useEffect(() => {
    const search = staffSearch.trim();
    if (!search || selectedStaff) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingStaff(true);
      setStaffSearchAttempted(false);
      try {
        const query = new URLSearchParams({ search });
        const response = await fetch(`/api/admin/access-control/staff-candidates?${query.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = await response.json() as ApiEnvelope<CandidatesPayload>;
        if (!response.ok || !body.data) {
          throw new Error(errorMessage(body, t("accessControl.errors.loadStaffCandidates")));
        }
        setStaffCandidates(body.data.candidates);
        setStaffSearchAttempted(true);
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        setStaffCandidates([]);
        setStaffSearchAttempted(true);
      } finally {
        if (!controller.signal.aborted) setSearchingStaff(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [staffSearch, selectedStaff, t]);

  const roleSaveDisabled = !form.name.trim() || form.reason.trim().length < 10;
  const invitationReviewDisabled = !selectedInvitationRole || !/^\S+@\S+\.\S+$/.test(invitationEmail.trim()) || invitationReason.trim().length < 10 || saving;
  const assignmentReviewDisabled = selectedStaffChecked !== selectedStaff?.id || !selectedAssignmentRole
    || !selectedStaff
    || assignmentReason.trim().length < 10
    || alreadyAssigned
    || saving;

  return <div className="space-y-5">
    {error && <div ref={errorRef} tabIndex={-1} role="alert" className="scroll-mt-24 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}

    <div role="tablist" className="inline-flex flex-wrap gap-1 rounded-full border border-slate-300 bg-card p-1 dark:border-border">
      {([
        ["roles", t("accessControl.staffRoles.rolesTitle")],
        ["employees", t("accessControl.staffRoles.assignmentTitle")],
        ["invites", t("accessControl.staffRoles.inviteTitle")],
      ] as const).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={subView === id}
          onClick={() => setSubView(id)}
          className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${subView === id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
        >
          {label}
        </button>
      ))}
    </div>

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.8fr)]">
      <div className="space-y-5">
      <section hidden={subView !== "roles"} className="rounded-2xl border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-semibold">{t(form.id ? "accessControl.staffRoles.editTitle" : "accessControl.staffRoles.createTitle")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("accessControl.staffRoles.editorHelp")}</p>
          </div>
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}><RefreshCw className={loading ? "animate-spin" : ""} />{t("accessControl.actions.refresh")}</Button>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <Field htmlFor="role-name" label={t("accessControl.staffRoles.name")}><input id="role-name" name="role-name" maxLength={20} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className={`${adminFilterControlClassName} w-full`} /></Field>
          <Field htmlFor="role-description" label={t("accessControl.staffRoles.description")}><textarea id="role-description" name="role-description" maxLength={100} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="min-h-20 w-full rounded-xl border border-border bg-background p-3 text-sm" /></Field>
        </div>
        {form.id && <label className="mt-3 flex items-center gap-2 text-sm font-medium" htmlFor="role-active"><input id="role-active" type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /><span>{t("accessControl.staffRoles.active")}</span></label>}
        <fieldset className="mt-4 space-y-4">
          <legend className="text-sm font-semibold">{t("accessControl.staffRoles.modules")}</legend>
          {modulesBySection.map(([section, sectionModules]) => <div key={section} className="rounded-xl border border-slate-300 bg-slate-50 p-4 dark:border-border dark:bg-muted/10">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-muted-foreground">{section}</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">{sectionModules.map((module) => <label key={module.key} className={`flex items-start gap-3 rounded-lg border p-3 text-sm transition ${form.moduleKeys.includes(module.key) ? "border-primary/50 bg-primary/5 font-medium dark:border-primary/40 dark:bg-primary/10" : "border-slate-300 bg-white hover:border-slate-400 dark:border-border dark:bg-muted/30"}`}>
              <input type="checkbox" disabled={!canDelegateStaffModule(module) && !form.moduleKeys.includes(module.key)} checked={form.moduleKeys.includes(module.key)} onChange={(event) => toggleModule(module, event.target.checked)} />
              <span>
                <span className="block font-medium">{module.label}</span>
                {!canDelegateStaffModule(module) && <span className="mt-1 block text-xs text-muted-foreground">{t("accessControl.staffRoles.systemOnlyModule")}</span>}
                {module.groupKey && <span className="mt-1 block text-xs text-primary">{t("accessControl.staffRoles.lockedGroup", { group: module.groupName })}</span>}
              </span>
            </label>)}</div>
          </div>)}
        </fieldset>
        {form.id && <fieldset className="mt-4 rounded-xl border border-border p-4" disabled={roles.find((role) => role.id === form.id)?.isSystem}>
          <legend className="px-1 text-sm font-semibold">{t("accessControl.staffRoles.jitPermissions")}</legend>
          <label className="flex items-start gap-3 rounded-lg bg-muted/30 p-3 text-sm">
            <input type="checkbox" checked={form.jitPermissionKeys.includes("admin.kyc.review")} onChange={(event) => setForm((current) => ({ ...current, jitPermissionKeys: event.target.checked ? ["admin.kyc.review"] : [] }))} />
            <span><span className="block font-medium">{permissionLabel("admin.kyc.review")}</span><span className="mt-1 block text-xs text-muted-foreground">{t("accessControl.staffRoles.jitPermissionHelp")}</span></span>
          </label>
        </fieldset>}
        <Field htmlFor="role-reason" label={t("accessControl.forms.reason")}><textarea id="role-reason" name="role-reason" value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} maxLength={500} className="min-h-24 w-full rounded-xl border border-border bg-background p-3 text-sm" placeholder={t("accessControl.forms.reasonPlaceholder")} /></Field>
        <div className="mt-4 flex justify-end gap-2">{form.id && <Button variant="outline" onClick={() => setForm(EMPTY_FORM)}>{t("accessControl.actions.cancel")}</Button>}<Button disabled={roleSaveDisabled || saving} onClick={() => setConfirmOpen(true)}><ShieldCheck />{t("accessControl.staffRoles.reviewSave")}</Button></div>
      </section>

      <section hidden={subView !== "employees"} className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center gap-2"><UserPlus className="h-4 w-4 text-primary" /><h2 className="font-semibold">{t("accessControl.staffRoles.assignmentTitle")}</h2></div>
          <ol className="mt-4 space-y-4">
            <li className="rounded-xl border border-border p-4">
              <label htmlFor="assignment-role" className="text-sm font-semibold">{t("accessControl.staffRoles.stepRole")}</label>
              <p className="mt-1 text-xs text-muted-foreground">{t("accessControl.staffRoles.stepRoleHelp")}</p>
              <select id="assignment-role" value={assignmentRoleId} onChange={(event) => { setAssignmentRoleId(event.target.value); setAssignmentConfirmOpen(false); }} className={`${adminFilterControlClassName} mt-3 w-full`}>
                <option value="">{t("accessControl.staffRoles.selectRole")}</option>
                {roles.filter((role) => role.isActive && !role.isSystem).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select>
              {selectedAssignmentRole && <div className="mt-3 rounded-xl border border-primary/20 bg-primary/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{selectedAssignmentRole.name}</span><span className="rounded-full bg-background px-2 py-1 text-[10px] font-semibold uppercase text-muted-foreground">{t(selectedAssignmentRole.isSystem ? "accessControl.staffRoles.systemPreset" : "accessControl.staffRoles.customRole")}</span></div>
                <p className="mt-2 text-xs font-medium">{t("accessControl.staffRoles.addsPermissions", { count: selectedAssignmentPermissions.length })}</p>
                <ul className="mt-2 space-y-1">{selectedAssignmentPermissions.map((permission) => <li key={permission.key} className="text-xs"><span className="font-medium">{permission.label}</span></li>)}</ul>
                <p className="mt-2 text-xs text-muted-foreground">{t("accessControl.staffRoles.existingPermissionsUnchanged")}</p>
              </div>}
            </li>

            <li className="rounded-xl border border-border p-4">
              <label htmlFor="staff-search" className="text-sm font-semibold">{t("accessControl.staffRoles.stepEmployee")}</label>
              <p className="mt-1 text-xs text-muted-foreground">{t("accessControl.staffRoles.employeeHelp")}</p>
              <form onSubmit={(event) => void searchStaff(event)} className="mt-3 flex gap-2">
                <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input ref={staffSearchInputRef} id="staff-search" name="staff-search" maxLength={100} value={staffSearch} onChange={(event) => { setStaffSearch(event.target.value); setStaffCandidates([]); setStaffSearchAttempted(false); setSelectedStaff(null); setAssignmentConfirmOpen(false); }} placeholder={t("accessControl.staffRoles.staffSearchPlaceholder")} className={`${adminFilterControlClassName} w-full pl-9`} /></div>
                <Button type="submit" size="sm" variant="outline" disabled={!staffSearch.trim() || searchingStaff}>{t(searchingStaff ? "accessControl.staffRoles.searchingStaff" : "accessControl.staffRoles.searchStaff")}</Button>
              </form>
              <div role="status" aria-live="polite">
                {staffCandidates.length > 0 && <ul className="mt-2 space-y-2 rounded-xl border border-border p-2">{staffCandidates.map((candidate) => <li key={candidate.id}><button type="button" onClick={() => { setSelectedStaff(candidate); setStaffCandidates([]); setAssignmentConfirmOpen(false); }} className="block w-full rounded-lg p-2 text-left text-sm hover:bg-muted/50"><span className="block font-medium">{candidate.name}</span><span className="block text-xs text-muted-foreground">{candidate.email} · {candidate.roles.join(", ")}</span></button></li>)}</ul>}
                {selectedStaff && <div className="mt-2 rounded-xl border border-primary/25 bg-primary/10 p-3 text-sm"><span className="block text-xs font-semibold uppercase tracking-wide text-primary">{t("accessControl.staffRoles.selectedEmployee")}</span><span className="mt-1 block font-medium">{selectedStaff.name}</span><span className="text-xs text-muted-foreground">{selectedStaff.email} · {selectedStaff.roles.join(", ")}</span></div>}
                {staffSearchAttempted && !searchingStaff && !selectedStaff && staffCandidates.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("accessControl.staffRoles.noStaffResults")}</p>}
                {alreadyAssigned && <p className="mt-2 rounded-lg border border-amber-300/40 dark:border-amber-500/30 bg-amber-50/10 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">{t("accessControl.staffRoles.alreadyAssigned")}</p>}
              </div>
            </li>

            <li className="rounded-xl border border-border p-4">
              <label htmlFor="assignment-reason" className="text-sm font-semibold">{t("accessControl.staffRoles.stepReason")}</label>
              <p className="mt-1 text-xs text-muted-foreground">{t("accessControl.staffRoles.assignmentReasonHelp")}</p>
              <textarea id="assignment-reason" name="assignment-reason" value={assignmentReason} onChange={(event) => { setAssignmentReason(event.target.value); setAssignmentConfirmOpen(false); }} maxLength={500} className="mt-3 min-h-20 w-full rounded-xl border border-border bg-background p-3 text-sm" placeholder={t("accessControl.staffRoles.assignmentReasonPlaceholder")} />
              <div className="mt-1.5 flex items-center justify-between text-xs">
                {assignmentReason.trim().length > 0 && assignmentReason.trim().length < 10
                  ? <span className="text-amber-700 dark:text-amber-300">{t("accessControl.staffRoles.reasonMinHint", { count: 10 - assignmentReason.trim().length })}</span>
                  : <span />}
                <span className="text-muted-foreground">{assignmentReason.trim().length}/500</span>
              </div>
            </li>
          </ol>
          <div className="mt-4 flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{t("accessControl.staffRoles.assignmentCount", { count: assignments.filter((item) => !item.revokedAt).length })}</span><Button size="sm" disabled={assignmentReviewDisabled} className="disabled:pointer-events-auto disabled:cursor-not-allowed" onClick={() => setAssignmentConfirmOpen(true)}>{t("accessControl.staffRoles.reviewGrant", { count: selectedAssignmentPermissions.length })}</Button></div>
        </section>
      </div>

      <div className="space-y-5">
        <section hidden={subView !== "roles"} className="rounded-2xl border border-border bg-card p-5">
          {(() => {
            const q = roleSearch.trim().toLowerCase();
            const filteredRoles = roles.filter((role) => {
              if (roleKind === "custom" && role.isSystem) return false;
              if (roleKind === "system" && !role.isSystem) return false;
              if (!q) return true;
              const modLabels = role.moduleKeys.map((key) => modules.find((m) => m.key === key)?.label ?? key).join(" ");
              return role.name.toLowerCase().includes(q) || (role.description ?? "").toLowerCase().includes(q) || modLabels.toLowerCase().includes(q);
            });
            const rolePageSize = 6;
            const roleTotalPages = Math.max(1, Math.ceil(filteredRoles.length / rolePageSize));
            const safeRolePage = Math.min(rolePage, roleTotalPages);
            const pagedRoles = filteredRoles.slice((safeRolePage - 1) * rolePageSize, safeRolePage * rolePageSize);
            return <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">{t("accessControl.staffRoles.rolesTitle")} ({filteredRoles.length})</h2>
              </div>
              <div className="mt-3 space-y-2">
                <input
                  value={roleSearch}
                  onChange={(event) => { setRoleSearch(event.target.value); setRolePage(1); }}
                  placeholder={t("accessControl.staffRoles.searchRoles")}
                  className={`${adminFilterControlClassName} h-9 w-full text-xs`}
                />
                <div className="flex flex-wrap gap-1.5">
                  {([
                    ["all", t("accessControl.filters.all")],
                    ["custom", t("accessControl.staffRoles.customRole")],
                    ["system", t("accessControl.staffRoles.systemPreset")],
                  ] as const).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => { setRoleKind(kind); setRolePage(1); }}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${roleKind === kind ? "border-primary bg-primary text-primary-foreground" : "border-slate-300 bg-slate-50 text-slate-600 hover:text-foreground dark:border-border dark:bg-muted/30 dark:text-muted-foreground"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-3 space-y-3">{pagedRoles.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">{t("accessControl.staffEmployees.empty")}</p> : pagedRoles.map((role) => <article key={role.id} className="min-w-0 rounded-xl border border-slate-300 bg-card p-3 dark:border-border">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="flex flex-wrap items-center gap-2 font-medium">{role.name}<span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">{t(role.isSystem ? "accessControl.staffRoles.systemPreset" : "accessControl.staffRoles.customRole")}</span></span>
                {role.description && <p className="mt-1 text-xs text-muted-foreground">{role.description}</p>}
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${role.isActive ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{t(role.isActive ? "accessControl.status.active" : "accessControl.status.inactive")}</span>
            </div>
            <ul className="mt-3 flex flex-wrap gap-1.5">{role.moduleKeys.map((key) => <li key={key} className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800 dark:border-border dark:bg-muted/40 dark:text-foreground">
              {modules.find((module) => module.key === key)?.label ?? key.replace(/[._]/g, " ")}
            </li>)}</ul>
            <ul className="mt-2 space-y-1">{role.permissionKeys.map((key) => <li key={key} className="break-words text-xs text-muted-foreground">{permissionLabel(key)}</li>)}</ul>
            {(role.jitPermissionKeys ?? []).length > 0 && <ul className="mt-2 space-y-1">{(role.jitPermissionKeys ?? []).map((key) => <li key={key} className="text-xs text-primary">{t("accessControl.staffRoles.jitLabel", { permission: permissionLabel(key) })}</li>)}</ul>}
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              {!role.isSystem && <Button size="sm" variant="outline" onClick={() => editRole(role)}>{t("accessControl.staffRoles.editRole")}</Button>}
              <Button size="sm" variant="outline" disabled={!role.isActive} onClick={() => copyRoleTemplate(role)}>{t("accessControl.staffRoles.useTemplate")}</Button>
              {!role.isSystem && <Button size="sm" variant="outline" disabled={!role.isActive} onClick={() => { setInvitationRoleId(role.id); selectRoleForAssignment(role.id); }}>{t("accessControl.staffRoles.useRole")}</Button>}
            </div>
          </article>)}</div>
          {!loading && roles.length === 0 && <p className="mt-4 text-sm text-muted-foreground">{t("accessControl.states.noStaffRoles")}</p>}
              {filteredRoles.length > rolePageSize && (
                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t("accessControl.pagination.pageOf", { page: safeRolePage, total: roleTotalPages })}</span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={safeRolePage <= 1} onClick={() => setRolePage((p) => Math.max(1, p - 1))}>{t("accessControl.accessibility.previousPage")}</Button>
                    <Button size="sm" variant="outline" disabled={safeRolePage >= roleTotalPages} onClick={() => setRolePage((p) => Math.min(roleTotalPages, p + 1))}>{t("accessControl.accessibility.nextPage")}</Button>
                  </div>
                </div>
              )}
            </>;
          })()}
        </section>

        <section hidden={subView !== "invites"} className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center gap-2"><UserPlus className="h-4 w-4 text-primary" /><h2 className="font-semibold">{t("accessControl.staffRoles.inviteTitle")}</h2></div>
          <p className="mt-1 text-sm text-muted-foreground">{t("accessControl.staffRoles.inviteHelp")}</p>
          <Field htmlFor="invitation-role" label={t("accessControl.staffRoles.inviteRole")}><select id="invitation-role" value={invitationRoleId} onChange={(event) => setInvitationRoleId(event.target.value)} className={`${adminFilterControlClassName} w-full`}><option value="">{t("accessControl.staffRoles.selectCustomRole")}</option>{roles.filter((role) => role.isActive && !role.isSystem).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></Field>
          <Field htmlFor="invitation-email" label={t("accessControl.staffRoles.inviteEmail")}><input id="invitation-email" type="email" value={invitationEmail} onChange={(event) => setInvitationEmail(event.target.value)} placeholder={t("accessControl.staffRoles.inviteEmailPlaceholder")} className={`${adminFilterControlClassName} w-full`} /></Field>
          <Field htmlFor="invitation-reason" label={t("accessControl.staffRoles.inviteReason")}><textarea id="invitation-reason" value={invitationReason} onChange={(event) => setInvitationReason(event.target.value)} maxLength={500} className="min-h-20 w-full rounded-xl border border-border bg-background p-3 text-sm" placeholder={t("accessControl.staffRoles.inviteReasonPlaceholder")} /></Field>
          {selectedInvitationRole && <div className="mt-3 rounded-xl border border-primary/20 bg-primary/5 p-3"><p className="text-sm font-semibold">{selectedInvitationRole.name}</p><ul className="mt-2 space-y-1">{selectedInvitationRole.permissionKeys.map((key) => <li key={key} className="text-xs text-muted-foreground">{permissionLabel(key)}</li>)}</ul></div>}
          <Button className="mt-4 w-full" disabled={invitationReviewDisabled} onClick={() => setInviteConfirmOpen(true)}>{t("accessControl.staffRoles.reviewInvitation")}</Button>
          <div className="mt-5 space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("accessControl.staffRoles.pendingInvitations")}</h3>
            <div className="flex flex-wrap gap-2">
              <select aria-label={t("accessControl.staffEmployees.invitationStatus")} value={invitationStatus} onChange={(event) => { setInvitationStatus(event.target.value); setInvitationPage(1); }} className={adminFilterControlClassName}>{["pending", "expired", "accepted", "revoked", "all"].map((value) => <option key={value} value={value}>{t(`accessControl.staffEmployees.invitationStatuses.${value}`)}</option>)}</select>
              <select aria-label={t("accessControl.staffEmployees.pageSize")} value={invitationPageSize} onChange={(event) => { setInvitationPageSize(Number(event.target.value)); setInvitationPage(1); }} className={adminFilterControlClassName}>{[25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}</select>
            </div>
            <p className="text-xs text-muted-foreground">{t("accessControl.staffEmployees.total", { count: invitationTotal })}</p>
            {invitations.length === 0 ? <p className="text-xs text-muted-foreground">{t("accessControl.staffRoles.noPendingInvitations")}</p> : <ul className="space-y-2">{invitations.map((item) => <li key={item.id} className="rounded-xl border border-border p-3 text-xs"><p className="font-semibold">{item.invitedEmail}</p><p>{t("accessControl.staffRoles.invitationListEntry", { roleName: item.roleName, status: t(`accessControl.staffEmployees.invitationStatuses.${item.status}`), delivery: t(`accessControl.staffRoles.delivery.${item.deliveryStatus}`) })}</p><p className="mt-1 text-muted-foreground">{t("accessControl.staffRoles.expiresAt", { value: `${adminDateTime(item.expiresAt, locale)} MYT` })}</p>{["pending", "expired"].includes(item.status) && <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" disabled={saving} onClick={() => void resendInvitation(item.id)}>{t("accessControl.staffRoles.resendInvitation")}</Button><Button size="sm" variant="danger" disabled={saving} onClick={() => void revokeInvitation(item.id)}>{t("accessControl.staffRoles.revokeInvitation")}</Button></div>}</li>)}</ul>}
            <div className="flex items-center justify-between text-xs"><span>{t("accessControl.pagination.pageOf", { page: invitationPage, total: Math.max(invitationTotalPages, 1) })}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={loading || invitationPage <= 1} onClick={() => setInvitationPage((value) => value - 1)}>{t("accessControl.accessibility.previousPage")}</Button><Button size="sm" variant="outline" disabled={loading || invitationPage >= invitationTotalPages} onClick={() => setInvitationPage((value) => value + 1)}>{t("accessControl.accessibility.nextPage")}</Button></div></div>
          </div>
        </section>
      </div>
    </div>
    <div hidden={subView !== "employees"}><StaffEmployeesPanel generation={employeeGeneration} onMutation={onMutation} permissions={permissions} onChanged={load} onRequestStepUp={() => requestStepUp({ operation: "manage" }).then(Boolean)} /></div>
    <StaffModulesPanel modules={modules} permissions={permissions} groups={moduleGroups} onSaved={load} onRequestStepUp={() => requestStepUp({ operation: "manage" }).then(Boolean)} />
    <AdminConfirmDialog open={confirmOpen} title={t("accessControl.staffRoles.confirmTitle")} description={t("accessControl.staffRoles.confirmDescription")} confirmLabel="accessControl.staffRoles.confirmSave" confirmationPhrase="CONFIRM" confirmationResetKey={JSON.stringify(form)} busy={saving} onCancel={() => setConfirmOpen(false)} onConfirm={() => void saveRole()} />
    <AdminConfirmDialog open={inviteConfirmOpen} title={t("accessControl.staffRoles.confirmInvitationTitle")} description={selectedInvitationRole ? <div className="space-y-2 text-sm"><p>{invitationEmail.trim()}</p><p className="font-semibold">{selectedInvitationRole.name}</p><ul>{selectedInvitationRole.permissionKeys.map((key) => <li key={key}>{permissionLabel(key)}</li>)}</ul><p>{invitationReason.trim()}</p></div> : t("accessControl.staffRoles.inviteHelp")} confirmLabel="accessControl.staffRoles.sendInvitation" confirmationPhrase="CONFIRM" confirmationResetKey={`${invitationEmail}|${selectedInvitationRole?.id ?? ""}|${invitationReason}`} busy={saving} onCancel={() => setInviteConfirmOpen(false)} onConfirm={() => void sendInvitation()} />
    <AdminConfirmDialog
      open={assignmentConfirmOpen}
      title={t("accessControl.staffRoles.confirmGrantTitle")}
      description={selectedStaff && selectedAssignmentRole ? <div className="space-y-3">
        <dl className="space-y-2">
          <div><dt className="font-medium text-foreground">{t("accessControl.staffRoles.confirmEmployee")}</dt><dd>{selectedStaff.name} · {selectedStaff.email}</dd></div>
          <div><dt className="font-medium text-foreground">{t("accessControl.staffRoles.confirmRole")}</dt><dd>{selectedAssignmentRole.name}</dd></div>
          <div><dt className="font-medium text-foreground">{t("accessControl.staffRoles.confirmPermissions")}</dt><dd><ul className="mt-1 space-y-1">{selectedAssignmentPermissions.map((permission) => <li key={permission.key}><span className="font-medium">{permission.label}</span> </li>)}</ul></dd></div>
          <div><dt className="font-medium text-foreground">{t("accessControl.staffRoles.confirmReason")}</dt><dd>{assignmentReason.trim()}</dd></div>
        </dl>
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs">{t("accessControl.staffRoles.existingPermissionsUnchanged")}</p>
      </div> : "accessControl.staffRoles.confirmDescription"}
      confirmLabel="accessControl.staffRoles.grantPermissions"
      confirmationPhrase="CONFIRM"
      confirmationResetKey={`${selectedStaff?.id ?? ""}|${selectedAssignmentRole?.id ?? ""}|${selectedAssignmentPermissions.map((permission) => permission.key).join(",")}|${assignmentReason}`}
      busy={saving}
      onCancel={() => setAssignmentConfirmOpen(false)}
      onConfirm={() => void assignRole()}
    />
    {/* Last, so it lies above the confirmation that asked for it. */}
    {stepUpDialog}
  </div>;
}

function Field({ htmlFor, label, children }: { htmlFor: string; label: string; children: React.ReactNode }) {
  return <div className="mt-3"><label htmlFor={htmlFor} className="block text-sm font-medium">{label}</label><div className="mt-1">{children}</div></div>;
}

function invitationFeedback(t: (key: string) => string, action: "created" | "resent", deliveryStatus: string | undefined) {
  if (deliveryStatus === "sent") return t(action === "created" ? "accessControl.staffRoles.invitationSent" : "accessControl.staffRoles.invitationResent");
  if (deliveryStatus === "failed") return t("accessControl.staffRoles.invitationCommittedDeliveryFailed");
  return t("accessControl.staffRoles.invitationCommittedDeliveryPending");
}

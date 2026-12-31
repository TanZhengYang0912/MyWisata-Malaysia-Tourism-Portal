-- Drop the legacy approval unique index that omitted approval_cycle and broke
-- hold -> resume -> re-approve / re-hold cycles for the same approver.
-- The cycle-scoped index withdrawal_approvals_one_decision_per_cycle_actor remains.
DROP INDEX IF EXISTS public.withdrawal_approvals_one_decision_per_actor;

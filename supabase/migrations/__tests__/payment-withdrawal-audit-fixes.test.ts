import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const auditSql = readFileSync('supabase/migrations/20261214150000_payment_withdrawal_audit_fixes.sql', 'utf8');

describe('payment and withdrawal audit SQL fixes contract', () => {
  it('auto-processes wallet_split event cancellations and allows releasing wedged review claims', () => {
    const cancelFn = auditSql.match(/FUNCTION public\.cancel_event_reservations[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(cancelFn).toContain("v_payment.method = 'wallet_split'");
    expect(cancelFn).toContain("platform_wallet");

    const releaseFn = auditSql.match(/FUNCTION public\.release_event_refund_review_claim[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(releaseFn).toContain('review_claimed_at = NULL');
    expect(releaseFn).toContain("status = 'pending'");
    expect(releaseFn).toContain('provider_refund_id IS NULL');
  });

  it('uses Asia/Kuala_Lumpur dates and weekdays for price_rules in checkout_transaction_core', () => {
    const coreFn = auditSql.match(/FUNCTION public\.checkout_transaction_core[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(coreFn).toContain("(NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date");
    expect(coreFn).toContain("EXTRACT(DOW FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur'))");
    expect(coreFn).not.toContain('CURRENT_DATE');
  });

  it('fixes withdrawal risk deadlock, supports overdue/reconcile governance, and records Stripe payout proof', () => {
    const assessFn = auditSql.match(/FUNCTION app_private\.assess_withdrawal_risk[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(assessFn).toContain("COALESCE(v_request.payout_provider, 'stripe_connect') = 'stripe_connect'");

    const submitFn = auditSql.match(/FUNCTION public\.submit_wallet_withdrawal_server[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(submitFn).toContain('PERFORM app_private.assess_withdrawal_risk(p_request_id);');

    const overrideFn = auditSql.match(/FUNCTION app_private\.override_withdrawal_risk[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(overrideFn).toContain('PERFORM app_private.assess_withdrawal_risk(p_withdrawal_id);');

    const approveFn = auditSql.match(/FUNCTION app_private\.approve_wallet_withdrawal[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(approveFn).toContain("'overdue'");

    const escalateFn = auditSql.match(/FUNCTION app_private\.escalate_withdrawals[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(escalateFn).toContain("WHEN v_rec.status = 'hold' THEN COALESCE(v_hold_escalation_hours, 168)");

    const deliverFn = auditSql.match(/FUNCTION app_private\.deliver_withdrawal_approver_notifications[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(deliverFn).toContain("p_stage <> 'pending_second_approval'");

    expect(auditSql).toContain('CREATE OR REPLACE FUNCTION public.reconcile_stuck_withdrawal_payout');
    expect(auditSql).toContain('CREATE OR REPLACE FUNCTION public.record_stripe_connect_payout_event');
  });

  it('guards destination default switching and removal against cooldowns and active withdrawals', () => {
    const setDefaultFn = auditSql.match(/FUNCTION public\.set_default_payout_destination[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(setDefaultFn).toContain("v_destination.verification_status <> 'verified'");
    expect(setDefaultFn).toContain('v_destination.cooldown_until > NOW()');
    expect(setDefaultFn).toContain('SET is_default = true');

    const removeFn = auditSql.match(/FUNCTION public\.remove_payout_destination[\s\S]*?\$function\$;/)?.[0] ?? '';
    expect(removeFn).toContain("RAISE EXCEPTION 'active_withdrawal_exists'");
    expect(removeFn).toContain("verification_status = 'disabled'");
    expect(removeFn).toContain('DELETE FROM public.payout_destinations');
  });
});

# Outlet manager invitation design

## Goal

Allow a vendor owner to assign one primary manager to each outlet without requiring the manager to be the vendor owner or an already-seeded demo account.

## Approved scope

- Keep the existing one-manager-per-outlet and one-outlet-per-manager rules.
- Vendor owner creates an invitation using the manager's email.
- Existing users can open the invitation and accept it.
- New users can register from the invitation page, then accept it.
- The invitation is one-time, expires after seven days, and stores only a token hash.
- The outlet manager receives access only after acceptance.
- Vendor owner remains the only role allowed to create outlets, assign/revoke managers, and manage the vendor-wide catalogue.

## Data flow

1. Owner submits an email and outlet ID.
2. Server verifies the owner owns the approved vendor and the outlet belongs to that vendor.
3. Server creates a pending invitation and sends a dedicated email using the configured public origin. A normal repeat request preserves the existing link. An explicit replacement names the previous invitation and warns that its link will stop working. The server stores the token hash and returns the link to the owner as a copy fallback.
4. Invitee opens the URL, signs in or registers, and explicitly accepts. If signup requires email confirmation, the callback returns to the invitation.
5. Server verifies the token, expiry, confirmed authentication email, outlet availability, and existing manager assignments. New assignments are serialized by outlet and account, including manual assignment and removal.
6. Server creates the `outlet_managers` assignment and scoped `outlet_manager` role, then marks the invite accepted.

## Security decisions

- Raw invitation tokens are never stored.
- Acceptance requires an authenticated Supabase user whose email matches the invitation email.
- The invitation route does not expose outlet data until the token is validated.
- Server-side authorization continues to use `authorizeVendor` and existing outlet scope checks.
- No multi-outlet manager or co-manager support is added in this iteration.

## Product behavior

- The outlet panel gets an email field and `Invite manager` action.
- After creation, the owner can copy the invitation link for the manager.
- The panel shows pending invitation state and the assigned manager after acceptance.
- The panel distinguishes SMTP acceptance from unconfirmed delivery and supports copying the link from the creation response. It does not assume old invitations were emailed.

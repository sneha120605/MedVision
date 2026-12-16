# Additional portal role requests

MedVision keeps one `users` document per email. Additional portal access is requested against that existing account; it does not create another user or change the account's primary `role`.

## Administrator setup

1. Set `ADMIN_EMAIL` in the backend environment to the administrator's verified email address.
2. Ensure that address belongs to an active MedVision account with at least one portal role. The administrator signs in normally and completes MFA.
3. Restart the backend so the configured administrator identity is loaded.

The configured administrator sees **Portal access requests** in the Patient or Researcher portal sidebar. The backend independently enforces the administrator email on the review endpoints; hiding the link is not the security control. Approval uses a MongoDB transaction, so run this feature on MongoDB Atlas or another replica-set deployment.

The same configured administrator sees **Research de-identification review** in both portal sidebars. This separate queue handles consented MRI cases that are staged privately; researchers cannot access them until a clean image copy is reviewed and approved. That approval also uses a MongoDB transaction.

## Request and review flow

An existing account owner enters their existing email and password, requests the other portal, and verifies a one-time code sent to the email already stored on that account. The request remains `pending`; no role is granted at OTP verification. A unique index allows only one request record per user and requested role. Rejected requests can be resubmitted after OTP verification using that record's review history.

An administrator may approve or reject a pending request. Approval adds the requested portal to the existing user's `roles` array and creates the corresponding separate portal profile only if it does not already exist. The primary `role`, user `_id`, password, patient profile, MRI data, reports, and consent records are not rewritten. Rejection changes only the request and its review audit event.

If `ADMIN_EMAIL` is unset, role requests and review are disabled rather than leaving requests that nobody can approve. No role is granted through browser storage or by selecting a portal on the login or registration form.

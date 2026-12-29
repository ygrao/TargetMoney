# TargetMoney deployment (test environment)

TargetMoney is configured for a test deployment on Render using the repository Blueprint in `render.yaml`.

## Deploy

1. Sign in to Render and choose **New > Blueprint**.
2. Connect the GitHub repository `ygrao/TargetMoney` and select the `main` branch.
3. Render reads `render.yaml` and previews three resources: a static frontend, a Node API and a PostgreSQL database.
4. Before creating the resources, enter a long random value for `JWT_SECRET`, plus your Google OAuth client ID and client secret when available.
5. Create the Blueprint and wait for the API and frontend deploys to finish.
6. In Google Cloud Console, add this authorised redirect URI to the OAuth web client:
   `https://targetmoney-api.onrender.com/api/auth/google/callback`
7. Confirm the API health endpoint responds at:
   `https://targetmoney-api.onrender.com/api/health`
8. Open the frontend at:
   `https://targetmoney.onrender.com`

## Test-only limitations and safety

- This Blueprint deliberately uses Render's free Postgres tier for a temporary test environment. Render documents that free Postgres databases expire after 30 days and do not include backups. Do not enter real financial data. Upgrade the database and configure backups before any ongoing or production use.
- The free API service can spin down after inactivity; the first request after idle may take around a minute.
- The API runs Prisma `db push` at startup to initialise this early test schema. Replace this with reviewed, versioned migrations before production.
- Google OAuth credentials and a strong JWT secret must be configured in the Render dashboard; do not commit secrets to GitHub.
- Google sign-in uses a browser-bound, short-lived OAuth state cookie, verifies the Google email, and binds new accounts to Google's stable subject identifier. It will not silently merge accounts that have matching email addresses. New accounts use the normal private workspace creation workflow.
- Sessions use an HttpOnly cookie (Secure in production). Cookie-authenticated write requests must originate from the configured frontend. The frontend and API are currently on separate Render origins; verify sign-in on browsers that restrict third-party cookies, and plan a same-site deployment before public launch.
- Demo sign-in remains enabled only while `TEST_LOGIN_PASSWORD` is configured; remove that environment variable after real account testing. Demo data remains separate from Google accounts.
- Optional personal passwords, independent email-only registration and account recovery are not enabled yet. Complete access, rate-limiting, recovery, session and backup reviews before a public release.
- Receipt/file storage, production backups, payment billing and full end-to-end security review are not yet configured.

## Enable and test Google sign-in

Use a Google Auth Platform OAuth client of type **Web application**. Configure the application audience for testing and add the intended Google account as a test user. Set the precise authorized redirect URI shown above. In Render's existing `targetmoney-api` service, set these environment variables through its dashboard:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_CALLBACK_URL` = `https://targetmoney-api.onrender.com/api/auth/google/callback`

Keep the client secret out of GitHub, screenshots and chat. The frontend checks `GET /api/auth/options` to show whether Google or demo sign-in is enabled. Test a first login, private workspace creation, sign-out, repeat Google login and isolation from another test identity before enabling public registration.

### Email and password authentication
The optional email verification, password setup and password recovery flows require a transactional email sender. Configure these **only on the API service**, never the static frontend or the repository:
- `RESEND_API_KEY`: Resend sending-only API key (restrict to the verified sending domain where possible).
- `AUTH_EMAIL_FROM`: an approved sender, for example `TargetMoney <no-reply@your-verified-domain.example>`.
Use an HTTPS email API; no SMTP port is required. Until both variables are present, email-link requests are disabled and Google sign-in remains usable. Existing password users can still sign in if mail is temporarily disabled.

Email registration verifies the address before the account and password are created. Google-only users add a password through Account security, using a link in their signed-in browser. Email-only accounts are not silently linked to Google accounts with the same address. Links are one-use, hashed in the DB, and expire in 30 minutes. Password changes invalidate earlier sessions. The demo account cannot add a personal password.

After deploying, test: Google login regression, email registration and duplicate-address behaviour, delivery, expired/stale links, password sign-in, incorrect password, reset and old-session rejection, Google account setup using the same browser, and isolation of demo and new accounts. Do not publish or enable unrestricted real-data use until delivery, database retention/backups, and full security testing have been verified.

### Subscription plans and site administration
- The account-level plan catalog contains Free and Premium. No subscription record means Free; paid entitlements require an active or trialing record with an unexpired period. Live purchasing is not enabled; Stripe sandbox checkout is available only to explicitly designated test accounts after configuration. Workspace creation, active account and report limits, and personal/team sharing permissions are enforced. Owners retain existing workspaces on downgrade.
- All users start with the Regular User site role. Workspace roles (Owner, Admin, Editor and Viewer) remain separate from site roles and subscription tiers. Administrators can view a minimal paginated user directory; they do not gain access to other users' financial data or role assignment. Site Owners can grant or revoke Administrator roles, with an audit record. Neither subscribing nor signing in confers elevated site access.
- To designate the Site Owner, sign in to your own verified Google or password account, open **Account security**, and copy the Account ID. Set `SITE_OWNER_USER_ID` on the API service in Render to that exact ID, and redeploy. Do not use the demo account. The account's administration menu will appear on the next sign-in; no other account is automatically elevated. Ownership is controlled by the deployment configuration and cannot be assigned through the application.
- Test that normal users see Free and cannot access the administration directory or mutate roles; verify Site Owner access, Administrator grant/revocation and that workspace access remains isolated. Paid plan prices and checkout require separate agreement and testing before public launch.

### User management
- Administration provides email search, role/account-status/effective-plan filters, pagination, registered and last-login dates, and all directory, account and plan counts (excluding the QA demo). The shared demo is listed with the label "excluded from totals". Existing users start Active. Successful sign-ins record last login; no historical login dates are invented.
- Site Owner alone can assign/remove Administrator, suspend/reactivate accounts (including the demo), and assign Free or Premium (including their own and the demo subscriptions). The owner cannot be suspended. Neither the owner nor the shared demo can have their roles changed; the demo always remains a Regular User. Administrators remain read-only and cannot see audit logs. No finance records are exposed.
- Suspension and reactivation increment the session version. All JWT-protected requests validate account status and session version; Google, password and demo login issue cookies only for active accounts. Suspended accounts cannot use password setup/reset links. Reactivation requires a fresh sign-in. Workspace data is preserved.
- Paid-tier manual and complimentary assignments require a future expiry timestamp; the form uses the end of the selected day in the administrator's browser timezone. No payment is collected, no automatic renewal occurs, and expired access resolves to Free. Provider-managed subscriptions cannot be overridden by this screen. Purchasing is still pending. Audit logs distinguish account/plan changes and role changes, with actor, target, before/after and timestamp.
- Test Administrator grant/revocation with a separate authorized non-demo test account. Use the shared demo or a separate test account to suspend while signed in and verify denial of existing sessions and new sign-in; reactivate and sign in freshly; assign complimentary Premium, check plan and expiry, then revert to Free. Verify audit entries, filter counts and financial isolation. Use test data only.

## Workspace sharing test

- Free may create one personal workspace; Premium may create unlimited personal workspaces and one business workspace. Existing owned workspaces remain accessible after a downgrade. Invited memberships do not consume creation limits.
- Grant the non-demo owner temporary complimentary Premium (personal or business) access from Administration, then select the workspace and open Manage members. Invite another verified account email as Viewer or Editor. Invitations appear in the recipient’s Manage members screen; no email is sent. The recipient can sign in via Google or verified password and accept, even on Free. Use a separate browser profile or Incognito session to test.
- Owners manage all non-owner roles. Workspace administrators manage Editors and Viewers; Editors can edit financial records, Viewers cannot. Remove or change a member role to test API access; test that a free/downgraded owner cannot add members and shared members lose access. Site roles remain independent. The demo cannot share or be invited. Invitations expire after seven days.
- The Prisma schema adds a new invitation table (additive, no existing row deletion). The deployed backend must complete Prisma schema sync before accepting invitations.

## Same-origin sign-in and web delivery

- The existing backend build now builds the React app with VITE_API_URL=/api. Its public web service hosts the static React assets and the API together on https://targetmoney-api.onrender.com; the original https://targetmoney.onrender.com static site checks /api/app-location and forwards to the same-origin service. No new service, domain, database or paid plan is required. Old bookmarks and password-email fragments still work.
- The backend uses APP_URL (if explicitly set) or the Render-provided RENDER_EXTERNAL_URL as its canonical origin; FRONTEND_URL is the local or legacy fallback. All OAuth redirects and newly issued password links point to the canonical origin. The Google registered callback remains https://targetmoney-api.onrender.com/api/auth/google/callback. API session cookies are Secure in production, HttpOnly, SameSite=Lax and scoped to /api; writes only accept the canonical origin. No session tokens are moved to local storage or URLs. Do not allow third-party cookies to work around login.
- Users may need to sign in again. Verify Google and password login in Chrome with third-party cookies blocked, the account name in the header, and family access after accepting or removing an invitation. Core financial reads are fetched in bounded groups; temporary network failures are retried and a manual retry is shown after exhaustion. Mutation requests are not automatically retried.

## Financial subscription limits

- Free: three active financial accounts total across owned workspaces; archive to free a slot, with history preserved. Existing accounts above the cap remain accessible and editable after downgrade. Premium has unlimited active accounts.
- Free reports cover up to 31 days; longer periods and CSV/Excel report exports require Premium. Limits follow the workspace owner's effective plan, including for invited members. The export endpoint checks access and plan; viewers may export paid-workspace reports they can read.
- Test create/restore at the cap, archive and restore under the cap, and downgrade with existing accounts intact. Check short and long date ranges and export on each plan; verify invited editors and viewers follow their assigned permissions and the owner's plan.

## Two-plan consolidation

- The only selectable plans are Free and Premium. Premium includes the former Pro features: unlimited personal workspaces, one business workspace, and family/team sharing. Existing active or trialing Pro records are interpreted as Premium with the original expiry, grant type and cancellation status. Expired legacy records remain Free.
- The legacy PRO database enum is intentionally retained for backward compatibility: no destructive schema migration, record deletion, or expiry extension. Current plan views, account directory filters and statistics normalize these records to Premium; old audit history is preserved. New assignments accept only Free or Premium. Demo accounts remain excluded from all totals.


## Site Owner Pricing Management

- The initial AUD configuration is A$12/year introductory annual enabled, A$2/month standard monthly disabled and A$17/year standard annual disabled. No lifetime option, no configured expiry and no automatic step-up to A$17. The singleton database record is persisted when the owner makes their first edit; until then the server supplies the approved defaults.
- Administration → Pricing Management is visible only to the Site Owner. GET/PATCH /api/platform/pricing require an active owner account; the existing /api/subscriptions response exposes only currently available offers (not disabled prices or editor metadata). Currency and intervals are server-defined and prices are validated as integer cents.
- The optional offer expiry ends new advertising only, using end-of-day in the editing browser timezone, saved in UTC. It never activates another offer or changes an existing subscription. Changes are versioned to prevent stale updates and recorded in the administrative audit log. All advertised amounts include applicable GST. Sandbox checkout uses the displayed gross price, and live payments remain disabled.
- The Prisma change adds a singleton SubscriptionPricing table and PRICING_CHANGED audit enum value; it does not remove or alter existing columns or subscription records. Test owner-only access, saving/reloading, disabled and expired offers, stale concurrent saves, audit entries and unchanged account access. Make test changes on a separate environment where possible; don't enable unapproved prices on the live site.

### Stripe test billing (no live payments)
The existing A$12 introductory annual price is recurring at the purchase price; subsequent owner price edits affect new sessions only. Monthly and standard annual prices remain disabled unless the owner enables them. This implementation accepts only test API keys and test events. Use a dedicated regular Free test login, not the demo, owner, or a family account holding real data.

1. In the TargetMoney Stripe sandbox, complete Stripe Tax settings with the actual business head-office address and Australian GST registration. Confirm the product tax classification and verify an Australian tax calculation in the sandbox before enabling checkout. Every price is tax-inclusive: A$12/year is the total, not A$12 plus GST. Create a test secret key (prefer a restricted key with the necessary checkout, billing, subscription, customer, invoice and tax read permissions; session creation and portal creation need write access). Never paste a key in chat or source code.
2. Configure a **test-mode** webhook endpoint at the API service public origin plus `/api/subscriptions/stripe/webhook`. Select snapshot events: `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, and `invoice.payment_action_required`. The server SDK uses API version 2024-12-18.acacia; set the endpoint to that version if available (invoice subscription references from Basil+ are also recognized).
3. Configure Stripe's **test-mode** Customer Portal: payment methods, invoices, and cancel at period end. Disable plan switching, quantity editing, trials, coupons and proration. Optionally copy the portal configuration ID.
4. Set these variables on the **API service only** in Render: `STRIPE_TEST_SECRET_KEY` (test key), `STRIPE_TEST_WEBHOOK_SECRET` (the test endpoint signing secret), `STRIPE_TEST_USER_IDS` (comma-separated exact IDs of dedicated test accounts), `STRIPE_TEST_TAX_CODE` (confirmed product code), optional `STRIPE_TEST_PORTAL_CONFIGURATION`, then `STRIPE_TEST_BILLING_ENABLED=true`. Redeploy. Never set keys on the static frontend.
5. On the tester's Subscription page, verify Stripe test mode, select the A$12/year offer, and use Stripe's test card. A redirect alone cannot activate access; the signed webhook retrieves current subscription state and verifies the paid invoice, price, completed inclusive automatic-tax calculation, currency, customer and reserved checkout. Confirm a taxable Australian purchase shows A$12 total including A$1.09 GST. Refresh until Premium is confirmed. Test declined cards, duplicate taps, portal cancellation, period-end expiry, renewal and unauthorized requests. Verify no other user can start checkout.
6. Disable test billing and remove the tester IDs before public launch. Test grants are marked separately; disabling the configuration or removing the ID removes test Premium entitlements without deleting financial records. **Live billing requires a separate implementation and launch review.** A canceled test subscription can be renewed via a new checkout; existing provider-managed subscriptions cannot be converted into manual grants automatically.

Checkout reservations prevent duplicate charges. If a network outage leaves an uncertain reservation without a session ID after expiry, do not delete it blindly. Inspect the test Stripe Dashboard and confirm no payment/subscription exists before manual support cleanup. Webhook failures should be retried from Stripe after fixing the cause. Stripe credentials and portal behavior still require real sandbox integration testing; no real cards or charges are used.

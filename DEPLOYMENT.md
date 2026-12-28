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

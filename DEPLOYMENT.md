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
- The current Google callback returns a JWT in the URL query string and the frontend stores it in localStorage. This is a temporary test implementation, not an acceptable production authentication design. Replace it with a one-time code or secure HttpOnly cookie flow before real users or financial data.
- Receipt/file storage, production backups, payment billing and full end-to-end security review are not yet configured.

// Use the service's own public origin for the SPA and API. Keep FRONTEND_URL
// as the local-development or pre-migration fallback; no request Host headers
// are trusted when constructing auth redirects or reset links.
export function appUrl(): string {
  return new URL(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || process.env.FRONTEND_URL || 'http://localhost:5173').origin
}
export function sessionCookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/api' }
}

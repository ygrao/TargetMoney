// Browsers may send the API session cookie on cross-site requests. CORS alone
// does not prevent a foreign site's HTML form from submitting a write.
export function allowedWriteOrigin(method: string, origin: string | undefined, cookie: string | undefined, frontend: string): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return true
  if (origin !== undefined) return origin === new URL(frontend).origin
  // Non-browser API clients can use bearer auth without an Origin. A request
  // carrying the browser session cookie must identify the trusted frontend.
  return !(cookie || '').split(';').some(part => part.trim().startsWith('tm_session='))
}

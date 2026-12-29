import { useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'

type AuthOptions = { googleAvailable: boolean; demoAvailable: boolean; emailAvailable?: boolean }
type Api = (path: string, init?: RequestInit) => Promise<any>
const post = (api: Api, path: string, body: object = {}) =>
  api('/auth/password/' + path, { method: 'POST', body: JSON.stringify(body) })

export function PasswordLogin({ api, options, onLogin }: { api: Api; options: AuthOptions | null; onLogin: (user: {id:string;email?:string;name?:string|null}) => void }) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const changeMode = (next: typeof mode) => { setMode(next); setPassword(''); setMessage(''); setError('') }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(''); setError('')
    try {
      if (mode === 'login') {
        await post(api, 'login', { email, password })
        const session = await api('/auth/session')
        setPassword(''); onLogin(session.user)
      } else {
        const result = await post(api, mode, { email })
        setMessage(result.message)
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed. Try again.') }
    finally { setBusy(false) }
  }
  return <section className="password-auth">
    <h2>{mode === 'login' ? 'Sign in with email' : mode === 'register' ? 'Create an account' : 'Reset your password'}</h2>
    {mode !== 'login' && <p>{mode === 'register' ? 'Verify your email before choosing a password.' : 'We will send a one-time reset link to your verified email.'}</p>}
    <form onSubmit={submit}>
      <label>Email address<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)}/></label>
      {mode === 'login' && <label>Password<input type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={e => setPassword(e.target.value)}/></label>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Send email'}</button>
    </form>
    {message && <div className="success-banner" role="status">{message}</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {mode === 'login' ? options?.emailAvailable ? <div className="password-actions">
      <button className="secondary" type="button" disabled={busy} onClick={() => changeMode('register')}>Create account</button>
      <button className="secondary" type="button" disabled={busy} onClick={() => changeMode('reset')}>Forgot password?</button>
    </div> : options && <p className="modal-help">Email registration and password recovery are not available yet.</p> :
      <button className="secondary" type="button" disabled={busy} onClick={() => changeMode('login')}>Back to sign in</button>}
  </section>
}

export function PasswordLinkPage({ api, signedIn }: { api: Api; signedIn: boolean }) {
  const [link] = useState(() => {
    const params = new URLSearchParams(location.hash.slice(1))
    return { mode: params.get('mode'), token: params.get('token') }
  })
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => { history.replaceState(null, '', location.pathname) }, [])
  const valid = ['register', 'reset', 'setup'].includes(link.mode ?? '') && /^[a-f0-9]{64}$/.test(link.token ?? '')
  const requiresSession = link.mode === 'setup' && !signedIn
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError('')
    if ([...password].length < 15 || [...password].length > 128) { setError('Use a password of 15–128 characters.'); return }
    if (password !== confirmation) { setError('Passwords do not match.'); return }
    setBusy(true)
    try {
      await post(api, link.mode + '/complete', { token: link.token, password, confirmation })
      setPassword(''); setConfirmation(''); setDone(true)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not complete this request.') }
    finally { setBusy(false) }
  }
  const returnToLogin = async () => {
    try { await api('/auth/logout', { method: 'POST' }); location.replace('/') }
    catch { setError('Could not sign out. Please retry.') }
  }
  return <div className="auth-screen"><div className="auth-card">
    <div className="brand"><span className="brand-mark"><Wallet/></span>TargetMoney</div>
    <h1>{done ? 'Password saved' : link.mode === 'register' ? 'Verify email and create password' : link.mode === 'setup' ? 'Set your password' : 'Reset your password'}</h1>
    {done ? <><p>Your password is ready. Sign in again to continue.</p><button className="primary google-login" onClick={returnToLogin}>Continue to sign in</button></> :
      !valid || requiresSession ? <><p>{requiresSession ? 'Open the setup email in the same browser where you are signed in with Google. If needed, sign in and request a new link.' : 'This link is invalid or has been removed. Request a new link.'}</p><a className="secondary google-login" href="/">Return to TargetMoney</a></> :
      <section className="password-auth"><form onSubmit={submit}>
        <label>New password<input type="password" autoComplete="new-password" required maxLength={256} value={password} onChange={e => setPassword(e.target.value)}/></label>
        <p className="modal-help">Use 15–128 characters. A long, unique passphrase is recommended.</p>
        <label>Confirm password<input type="password" autoComplete="new-password" required maxLength={256} value={confirmation} onChange={e => setConfirmation(e.target.value)}/></label>
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form><a className="secondary google-login" href="/">Cancel</a></section>}
    {error && <div className="error-banner" role="alert">{error}</div>}
  </div></div>
}

type SecurityStatus = { email: string; passwordSet: boolean; googleLinked: boolean; demo: boolean; emailAvailable: boolean }
export function AccountSecurity({ api }: { api: Api }) {
  const [status, setStatus] = useState<SecurityStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api('/auth/password/status').then(s => { if (active) setStatus(s) }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [])
  const sendLink = async () => {
    if (!status) return
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await post(api, status.passwordSet ? 'reset' : 'setup', status.passwordSet ? { email: status.email } : {})
      setMessage(result.message + (status.passwordSet ? '' : ' Open the link in this same signed-in browser.'))
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.') }
    finally { setBusy(false) }
  }
  return <section className="panel account-security">
    <h2>Sign-in methods</h2>
    {status ? <>
      <p><strong>Email:</strong> {status.email}</p>
      <p>Google sign-in: <strong>{status.googleLinked ? 'Connected' : 'Not connected'}</strong></p>
      <p>Password: <strong>{status.passwordSet ? 'Set' : 'Not set'}</strong></p>
      {status.demo ? <p>Passwords cannot be set on the shared demo account.</p> :
        !status.emailAvailable ? <p>Email delivery is not configured yet. Password setup and recovery are unavailable.</p> :
        (status.googleLinked || status.passwordSet) && <><p>{status.passwordSet ? 'Request a link to change your password. This signs out previous sessions.' : 'Add a password to sign in without Google. Your existing Google sign-in remains available.'}</p>
          <button className="primary" disabled={busy} onClick={sendLink}>{busy ? 'Sending…' : status.passwordSet ? 'Send password reset link' : 'Send password setup link'}</button></>}
    </> : !error && <p role="status">Loading sign-in methods…</p>}
    {message && <div className="success-banner" role="status">{message}</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
  </section>
}

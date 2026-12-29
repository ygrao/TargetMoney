import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

const root = ReactDOM.createRoot(document.getElementById('root')!)
const renderApp = () => root.render(<React.StrictMode><App /></React.StrictMode>)

// The original static-site URL remains a public entry point. Probe the API
// service's readiness so a rolling deploy cannot route users to an absent UI.
// This request contains no user credentials and transfers no authentication data.
async function start() {
  const configured = import.meta.env.VITE_API_URL
  if (import.meta.env.PROD && configured && /^https:\/\//i.test(configured)) {
    const api = new URL(configured)
    if (api.origin !== location.origin) {
      root.render(<div className="auth-screen"><p role="status">Opening TargetMoney…</p></div>)
      try {
        const response = await fetch(api.href.replace(/\/$/, '') + '/app-location', { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(65000) })
        if (response.ok) {
          const data = await response.json()
          if (data.ready && data.url === api.origin) {
            const destination = new URL(api.origin)
            destination.pathname = ['/auth/password','/auth/callback'].includes(location.pathname) ? location.pathname : '/'
            destination.search = location.search
            destination.hash = location.hash
            location.replace(destination.href)
            return
          }
        }
        // An old API during a deployment may not have this endpoint yet.
        if (response.status === 404) { renderApp(); return }
      } catch { /* Show a retry, never fall back to cross-site cookies. */ }
      root.render(<div className="auth-screen"><div className="auth-card"><h1>TargetMoney is starting</h1><p>Our server may be waking up. Try again in a moment.</p><button className="primary" onClick={()=>location.reload()}>Try again</button><a className="secondary google-login" href={api.origin}>Open TargetMoney directly</a></div></div>)
      return
    }
  }
  renderApp()
}
void start()

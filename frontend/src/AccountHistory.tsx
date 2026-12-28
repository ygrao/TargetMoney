import { useEffect, useState } from 'react'

export type Ledger = {
  currencyCode: string; openingBalance: string; currentBalance: string; ledgerBalance: string; reconciled: boolean;
  rows: { id: string; date: string; type: string; description: string; currencyCode: string; status: string; amount: string; balanceEffect: string; runningBalance: string | null }[]
}
const fmt = (amount: string, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(amount))
const normalize=(v:string)=>v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const displayType = (type: string) => type.toLowerCase().replace(/_/g, ' ')

export default function AccountHistory({ accountId, load, revision }: { accountId: string; load: (id: string) => Promise<Ledger>; revision: number }) {
  const [ledger, setLedger] = useState<Ledger | null>(null)
  const [error, setError] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [type, setType] = useState('')
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('newest')
  useEffect(() => {
    let cancelled = false
    setLedger(null); setError('')
    load(accountId).then(data => { if (!cancelled) setLedger(data) }).catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [accountId, revision])
  if (error) return <div className="error-banner" role="alert">{error}</div>
  if (!ledger) return <p role="status">Loading transactions…</p>
  const rows = ledger.rows.filter(r => {
    const d = new Date(r.date), date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    return (!from || date >= from) && (!to || date <= to) && (!type || r.type === type) && (!status || r.status === status) && normalize(r.description).includes(normalize(query))
  }).sort((a,b) => sort === 'description' ? a.description.localeCompare(b.description) : sort === 'oldest' ? new Date(a.date).getTime()-new Date(b.date).getTime() : new Date(b.date).getTime()-new Date(a.date).getTime())
  return <section className="account-history" aria-label="Account transaction history">
    <div className="history-summary"><span>Opening balance <strong>{fmt(ledger.openingBalance,ledger.currencyCode)}</strong></span><span>Current balance <strong>{fmt(ledger.currentBalance,ledger.currencyCode)}</strong></span></div>
    {!ledger.reconciled && <p className="currency-warning">Recorded movements total {fmt(ledger.ledgerBalance,ledger.currencyCode)} after opening balance. This differs from the stored current balance; historical running balances may be incomplete.</p>}
    <div className="transaction-filters">
      <label>Search description<input value={query} onChange={e=>setQuery(e.target.value)} /></label>
      <label>From<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>To<input type="date" min={from} value={to} onChange={e=>setTo(e.target.value)}/></label>
      <label>Type<select value={type} onChange={e=>setType(e.target.value)}><option value="">All types</option>{['INCOME','EXPENSE','TRANSFER','LOAN_REPAYMENT','REIMBURSEMENT'].map(t=><option key={t} value={t}>{displayType(t)}</option>)}</select></label>
      <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{Array.from(new Set(ledger.rows.map(r=>r.status))).map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Sort<select value={sort} onChange={e=>setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="description">Description A–Z</option></select></label>
      <button className="secondary" onClick={()=>{setQuery('');setFrom('');setTo('');setType('');setStatus('');setSort('newest')}}>Clear filters</button>
    </div>
    <p className="modal-help">Expected and unpaid movements do not change the running balance.</p>
    <h3 className="results-heading">Results · {rows.length}</h3>
    {rows.length ? <div className="ledger-list">{rows.map(r=><article className="ledger-row" key={r.id}>
      <div><strong>{r.description}</strong><small>{new Date(r.date).toLocaleDateString()} · {displayType(r.type)} · {r.status}</small></div>
      <div><small>{r.runningBalance === null ? 'Unposted amount' : 'Amount'}</small><strong>{fmt(r.amount,r.currencyCode)} <small>{r.currencyCode}</small></strong></div>
      <div><small>Running balance</small><strong>{r.runningBalance === null ? '—' : fmt(r.runningBalance,ledger.currencyCode)}</strong></div>
    </article>)}</div> : <div className="empty-row">No matching transactions.</div>}
  </section>
}

import { FormEvent, useEffect, useState } from 'react'

type Api = (path: string, init?: RequestInit) => Promise<any>
type Pricing = {
  version: number
  monthlyAmountMinor: number
  monthlyEnabled: boolean
  annualAmountMinor: number
  annualEnabled: boolean
  introAmountMinor: number
  introEnabled: boolean
  introEndsAt: string | null
}
type Draft = {
  monthly: string; monthlyEnabled: boolean
  annual: string; annualEnabled: boolean
  intro: string; introEnabled: boolean
  expiry: string
}
type AmountKey = 'monthly' | 'annual' | 'intro'
type EnabledKey = 'monthlyEnabled' | 'annualEnabled' | 'introEnabled'
const localDate = (value: string) => {
  const d = new Date(value)
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
const asDraft = (config: Pricing): Draft => ({
  monthly: (config.monthlyAmountMinor / 100).toFixed(2), monthlyEnabled: config.monthlyEnabled,
  annual: (config.annualAmountMinor / 100).toFixed(2), annualEnabled: config.annualEnabled,
  intro: (config.introAmountMinor / 100).toFixed(2), introEnabled: config.introEnabled,
  expiry: config.introEndsAt ? localDate(config.introEndsAt) : '',
})
function cents(value: string) {
  const match = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) throw new Error('Enter a valid AUD amount with no more than two decimal places.')
  const amount = Number(match[1])*100 + Number((match[2]||'').padEnd(2,'0'))
  if (!Number.isSafeInteger(amount) || amount<1 || amount>99999999) throw new Error('Prices must be positive AUD amounts.')
  return amount
}
const money = (value: number) => 'A$' + (value/100).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2})
const options: { amount: AmountKey; enabled: EnabledKey; label: string; interval: string }[] = [
  {amount:'intro',enabled:'introEnabled',label:'Introductory annual',interval:'year'},
  {amount:'monthly',enabled:'monthlyEnabled',label:'Standard monthly',interval:'month'},
  {amount:'annual',enabled:'annualEnabled',label:'Standard annual',interval:'year'},
]

export default function PricingManagement({api,onSaved}:{api:Api;onSaved:()=>void}) {
  const [original,setOriginal] = useState<Pricing|null>(null)
  const [draft,setDraft] = useState<Draft|null>(null)
  const [loading,setLoading] = useState(true)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [revision,setRevision] = useState(0)
  useEffect(()=>{
    let live=true
    setLoading(true);setError('');setNotice('')
    api('/platform/pricing').then((data:Pricing)=>{if(live){setOriginal(data);setDraft(asDraft(data))}}).catch(e=>{if(live)setError(e.message||'Could not load pricing.')}).finally(()=>{if(live)setLoading(false)})
    return ()=>{live=false}
  },[revision])
  const save=async(event:FormEvent)=>{
    event.preventDefault();if(!draft||!original||busy)return
    setError('');setNotice('');setBusy(true)
    try {
      const originalDate=original.introEndsAt?localDate(original.introEndsAt):''
      const introEndsAt=draft.expiry?(draft.expiry===originalDate?original.introEndsAt:new Date(draft.expiry+'T23:59:59.999').toISOString()):null
      const body={version:original.version,monthlyAmountMinor:cents(draft.monthly),monthlyEnabled:draft.monthlyEnabled,annualAmountMinor:cents(draft.annual),annualEnabled:draft.annualEnabled,introAmountMinor:cents(draft.intro),introEnabled:draft.introEnabled,introEndsAt}
      const result:Pricing=await api('/platform/pricing',{method:'PATCH',body:JSON.stringify(body)})
      setOriginal(result);setDraft(asDraft(result));setNotice('Pricing saved. Changes apply to the advertised billing options.');onSaved()
    }catch(e){setError(e instanceof Error?e.message:'Could not save pricing.')}
    finally{setBusy(false)}
  }
  // Display the saved availability beside the editable fields so the owner can
  // distinguish active configuration from unsaved draft changes.
  const savedOptions=original?options.map(option=>{
    const expired=option.amount==='intro'&&original.introEndsAt!==null&&new Date(original.introEndsAt)<=new Date()
    const enabled=original[option.enabled]
    const amount=option.amount==='intro'?original.introAmountMinor:option.amount==='annual'?original.annualAmountMinor:original.monthlyAmountMinor
    return {...option,amountMinor:amount,status:!enabled?'Disabled':expired?'Expired':'Enabled'}
  }):[]
  return <section className="panel pricing-management">
    <div className="panel-heading"><div><h2>Pricing Management</h2><p>Premium billing options · AUD · Includes applicable GST</p></div><button type="button" className="secondary" disabled={busy||loading} onClick={()=>setRevision(r=>r+1)}>Reload pricing</button></div>
    <p className="sharing-note">Live payments are disabled. All prices include applicable GST. Changes apply to new checkouts only; existing renewal prices and access remain unchanged.</p>
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {notice&&<div className="success-banner" role="status">{notice}</div>}
    {loading?<p role="status">Loading pricing…</p>:draft&&original?<form className="pricing-form" onSubmit={save}>
      <div className="pricing-grid">{savedOptions.map(option=><section className="pricing-option" key={option.amount}>
        <div className="pricing-option-heading"><h3>{option.label}</h3><span className={'pricing-status'+(option.status==='Enabled'?' enabled':'')}>{option.status}</span></div>
        <small>Saved price: {money(option.amountMinor)}/{option.interval}</small>
        <label>{option.label} price (AUD)<input type="number" inputMode="decimal" min="0.01" max="999999.99" step="0.01" required disabled={busy} value={draft[option.amount]} onChange={e=>setDraft(d=>d?{...d,[option.amount]:e.target.value}:d)}/></label>
        <label className="pricing-toggle"><input type="checkbox" checked={draft[option.enabled]} disabled={busy} onChange={e=>setDraft(d=>d?{...d,[option.enabled]:e.target.checked}:d)}/> Enable {option.label.toLowerCase()} option</label>
        {option.amount==='intro'&&<><label>Offer expiry date (optional)<input type="date" value={draft.expiry} disabled={busy} onChange={e=>setDraft(d=>d?{...d,expiry:e.target.value}:d)}/></label><small>Ends at the end of the selected day in your browser's timezone. Leave blank for no expiry. Expiry only ends the offer for new sign-ups; it does not enable the standard price or change existing renewal prices.</small></>}
      </section>)}</div>
      <div className="admin-filter-actions"><button type="submit" className="primary" disabled={busy||JSON.stringify(draft)===JSON.stringify(asDraft(original))}>{busy?'Saving…':'Save pricing'}</button><button type="button" className="secondary" disabled={busy} onClick={()=>{setDraft(asDraft(original));setNotice('');setError('')}}>Reset changes</button></div>
    </form>:null}
  </section>
}

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'

type Api = (path: string, init?: RequestInit) => Promise<any>
type Tier = 'FREE' | 'PREMIUM'
type Plan = { tier: Tier; name: string; description: string; price: { amountMinor: number; currency: string | null; interval: string | null } | null; features: string[] }
type Offer = {code:string;amountMinor:number;currency:'AUD';interval:'MONTH'|'YEAR';introductory:boolean;offerEndsAt:string|null}
type SubscriptionInfo = {
  current: { tier: Tier; status: string; paidRecord: { tier: Tier; status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; grantType: 'MANUAL' | 'COMPLIMENTARY' | null; testMode?: boolean } | null }
  plans: Plan[]
  pricing?: {currency:'AUD';offers:Offer[]}
  billingAvailable: boolean
  billing?: { testMode: boolean; checkoutAvailable: boolean; portalAvailable: boolean; taxSetupPending?: boolean }
  restrictionsActive: boolean
  workspaceRestrictionsActive?: boolean
}

export const planName = (tier: Tier) => tier === 'PREMIUM' ? 'Premium' : 'Free'

export default function Subscriptions({ api }: { api: Api }) {
  const [info, setInfo] = useState<SubscriptionInfo | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [returned] = useState(()=>new URLSearchParams(window.location.search).get('billing'))
  const refresh = async () => { try { setInfo(await api('/subscriptions')); setError('') } catch (e:any) { setError(e.message || 'Could not refresh subscription.') } }
  const redirect = async (path:string, offer?:Offer) => {
    setBusy(true);setError('')
    try {
      const result=await api(path,{method:'POST',...(offer?{body:JSON.stringify({offerCode:offer.code,amountMinor:offer.amountMinor})}:{})})
      const url=new URL(result.url)
      if(url.protocol!=='https:'||!['checkout.stripe.com','billing.stripe.com'].includes(url.hostname))throw new Error('Invalid Stripe link')
      window.location.assign(url.href)
    } catch(e:any) {setError(e.message||'Unable to open Stripe. Try again.');setBusy(false)}
  }
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let checks=0
    const load=async()=>{try {const data=await api('/subscriptions');if(active){setInfo(data);setError('');if((returned==='success'||returned==='returned')&&++checks<8)timer=setTimeout(load,2000)}}catch(e:any){if(active)setError(e.message||'Could not load subscription plans.')}}
    void load()
    if(returned){const url=new URL(window.location.href);url.searchParams.delete('billing');window.history.replaceState(null,'',url)}
    return () => { active = false; if(timer)clearTimeout(timer) }
  }, [])
  if (!info) return <section className="panel">{error ? <div className="error-banner" role="alert">{error}</div> : <p role="status">Loading subscription plans…</p>}</section>
  return <div className="subscription-page">
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {returned==='success'&&<p role="status" className="sharing-note">{info.current.tier==='PREMIUM'&&info.current.paidRecord?.testMode?'Test payment confirmed. Premium is active.':'Checking test payment confirmation. Premium activates only after Stripe verifies payment.'}</p>}
    {returned==='cancelled'&&<p role="status" className="sharing-note">Checkout closed. You can resume an open checkout.</p>}
    {info.billing?.testMode&&<section className="panel"><h3>Stripe test mode</h3><p>Test payments only. No real money will be charged.</p>{info.billing.taxSetupPending&&<p>Tax setup pending. Test checkout is unavailable until configured.</p>}<button className="secondary" disabled={busy} onClick={()=>void refresh()}>Refresh subscription</button></section>}
    <section className="panel subscription-current">
      <div><small>Current subscription</small><h2>{planName(info.current.tier)}</h2></div>
      <span className="subscription-current-status">{info.current.tier === 'FREE' ? 'No subscription fee' : info.current.status === 'TRIALING' ? 'Trial' : 'Active'}</span>
      {info.current.paidRecord?.testMode&&<p>Stripe test subscription · {info.current.paidRecord.status.replaceAll('_',' ').toLowerCase()}</p>}
      {info.billing?.portalAvailable&&<button className="secondary" disabled={busy} onClick={()=>void redirect('/subscriptions/portal')}>Manage test billing</button>}
      {info.current.tier!=='FREE' && info.current.paidRecord?.grantType && <p>{info.current.paidRecord.grantType==='COMPLIMENTARY'?'Complimentary access':'Manually assigned access'} · No automatic renewal</p>}
      {info.current.paidRecord?.currentPeriodEnd && <p>{info.current.paidRecord.cancelAtPeriodEnd ? 'Paid access ends' : 'Paid period ends'}: {new Date(info.current.paidRecord.currentPeriodEnd).toLocaleDateString()}</p>}
      {info.current.tier === 'FREE' && info.current.paidRecord && <p>Paid access is not currently active.</p>}
    </section>
    <div className="subscription-plans" aria-label="Compare subscription plans">
      {info.plans.map(plan => <article key={plan.tier} className={'panel plan-card'+(plan.tier===info.current.tier?' selected-plan':'')}>
        <div className="plan-title"><h2>{plan.name}</h2>{plan.tier === info.current.tier && <span className="plan-current-tag">Current plan</span>}</div>
        <p className="plan-description">{plan.description}</p>
        {plan.tier==='FREE'?<strong className="plan-price">Free</strong>:<div className="plan-offers">{info.pricing?.offers.length?info.pricing.offers.map(offer=><div className="plan-offer" key={offer.code}><small>{offer.introductory?'Introductory annual':offer.interval==='MONTH'?'Monthly':'Annual'}</small><strong className="plan-price">A${(offer.amountMinor/100).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2})}/{offer.interval==='MONTH'?'month':'year'}</strong><small>Includes applicable GST</small>{offer.offerEndsAt&&<small>Offer ends {new Date(offer.offerEndsAt).toLocaleString('en-AU',{dateStyle:'medium',timeStyle:'short'})}</small>}{info.billing?.checkoutAvailable&&<><small>Renews at this price until cancelled.</small><button className="primary" disabled={busy} onClick={()=>void redirect('/subscriptions/checkout',offer)}>{busy?'Opening Stripe…':'Start test checkout'}</button></>}</div>):<strong className="plan-price">{info.pricing?'No paid billing options currently offered':'Pricing to be announced'}</strong>}</div>}
        <ul className="plan-features">{plan.features.map(feature => <li key={feature}><Check size={17} aria-hidden="true"/><span>{feature}</span></li>)}</ul>
        {plan.tier !== 'FREE' && !info.billing?.checkoutAvailable && !info.billing?.portalAvailable && <div className="plan-availability">Not available for purchase yet</div>}
      </article>)}
    </div>
    {(!info.billing?.testMode || !info.restrictionsActive) && <section className="panel subscription-note">
      <h3>Development preview</h3>
      <p>Plan limits and sharing are active. Live payments and automatic renewals are not yet available.</p>
    </section>}
  </div>
}

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'

type Api = (path: string, init?: RequestInit) => Promise<any>
type Tier = 'FREE' | 'PREMIUM'
type Plan = { tier: Tier; name: string; description: string; price: { amountMinor: number; currency: string | null; interval: string | null } | null; features: string[] }
type Offer = {code:string;amountMinor:number;currency:'AUD';interval:'MONTH'|'YEAR';introductory:boolean;offerEndsAt:string|null}
type SubscriptionInfo = {
  current: { tier: Tier; status: string; paidRecord: { tier: Tier; status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; grantType: 'MANUAL' | 'COMPLIMENTARY' | null } | null }
  plans: Plan[]
  pricing?: {currency:'AUD';offers:Offer[]}
  billingAvailable: boolean
  restrictionsActive: boolean
  workspaceRestrictionsActive?: boolean
}

export const planName = (tier: Tier) => tier === 'PREMIUM' ? 'Premium' : 'Free'

export default function Subscriptions({ api }: { api: Api }) {
  const [info, setInfo] = useState<SubscriptionInfo | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api('/subscriptions').then(data => { if (active) setInfo(data) }).catch(e => { if (active) setError(e.message || 'Could not load subscription plans.') })
    return () => { active = false }
  }, [])
  if (!info) return <section className="panel">{error ? <div className="error-banner" role="alert">{error}</div> : <p role="status">Loading subscription plans…</p>}</section>
  return <div className="subscription-page">
    <section className="panel subscription-current">
      <div><small>Current subscription</small><h2>{planName(info.current.tier)}</h2></div>
      <span className="subscription-current-status">{info.current.tier === 'FREE' ? 'No subscription fee' : info.current.status === 'TRIALING' ? 'Trial' : 'Active'}</span>
      {info.current.tier!=='FREE' && info.current.paidRecord?.grantType && <p>{info.current.paidRecord.grantType==='COMPLIMENTARY'?'Complimentary access':'Manually assigned access'} · No automatic renewal</p>}
      {info.current.paidRecord?.currentPeriodEnd && <p>{info.current.paidRecord.cancelAtPeriodEnd ? 'Paid access ends' : 'Paid period ends'}: {new Date(info.current.paidRecord.currentPeriodEnd).toLocaleDateString()}</p>}
      {info.current.tier === 'FREE' && info.current.paidRecord && <p>Paid access is not currently active.</p>}
    </section>
    <div className="subscription-plans" aria-label="Compare subscription plans">
      {info.plans.map(plan => <article key={plan.tier} className={'panel plan-card'+(plan.tier===info.current.tier?' selected-plan':'')}>
        <div className="plan-title"><h2>{plan.name}</h2>{plan.tier === info.current.tier && <span className="plan-current-tag">Current plan</span>}</div>
        <p className="plan-description">{plan.description}</p>
        {plan.tier==='FREE'?<strong className="plan-price">Free</strong>:<div className="plan-offers">{info.pricing?.offers.length?info.pricing.offers.map(offer=><div className="plan-offer" key={offer.code}><small>{offer.introductory?'Introductory annual':offer.interval==='MONTH'?'Monthly':'Annual'}</small><strong className="plan-price">A${(offer.amountMinor/100).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2})}/{offer.interval==='MONTH'?'month':'year'}</strong>{offer.offerEndsAt&&<small>Offer ends {new Date(offer.offerEndsAt).toLocaleString('en-AU',{dateStyle:'medium',timeStyle:'short'})}</small>}</div>):<strong className="plan-price">{info.pricing?'No paid billing options currently offered':'Pricing to be announced'}</strong>}</div>}
        <ul className="plan-features">{plan.features.map(feature => <li key={feature}><Check size={17} aria-hidden="true"/><span>{feature}</span></li>)}</ul>
        {plan.tier !== 'FREE' && <div className="plan-availability">Not available for purchase yet</div>}
      </article>)}
    </div>
    {(!info.billingAvailable || !info.restrictionsActive) && <section className="panel subscription-note">
      <h3>Development preview</h3>
      <p>Plan limits and sharing are active. Paid checkout and automatic renewals are not yet available.</p>
    </section>}
  </div>
}

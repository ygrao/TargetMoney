import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { Prisma, StripeTestCheckout, Subscription, SubscriptionStatus } from '@prisma/client'
import { randomUUID } from 'crypto'
import Stripe from 'stripe'
import { PrismaService } from '../prisma/prisma.service'
import { appUrl } from '../auth/app-origin'
import { effectivePlatformRole, isDemoAccount } from '../platform/platform-roles'
import { effectiveTier } from './plans'
import { publicPricing, readPricing } from './pricing'
import { testBillingConfig, testBillingAllowed, testBillingTaxCode } from './test-billing-config'

type TestAccount = { id: string; email: string; platformRole: 'USER' | 'ADMIN'; accountStatus: string; subscription: Subscription | null }
const terminal = (s: Subscription | null) => s?.status === 'CANCELED'
export function billingAccess(user: TestAccount) {
  const allowed = testBillingAllowed(user.id) && user.accountStatus === 'ACTIVE' && !isDemoAccount(user.email) && (effectivePlatformRole(user) === 'USER' || user.subscription?.testMode === true)
  const s = user.subscription
  const external = Boolean(s?.providerSubscriptionId || s?.providerCustomerId)
  return {
    testMode: allowed,
    taxSetupPending: allowed && !testBillingTaxCode(),
    checkoutAvailable: allowed && !!testBillingTaxCode() && effectiveTier(s) === 'FREE' && (!external || (s?.testMode === true && terminal(s))),
    portalAvailable: allowed && s?.testMode === true && !!s.providerCustomerId,
  }
}

function client() {
  const cfg = testBillingConfig()
  if (!cfg) throw new ServiceUnavailableException('Test billing is not configured')
  return new Stripe(cfg.secretKey, { apiVersion: '2024-12-18.acacia', timeout: 8000, maxNetworkRetries: 0 })
}
function idOf(value: string | { id: string } | null | undefined) { return typeof value === 'string' ? value : value?.id }
function stripeUrl(value: string | null, kind: 'checkout' | 'billing') {
  if (!value) throw new ServiceUnavailableException('Stripe did not return a payment link')
  const u = new URL(value)
  if (u.protocol !== 'https:' || u.hostname !== kind + '.stripe.com') throw new ServiceUnavailableException('Invalid Stripe redirect')
  return { url: u.href }
}
function rejectProvider(): never { throw new ServiceUnavailableException('Stripe is temporarily unavailable. Please try again.') }
async function stripeCall<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch { return rejectProvider() }
}
const txOptions = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000, maxWait: 5000 }
const userSelect = { id: true, email: true, accountStatus: true, platformRole: true, subscription: true } as const

export function checkoutParameters(attempt: StripeTestCheckout): Stripe.Checkout.SessionCreateParams {
  if (!attempt.taxCode) throw new ConflictException('Earlier checkout has no confirmed tax classification. Contact support.')
  const metadata = { targetmoney_attempt_id: attempt.attemptId, targetmoney_user_id: attempt.userId }
  const back = appUrl()
  return {
    mode: 'subscription', payment_method_types: ['card'], client_reference_id: attempt.userId,
    automatic_tax: { enabled: true },
    billing_address_collection: 'required',
    ...(attempt.customerId ? { customer: attempt.customerId, customer_update: { address: 'auto' } } : { customer_email: attempt.checkoutEmail }),
    expires_at: Math.floor(attempt.expiresAt.getTime() / 1000),
    success_url: back + '/?billing=success', cancel_url: back + '/?billing=cancelled',
    line_items: [{ quantity: 1, price_data: { currency: 'aud', unit_amount: attempt.amountMinor,
      tax_behavior: 'inclusive', product_data: { name: 'TargetMoney Premium (TEST)', tax_code: attempt.taxCode }, recurring: { interval: attempt.interval === 'YEAR' ? 'year' : 'month' } } }],
    metadata, subscription_data: { metadata },
  }
}

export function verifiedState(sub: Stripe.Subscription, attempt: StripeTestCheckout, now = new Date()) {
  if (sub.livemode !== false || sub.metadata.targetmoney_attempt_id !== attempt.attemptId || sub.metadata.targetmoney_user_id !== attempt.userId)
    throw new ConflictException('Subscription ownership could not be verified')
  const customer = idOf(sub.customer)
  const item = sub.items.data[0]
  if (!customer || (attempt.customerId && attempt.customerId !== customer) || (attempt.stripeSubscriptionId && attempt.stripeSubscriptionId !== sub.id) ||
      sub.items.data.length !== 1 || sub.items.has_more || item.quantity !== 1 || item.price.currency !== 'aud' ||
      item.price.unit_amount !== attempt.amountMinor || item.price.recurring?.interval !== (attempt.interval === 'YEAR' ? 'year' : 'month') ||
      item.price.recurring.interval_count !== 1) throw new ConflictException('Subscription price or customer did not match checkout')
  if (attempt.taxCode && (item.price.tax_behavior !== 'inclusive' || !sub.automatic_tax?.enabled))
    throw new ConflictException('Subscription tax pricing did not match checkout')
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null
  const paid = invoice && invoice.livemode === false && invoice.status === 'paid' && invoice.paid === true &&
    (!attempt.taxCode || (invoice.automatic_tax?.enabled === true && invoice.automatic_tax.status === 'complete' && !!invoice.customer_address?.country)) &&
    invoice.currency === 'aud' && invoice.amount_paid === attempt.amountMinor && idOf(invoice.subscription) === sub.id && idOf(invoice.customer) === customer &&
    // A previously paid invoice must never authorize a new, unpaid renewal period.
    invoice.lines?.data.some(line => !line.proration && line.type === 'subscription' && line.price?.id === item.price.id &&
      line.amount === attempt.amountMinor && line.period.end === sub.current_period_end &&
      (!attempt.taxCode || (line.tax_amounts?.every(t => t.inclusive) &&
        (invoice.customer_address?.country !== 'AU' || (line.tax_amounts.length > 0 &&
          line.tax_amounts.every(t => t.taxability_reason && !['not_collecting','not_supported'].includes(t.taxability_reason)))))))
  const end = new Date(sub.current_period_end * 1000)
  const statuses: Partial<Record<Stripe.Subscription.Status, SubscriptionStatus>> = { past_due:'PAST_DUE', unpaid:'UNPAID', paused:'PAUSED', canceled:'CANCELED', incomplete_expired:'CANCELED' }
  // Never activate based on a Checkout redirect, an unpaid invoice, or a trial.
  const status: SubscriptionStatus = sub.status === 'active' && paid && Number.isFinite(end.getTime()) && end > now ? 'ACTIVE' : statuses[sub.status] || 'INCOMPLETE'
  return { tier: 'PREMIUM' as const, status, currentPeriodEnd: status === 'ACTIVE' ? end : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end, grantType: null, testMode: true,
    providerCustomerId: customer, providerSubscriptionId: sub.id }
}

@Injectable()
export class StripeBillingService {
  constructor(private readonly prisma: PrismaService) {}
  protected stripeClient() { return client() }

  async startCheckout(userId: string, body: unknown) {
    if (!testBillingAllowed(userId)) throw new ForbiddenException('Test checkout is not available for this account')
    const b = body as { offerCode?: unknown; amountMinor?: unknown }
    if (!b || typeof b.offerCode !== 'string' || !Number.isSafeInteger(b.amountMinor) || Object.keys(b).some(k => !['offerCode','amountMinor'].includes(k)))
      throw new BadRequestException('Choose an available Premium offer')
    const taxCode = testBillingTaxCode()
    if (!taxCode) throw new ServiceUnavailableException('Stripe Tax setup is incomplete. Contact support.')
    const stripe = this.stripeClient()
    // Check sandbox setup before creating or resuming a chargeable session.
    const [settings, registrations] = await stripeCall(() => Promise.all([
      stripe.tax.settings.retrieve(), stripe.tax.registrations.list({status:'active', limit:100}),
    ]))
    if (settings.livemode !== false || settings.status !== 'active' ||
        settings.head_office?.address.country !== 'AU' || !registrations.data.some(r =>
          r.livemode === false && r.country === 'AU' && r.status === 'active'))
      throw new ServiceUnavailableException('Stripe Tax setup is incomplete. Contact support.')
    // Reserve a durable request before contacting Stripe. All retries share the
    // exact price, expiry and idempotency key including across service restarts.
    let attempt: StripeTestCheckout
    try {
      attempt = await this.prisma.$transaction(async tx => {
        const user = await tx.user.findUnique({ where:{id:userId}, select:userSelect })
        if (!user || !billingAccess(user).checkoutAvailable || effectivePlatformRole(user) !== 'USER')
          throw new ConflictException('This account cannot start a new checkout. Manage your existing access instead.')
        const existing = await tx.stripeTestCheckout.findUnique({where:{userId}})
        const offer = publicPricing(await readPricing(tx)).offers.find(o=>o.code===b.offerCode)
        if (!offer || offer.amountMinor !== b.amountMinor) throw new ConflictException('The price or offer changed. Refresh the subscription page.')
        if (existing) {
          const canceled = terminal(user.subscription) && existing.stripeSubscriptionId === user.subscription?.providerSubscriptionId
          if (!canceled) {
            if (existing.offerCode !== offer.code || existing.amountMinor !== offer.amountMinor) throw new ConflictException('A checkout is already pending. Wait for it to expire or finish it.')
            // Stripe requires expiry >=30min when creating a session. If an
            // earlier request had uncertain outcome, never replace it before expiry.
            // An unrecorded session could have completed before a crash. Never
            // rotate an uncertain reservation on the basis of local time alone.
            if (!existing.taxCode) throw new ConflictException('Earlier checkout has no confirmed tax classification. Contact support.')
            return existing
          }
        }
        const data = { attemptId:randomUUID(), offerCode:offer.code, amountMinor:offer.amountMinor, interval:offer.interval,
          taxCode, checkoutEmail:user.email, customerId:user.subscription?.testMode ? user.subscription.providerCustomerId : null,
          expiresAt:new Date(Math.floor(Date.now()/1000)*1000 + 2*60*60*1000), sessionId:null, stripeSubscriptionId:null }
        return tx.stripeTestCheckout.upsert({ where:{userId}, create:{userId,...data}, update:data })
      }, txOptions)
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2034'].includes(error.code)) throw new ConflictException('Checkout changed. Please try again.')
      throw error
    }
    if (attempt.sessionId) {
      const session = await stripeCall(()=>stripe.checkout.sessions.retrieve(attempt.sessionId!))
      if (session.livemode !== false) throw new ConflictException('Invalid test checkout')
      if (session.status === 'open') return stripeUrl(session.url, 'checkout')
      if (session.status === 'expired') {
        await this.prisma.stripeTestCheckout.deleteMany({where:{attemptId:attempt.attemptId,stripeSubscriptionId:null}})
        throw new ConflictException('The earlier checkout expired. Please try again.')
      }
      throw new ConflictException('Payment confirmation is pending. Refresh your subscription shortly.')
    }
    if (attempt.expiresAt <= new Date()) throw new ConflictException('A checkout could not be confirmed. Contact support to check it before retrying.')
    const session = await stripeCall(()=>stripe.checkout.sessions.create(checkoutParameters(attempt), {idempotencyKey:'tm-test-checkout-'+attempt.attemptId}))
    if (session.livemode !== false || session.metadata?.targetmoney_attempt_id !== attempt.attemptId) throw new ConflictException('Invalid test checkout')
    const saved = await this.prisma.stripeTestCheckout.updateMany({where:{attemptId:attempt.attemptId},data:{sessionId:session.id}})
    if (saved.count !== 1) throw new ConflictException('Checkout changed. Please refresh.')
    return stripeUrl(session.url,'checkout')
  }

  async portal(userId: string) {
    const user = await this.prisma.user.findUnique({where:{id:userId},select:userSelect})
    if (!user || !billingAccess(user).portalAvailable) throw new ForbiddenException('No Stripe test billing account is available')
    const cfg = testBillingConfig()!
    const stripe = this.stripeClient()
    const session = await stripeCall(()=>stripe.billingPortal.sessions.create({
      customer:user.subscription!.providerCustomerId!, return_url:appUrl()+'/?billing=returned',
      ...(cfg.portalConfiguration ? {configuration:cfg.portalConfiguration}:{}),
    }))
    if (session.livemode !== false) throw new ConflictException('Invalid test billing portal')
    return stripeUrl(session.url,'billing')
  }

  async webhook(raw: Buffer | undefined, signature: string | undefined) {
    const cfg = testBillingConfig()
    if (!cfg) throw new ServiceUnavailableException('Stripe test webhooks are disabled')
    if (!raw || !signature) throw new BadRequestException('Missing Stripe signature')
    const stripe = this.stripeClient()
    let event: Stripe.Event
    try { event = stripe.webhooks.constructEvent(raw, signature, cfg.webhookSecret) }
    catch { throw new BadRequestException('Invalid Stripe signature') }
    if (event.livemode !== false) throw new BadRequestException('Live events are not accepted')
    if (event.type === 'checkout.session.expired') {
      const session = event.data.object
      if (session.livemode === false && session.metadata?.targetmoney_attempt_id)
        await this.prisma.stripeTestCheckout.deleteMany({where:{attemptId:session.metadata.targetmoney_attempt_id,userId:session.metadata.targetmoney_user_id || '',stripeSubscriptionId:null,OR:[{sessionId:session.id},{sessionId:null}]}})
      return {received:true}
    }
    let subId: string | undefined
    switch(event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        subId=idOf(event.data.object.subscription); break
      case 'invoice.paid':
      case 'invoice.payment_failed':
      case 'invoice.payment_action_required': {
        // Accept invoice IDs from either the legacy or Basil+ event schema.
        const invoice=event.data.object as Stripe.Invoice & {parent?:{subscription_details?:{subscription?:string}}}
        subId=idOf(invoice.subscription) || invoice.parent?.subscription_details?.subscription; break
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        subId=event.data.object.id; break
      default: return {received:true}
    }
    if (!subId || !subId.startsWith('sub_')) return {received:true}
    // Fetch the current provider snapshot inside a serializable transaction.
    // Duplicate and out-of-order events converge; conflicts cause Stripe retry.
    const initial = await stripeCall(()=>stripe.subscriptions.retrieve(subId!))
    const attemptId = initial.metadata.targetmoney_attempt_id
    if (!attemptId) return {received:true}
    await this.prisma.$transaction(async tx => {
      const attempt = await tx.stripeTestCheckout.findUnique({where:{attemptId}})
      if (!attempt) return
      const sub = await stripeCall(()=>stripe.subscriptions.retrieve(subId!,{expand:['latest_invoice']}))
      if (sub.livemode !== false) throw new BadRequestException('Live subscriptions are not accepted')
      const user = await tx.user.findUnique({where:{id:attempt.userId},select:userSelect})
      if (!user || isDemoAccount(user.email)) return
      const state = verifiedState(sub,attempt)
      // Do not touch non-Stripe grants; reservation and admin write are serialized.
      if (user.subscription && !user.subscription.testMode && (effectiveTier(user.subscription) !== 'FREE' || user.subscription.providerCustomerId || user.subscription.providerSubscriptionId))
        throw new ConflictException('Existing subscription cannot be replaced')
      await tx.stripeTestCheckout.update({where:{attemptId},data:{stripeSubscriptionId:sub.id,customerId:state.providerCustomerId}})
      await tx.subscription.upsert({where:{userId:attempt.userId},create:{userId:attempt.userId,...state},update:state})
    },txOptions)
    return {received:true}
  }
}

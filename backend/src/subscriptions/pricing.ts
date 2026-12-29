import { BadRequestException } from '@nestjs/common'
import { Prisma, SubscriptionPricing } from '@prisma/client'

export type PricingConfig = {
  version: number
  monthlyAmountMinor: number
  monthlyEnabled: boolean
  annualAmountMinor: number
  annualEnabled: boolean
  introAmountMinor: number
  introEnabled: boolean
  introEndsAt: string | null
}
export const pricingId = 'premium'
export const initialPricing: Readonly<PricingConfig> = Object.freeze({
  version: 0,
  monthlyAmountMinor: 200,
  monthlyEnabled: false,
  annualAmountMinor: 1700,
  annualEnabled: false,
  introAmountMinor: 1200,
  introEnabled: true,
  // An end date has not been specified. The owner may set one later.
  introEndsAt: null,
})

export function viewPricing(row: SubscriptionPricing | null): PricingConfig {
  if (!row) return { ...initialPricing }
  const { version, monthlyAmountMinor, monthlyEnabled, annualAmountMinor, annualEnabled, introAmountMinor, introEnabled, introEndsAt } = row
  return { version, monthlyAmountMinor, monthlyEnabled, annualAmountMinor, annualEnabled, introAmountMinor, introEnabled, introEndsAt: introEndsAt?.toISOString() ?? null }
}

export async function readPricing(db: Prisma.TransactionClient): Promise<PricingConfig> {
  return viewPricing(await db.subscriptionPricing.findUnique({ where: { id: pricingId } }))
}

export type PublicOffer = {
  code: 'INTRO_ANNUAL' | 'MONTHLY' | 'ANNUAL'
  amountMinor: number
  currency: 'AUD'
  interval: 'MONTH' | 'YEAR'
  introductory: boolean
  offerEndsAt: string | null
}

export function publicPricing(config: PricingConfig, now = new Date()) {
  const offers: PublicOffer[] = []
  const add = (code: PublicOffer['code'], amountMinor: number, interval: PublicOffer['interval'], introductory = false, offerEndsAt: string | null = null) => {
    offers.push({ code, amountMinor, currency: 'AUD', interval, introductory, offerEndsAt })
  }
  if (config.introEnabled && (!config.introEndsAt || new Date(config.introEndsAt) > now)) add('INTRO_ANNUAL', config.introAmountMinor, 'YEAR', true, config.introEndsAt)
  if (config.monthlyEnabled) add('MONTHLY', config.monthlyAmountMinor, 'MONTH')
  if (config.annualEnabled) add('ANNUAL', config.annualAmountMinor, 'YEAR')
  return { currency: 'AUD' as const, offers }
}

// All amounts are integer cents. The currency and billing intervals are fixed
// on the server; caller-supplied provider IDs, currency, etc. are not accepted.
export function pricingChange(input: unknown): PricingConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Enter pricing settings')
  const body = input as Record<string, unknown>
  const allowed = Object.keys(initialPricing)
  if (Object.keys(body).some(k => !allowed.includes(k))) throw new BadRequestException('Unknown pricing field')
  const amount = (name: string, label: string) => {
    const v = body[name]
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1 || v > 99999999) throw new BadRequestException(label + ' must be a positive amount in AUD cents')
    return v
  }
  const enabled = (name: string) => {
    const v = body[name]
    if (typeof v !== 'boolean') throw new BadRequestException('Choose whether each billing option is enabled')
    return v
  }
  const version = body.version
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0 || version >= 2147483647) throw new BadRequestException('Invalid pricing version. Refresh and try again.')
  let introEndsAt: string | null = null
  if (body.introEndsAt !== null) {
    if (typeof body.introEndsAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.introEndsAt)) throw new BadRequestException('Choose a valid introductory offer expiry date or leave it blank')
    const date = new Date(body.introEndsAt)
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== body.introEndsAt) throw new BadRequestException('Choose a valid introductory offer expiry date')
    introEndsAt = date.toISOString()
  }
  const config: PricingConfig = {
    version, monthlyAmountMinor: amount('monthlyAmountMinor', 'Monthly price'), monthlyEnabled: enabled('monthlyEnabled'),
    annualAmountMinor: amount('annualAmountMinor', 'Annual price'), annualEnabled: enabled('annualEnabled'),
    introAmountMinor: amount('introAmountMinor', 'Introductory price'), introEnabled: enabled('introEnabled'), introEndsAt,
  }
  if (config.introEnabled && config.introAmountMinor >= config.annualAmountMinor) throw new BadRequestException('The introductory annual price must be lower than the standard annual price')
  return config
}

// This release cannot use live Stripe keys. Test entitlements are also limited
// to explicitly designated account IDs, and disappear when test mode is off.
export function testBillingConfig() {
  const secretKey = process.env.STRIPE_TEST_SECRET_KEY?.trim() || ''
  const webhookSecret = process.env.STRIPE_TEST_WEBHOOK_SECRET?.trim() || ''
  if (process.env.STRIPE_TEST_BILLING_ENABLED !== 'true' ||
      !/^(sk|rk)_test_\S+$/.test(secretKey) || !/^whsec_\S+$/.test(webhookSecret)) return null
  return { secretKey, webhookSecret, userIds: (process.env.STRIPE_TEST_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean),
    portalConfiguration: process.env.STRIPE_TEST_PORTAL_CONFIGURATION?.trim() || undefined }
}
export const testBillingUserIds = () => testBillingConfig()?.userIds || []
export const testBillingAllowed = (userId: string | undefined) => !!userId && testBillingUserIds().includes(userId)

// Set only after confirming the product's tax classification in Stripe.
export function testBillingTaxCode() {
  const code = process.env.STRIPE_TEST_TAX_CODE?.trim() || ''
  return /^txcd_\d{8}$/.test(code) ? code : null
}

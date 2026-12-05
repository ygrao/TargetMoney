const test = require('node:test')
const assert = require('node:assert/strict')
const { remainingAmount, applyForecastEvent, calculateEarningRequirement } = require('../dist/finance/finance-calculations.js')

test('remaining amount handles partial, full and excess payments', () => {
  assert.equal(remainingAmount(100, 35), 65)
  assert.equal(remainingAmount(100, 100), 0)
  assert.equal(remainingAmount(100, 120), 0)
})

test('confirmed income improves conservative and expected balances', () => {
  const result = applyForecastEvent({ conservative: 200, expected: 200 }, { type: 'INCOME', amount: 80, confirmed: true })
  assert.deepEqual(result, { conservative: 280, expected: 280 })
})

test('unconfirmed expected income improves expected balance only', () => {
  const result = applyForecastEvent({ conservative: 200, expected: 200 }, { type: 'INCOME', amount: 80, confirmed: false })
  assert.deepEqual(result, { conservative: 200, expected: 280 })
})

test('expenses and loan repayments reduce both forecast balances', () => {
  const expense = applyForecastEvent({ conservative: 200, expected: 240 }, { type: 'EXPENSE', amount: 50 })
  const repayment = applyForecastEvent(expense, { type: 'LOAN_REPAYMENT', amount: 25 })
  assert.deepEqual(repayment, { conservative: 125, expected: 165 })
})

test('earnings requirements deduct available funds and confirmed receipts once', () => {
  const result = calculateEarningRequirement(900, 300, 200, 350, 5)
  assert.equal(result.conservativeRequired, 400)
  assert.equal(result.expectedRequired, 250)
  assert.equal(result.conservativePerWorkday, 80)
  assert.equal(result.expectedPerWorkday, 50)
})

test('zero remaining workdays reports the full outstanding requirement', () => {
  const result = calculateEarningRequirement(500, 100, 50, 100, 0)
  assert.equal(result.conservativeRequired, 350)
  assert.equal(result.expectedRequired, 300)
  assert.equal(result.conservativePerWorkday, 350)
  assert.equal(result.expectedPerWorkday, 300)
})

test('negative or non-finite forecast event amounts are rejected', () => {
  assert.throws(() => applyForecastEvent({ conservative: 0, expected: 0 }, { type: 'EXPENSE', amount: -1 }), /non-negative/)
  assert.throws(() => applyForecastEvent({ conservative: 0, expected: 0 }, { type: 'EXPENSE', amount: Number.NaN }), /non-negative/)
})

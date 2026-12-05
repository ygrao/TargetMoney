export type ForecastEvent = { type: 'INCOME' | 'EXPENSE' | 'LOAN_REPAYMENT'; amount: number; confirmed?: boolean }
export type ForecastBalances = { conservative: number; expected: number }

export function remainingAmount(total: number, paid: number): number {
  return Math.max(0, Number((total - paid).toFixed(4)))
}

export function applyForecastEvent(current: ForecastBalances, event: ForecastEvent): ForecastBalances {
  if (!Number.isFinite(event.amount) || event.amount < 0) throw new Error('Forecast event amount must be a non-negative finite number')
  if (event.type === 'EXPENSE' || event.type === 'LOAN_REPAYMENT') {
    return { conservative: current.conservative - event.amount, expected: current.expected - event.amount }
  }
  return {
    conservative: current.conservative + (event.confirmed ? event.amount : 0),
    expected: current.expected + event.amount,
  }
}

export function calculateEarningRequirement(
  outflows: number,
  available: number,
  confirmedIncoming: number,
  expectedIncoming: number,
  remainingWorkdays: number,
) {
  const conservativeRequired = Math.max(0, outflows - available - confirmedIncoming)
  const expectedRequired = Math.max(0, outflows - available - expectedIncoming)
  const days = Math.max(0, Math.floor(remainingWorkdays))
  return {
    conservativeRequired,
    expectedRequired,
    conservativePerWorkday: days > 0 ? conservativeRequired / days : conservativeRequired,
    expectedPerWorkday: days > 0 ? expectedRequired / days : expectedRequired,
  }
}

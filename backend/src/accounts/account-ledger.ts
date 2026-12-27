import { Prisma, Account, Transaction, TransactionPayment } from '@prisma/client'

type LedgerRow = {
  id: string; transactionId: string; date: Date; type: string; description: string;
  currencyCode: string; status: string; amount: string; balanceEffect: string; runningBalance: string | null;
}
type Entry = Omit<LedgerRow, 'runningBalance'>

export function buildAccountLedger(account: Account, transactions: (Transaction & { payments: TransactionPayment[] })[]) {
  const entries: Entry[] = []
  for (const tx of transactions) {
    const primary = tx.accountId === account.id
    const destination = tx.destinationAccountId === account.id
    const inflow = tx.type === 'INCOME' || tx.type === 'REIMBURSEMENT' || (tx.type === 'TRANSFER' && destination)
    const direction = inflow ? 1 : -1
    const add = (id: string, date: Date, amount: Prisma.Decimal, actual: boolean, status: string, currencyCode = account.currencyCode) =>
      entries.push({ id, transactionId: tx.id, date, type: tx.type, description: tx.description,
        currencyCode, status, amount: amount.mul(direction).toString(),
        balanceEffect: actual && currencyCode === account.currencyCode ? amount.mul(direction).toString() : '0' })
    const payments = tx.payments.filter(p => p.accountId === account.id)
    for (const payment of payments) add(payment.id, payment.paidAt, payment.amount, true, tx.status === 'PARTIAL' ? 'PARTIAL' : 'COMPLETED', payment.currencyCode)
    // A transfer may have only an outgoing payment record. Use the destination amount only when its currency/rate is known.
    if (tx.type === 'TRANSFER' && destination && !payments.length && tx.status === 'COMPLETED') {
      if (tx.currencyCode === account.currencyCode) add(tx.id + ':in', tx.transactionDate, tx.originalAmount, true, 'COMPLETED')
      else if (tx.exchangeRate) add(tx.id + ':in', tx.transactionDate, tx.originalAmount.mul(tx.exchangeRate).toDecimalPlaces(4), true, 'COMPLETED')
      else add(tx.id + ':in', tx.transactionDate, tx.originalAmount, false, 'COMPLETED · rate unavailable', tx.currencyCode)
    } else if (primary && !tx.payments.length && tx.status === 'COMPLETED') {
      add(tx.id, tx.transactionDate, tx.originalAmount, true, 'COMPLETED', tx.currencyCode)
    }
    if ((primary || destination) && tx.status !== 'COMPLETED') {
      const paid = tx.payments.reduce((sum, p) => sum.add(p.amount), new Prisma.Decimal(0))
      const remaining = Prisma.Decimal.max(0, tx.originalAmount.sub(paid))
      if (remaining.gt(0)) add(tx.id + ':pending', tx.dueDate ?? tx.transactionDate, remaining, false, tx.status, tx.currencyCode)
    }
  }
  entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id))
  let balance = account.openingBalance
  const rows = entries.map(entry => {
    const effect = new Prisma.Decimal(entry.balanceEffect)
    balance = balance.add(effect)
    return { ...entry, runningBalance: effect.isZero() ? null : balance.toString() }
  })
  return { openingBalance: account.openingBalance.toString(), currentBalance: account.currentBalance.toString(),
    currencyCode: account.currencyCode, ledgerBalance: balance.toString(), reconciled: balance.eq(account.currentBalance), rows: rows.reverse() }
}

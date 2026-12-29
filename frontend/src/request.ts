// Only reads are retried. Writes (payments, invitations, etc.) are never
// repeated automatically, because a network error can hide a committed write.
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export class ApiError extends Error {
  constructor(message: string, public readonly status?: number) { super(message) }
}

export async function fetchWithReadRetry(url: string, init: RequestInit, retryStillValid = () => true): Promise<Response> {
  const safeRead = ['GET','HEAD'].includes((init.method || 'GET').toUpperCase())
  const attempts = safeRead ? 3 : 1
  for (let i=0; i<attempts; i++) {
    if (!retryStillValid()) throw new ApiError('Session changed')
    try {
      const signal = init.signal || (safeRead ? AbortSignal.timeout(65000) : undefined)
      const response = await fetch(url, { ...init, signal, cache: 'no-store' })
      if (i+1 < attempts && [429,502,503,504].includes(response.status)) {
        await response.body?.cancel().catch(()=>{})
        await delay(600 * 2**i)
        continue
      }
      return response
    } catch (error) {
      if (i+1 === attempts || init.signal?.aborted || !retryStillValid()) throw new ApiError(safeRead ? 'Could not connect to TargetMoney. Check your connection and try again.' : 'Connection interrupted. Refresh and check whether the change was saved before trying again.')
      await delay(600 * 2**i)
    }
  }
  throw new ApiError('Could not connect to TargetMoney.')
}

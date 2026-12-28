import { BadRequestException } from '@nestjs/common'
import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(pbkdf2)
const iterations = 600_000
const dummyHash = 'pbkdf2-sha256$600000$' + '0'.repeat(32) + '$' + '0'.repeat(64)

export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) throw new BadRequestException('Enter a valid email address')
  const email = value.trim().toLowerCase()
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) throw new BadRequestException('Enter a valid email address')
  return email
}

export function validNewPassword(password: unknown, confirmation: unknown): string {
  if (typeof password !== 'string' || [...password].length < 15 || [...password].length > 128 || Buffer.byteLength(password) > 512) {
    throw new BadRequestException('Use a password of 15–128 characters.')
  }
  if (password !== confirmation) throw new BadRequestException('Passwords do not match.')
  return password
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await derive(password, salt, iterations, 32, 'sha256')
  return ['pbkdf2-sha256', iterations, salt.toString('hex'), hash.toString('hex')].join('$')
}

export async function verifyPassword(password: unknown, stored?: string | null): Promise<boolean> {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 512) return false
  const value = stored || dummyHash
  if (!/^pbkdf2-sha256\$600000\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(value)) return false
  const [, , salt, expected] = value.split('$')
  const actual = await derive(password, Buffer.from(salt, 'hex'), iterations, 32, 'sha256')
  const match = timingSafeEqual(actual, Buffer.from(expected, 'hex'))
  return Boolean(stored) && match
}

export const newPasswordToken = () => randomBytes(32).toString('hex')
export const tokenDigest = (value: string) => createHash('sha256').update(value).digest('hex')
export function readPasswordToken(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new BadRequestException('Invalid or expired link. Request a new one.')
  return tokenDigest(value)
}

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Request, Response, NextFunction, static as staticFiles } from 'express'
import { appUrl } from './auth/app-origin'

export function frontendHosting(directory = resolve(__dirname, '../../frontend/dist')) {
  const indexFile = resolve(directory, 'index.html')
  const assets = staticFiles(resolve(directory, 'assets'), { index: false, fallthrough: true, immutable: true, maxAge: '1y' })
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.path === '/api/app-location') {
      // This is a public readiness/location document, not an authenticated API.
      // Only emit it when the same-origin frontend is ready to serve.
      res.setHeader('Cache-Control', 'no-store')
      const legacy = process.env.FRONTEND_URL
      if (legacy && req.headers.origin === new URL(legacy).origin) res.setHeader('Access-Control-Allow-Origin', new URL(legacy).origin)
      if (!existsSync(indexFile)) return res.status(503).json({ ready: false })
      return res.json({ ready: true, url: appUrl() })
    }
    if (!existsSync(indexFile)) return next()
    if (req.path.startsWith('/assets/')) {
      // Mount-like routing: retain the original URL for downstream handlers.
      const url = req.url
      req.url = req.url.slice('/assets'.length)
      return assets(req, res, (err?: unknown) => { req.url = url; next(err) })
    }
    if (['/', '/auth/callback', '/auth/password'].includes(req.path)) {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Frame-Options', 'DENY')
      return res.sendFile(indexFile)
    }
    next()
  }
}

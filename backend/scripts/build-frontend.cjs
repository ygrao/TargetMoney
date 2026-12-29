// Render already runs the backend build from the existing service. Include the
// frontend in that build, using relative API requests on the same origin.
const { spawnSync } = require('node:child_process')
const { resolve } = require('node:path')
const root = resolve(__dirname, '../..')
const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['run', 'build', '--workspace', 'frontend'],
  { cwd: root, env: { ...process.env, VITE_API_URL: '/api' }, stdio: 'inherit' })
if (result.error || result.status !== 0) process.exit(result.status || 1)

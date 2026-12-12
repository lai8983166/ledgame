import { cleanOnSuccess } from './lib/clean-test-runtime.cjs';
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { issueCode } from '../../ledGame-platform/scripts/activation-tool.mjs'

const [devFirst, devSecond, releaseFirst, releaseExtractedAgain, releaseSecond] = process.argv.slice(2)
if (!devFirst || !devSecond || !releaseFirst || !releaseExtractedAgain || !releaseSecond) {
  throw new Error('Supply the two development directories, two directories extracted from the first ZIP, and one from the second ZIP.')
}
const keyPath = process.env.LED_ACTIVATION_BUILD_PRIVATE_KEY_FILE
if (!keyPath) throw new Error('Set LED_ACTIVATION_BUILD_PRIVATE_KEY_FILE to the off-repository signing key.')
const signingKey = await readFile(keyPath)
const build = path.resolve('.build')
await mkdir(build, { recursive: true })
const userData = await mkdtemp(path.join(build, 'release-activation-smoke-'))
cleanOnSuccess(userData);
const startupLog = path.join(userData, 'logs', 'startup.log')

async function withApp(directory, check, executable = 'LED Game.exe') {
  const oldLogLength = (await readFile(startupLog).catch(error => {
    if (error.code === 'ENOENT') return Buffer.alloc(0)
    throw error
  })).length
  const env = { ...process.env, LED_USER_DATA_DIR: userData, LED_PORTABLE_BACKEND_PORT: '0',
    ELC408_ENABLED: 'false', LED_ROOM_CONNECTION_ENABLED: 'false' }
  delete env.LED_ACTIVATION_BUILD_PRIVATE_KEY_FILE
  const app = spawn(path.resolve(directory, executable), [], {
    cwd: path.resolve(directory), env, stdio: 'ignore', windowsHide: true,
  })
  const finished = new Promise(resolve => app.once('close', resolve))
  let launchError
  app.once('error', error => { launchError = error })
  try {
    const deadline = Date.now() + 90000
    while (Date.now() < deadline) {
      if (launchError) throw launchError
      if (app.exitCode !== null || app.signalCode !== null) throw new Error('Application exited before startup')
      const log = await readFile(startupLog).catch(error => {
        if (error.code === 'ENOENT') return Buffer.alloc(0)
        throw error
      })
      const current = log.subarray(oldLogLength).toString()
      const port = current.match(/Embedded backend selected port (\d+)/)?.[1]
      if (port && current.includes('Embedded backend is ready')) {
        return await check('http://127.0.0.1:' + port)
      }
      if (/Backend startup failed|Embedded backend exited/.test(current)) throw new Error('Embedded backend failed')
      await pause(250)
    }
    throw new Error('Timed out starting application')
  } finally {
    if (app.pid && app.exitCode === null && app.signalCode === null) {
      execFileSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    }
    await finished
  }
}

const activation = async url => (await (await fetch(url + '/activation')).json()).data
const submit = (url, activationCode) => fetch(url + '/activation', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activationCode }),
})
async function activate(url) {
  const initial = await activation(url)
  assert.equal(initial.activated, false)
  assert.match(initial.machineCode, /^LGG1-[A-F0-9]{64}$/)
  const code = issueCode(signingKey, initial.machineCode)
  assert.ok((await submit(url, code)).ok)
  assert.equal((await activation(url)).activated, true)
  return { code, machineCode: initial.machineCode }
}

const development = await withApp(devFirst, activate)
await withApp(devSecond, async url => {
  const status = await activation(url)
  assert.equal(status.machineCode, development.machineCode)
  assert.equal(status.activated, true)
})
console.log('Development license survived rebuilding.')

const first = await withApp(releaseFirst, async url => {
  assert.equal((await activation(url)).activated, false)
  assert.equal((await submit(url, development.code)).ok, false)
  return activate(url)
})
await withApp(releaseExtractedAgain, async url => {
  const status = await activation(url)
  assert.equal(status.machineCode, first.machineCode)
  assert.equal(status.activated, true)
}, 'touch_display_direct_start.exe')
console.log('The same customer ZIP reused its license after extraction to another directory.')

await withApp(releaseSecond, async url => {
  const status = await activation(url)
  assert.notEqual(status.machineCode, first.machineCode)
  assert.equal(status.activated, false)
  assert.equal((await fetch(url + '/game-categories')).status, 403)
  assert.equal((await submit(url, first.code)).ok, false)
  await activate(url)
})
console.log('Passed: development rebuild, same-ZIP re-extraction, separate customer releases, and rejection of old credentials.')

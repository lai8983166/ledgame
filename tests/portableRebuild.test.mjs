import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync, spawnSync } from 'node:child_process'
import { generateKeyPairSync, sign, verify as verifySignature } from 'node:crypto'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { rebuildPortable, preservedFingerprint, publishArchive, buildRelease } = require('../scripts/portable-rebuild.cjs')

function write(root, relative, content) {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function fixture(t, { existing = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'led-portable-rebuild-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'release', 'win-unpacked')
  write(root, 'package.json', '{}')
  write(root, 'electron-builder.json', JSON.stringify({
    directories: { output: 'release' },
    extraResources: [{ from: 'defaults/media', to: 'media' }, { from: 'defaults/seed-database', to: 'seed-database' }],
    extraFiles: [{ from: 'defaults/elc408', to: 'elc408' }],
  }))
  write(root, 'defaults/media/factory.mp4', 'factory-media')
  write(root, 'defaults/seed-database/runtime/ledgame.mv.db', 'factory-db')
  write(root, 'defaults/elc408/conf.json', 'factory-controller')
  if (existing) {
    write(source, 'LED Game.exe', 'old-program')
    write(source, 'LED Game Play.exe', 'old-play-program')
    write(source, 'data/database/runtime/ledgame.mv.db', 'edited-games-and-spirits')
    write(source, 'data/database/backups/saved.mv.db', 'saved-backup')
    write(source, 'data/settings/application.json', '{"coinCount":7}')
    write(source, 'data/settings/language.json', 'en-US')
    write(source, 'data/branding/application-icon-user.png', 'user-icon')
    write(source, 'data/branding/secondary-display-background-user.png', 'user-background')
    write(source, 'data/branding/secondary-idle-media-user.mp4', 'user-idle')
    write(source, 'data/activation/license.json', 'keep-private-on-this-machine')
    write(source, 'data/logs/startup.log', 'old-log')
    write(source, 'data/session/Preferences', 'old-cache')
    write(source, 'resources/media/user.mp4', 'user-media')
    write(source, 'elc408/conf.json', 'user-controller')
    write(source, 'elc408/wiring.json', 'user-wiring')
  }
  return { root, source }
}

function fileList(directory, relative = '') {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory).sort().flatMap(name => {
    const file = path.join(directory, name)
    const item = relative ? `${relative}/${name}` : name
    return fs.statSync(file).isDirectory() ? fileList(file, item) : [item]
  })
}

async function fakeBuild({ projectRoot, config, targets }) {
  const app = path.join(config.directories.output, 'win-unpacked')
  write(app, 'LED Game.exe', 'new-program')
  write(app, 'touch_display_direct_start.exe', 'new-play-program')
  for (const [entries, prefix] of [[config.extraResources, 'resources'], [config.extraFiles, '']]) {
    for (const entry of entries) {
      const from = path.resolve(projectRoot, entry.from)
      if (fs.existsSync(from)) fs.cpSync(from, path.join(app, prefix, entry.to), { recursive: true })
    }
  }
  if (targets.includes('zip')) {
    const archive = (config.win?.artifactName ?? 'LED Game-test-win.zip')
      .replace('${productName}', 'LED Game').replace('${ext}', 'zip')
    write(config.directories.output, archive, JSON.stringify(fileList(app)))
  }
}

const noProcesses = () => []
const noPreparation = () => {}
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const signaturePayload = bytes => Buffer.concat([Buffer.from('LED-ACTIVATION-BUILD-V1\n'), bytes])
const signer = () => bytes => sign(null, signaturePayload(bytes), privateKey)
const verify = directory => {
  assert.equal(fs.readFileSync(path.join(directory, 'LED Game.exe'), 'utf8'), 'new-program')
  assert.equal(fs.readFileSync(path.join(directory, 'touch_display_direct_start.exe'), 'utf8'), 'new-play-program')
}
const verifyArchive = archive => {
  const entries = JSON.parse(fs.readFileSync(archive, 'utf8'))
  for (const name of ['LED Game.exe', 'touch_display_direct_start.exe']) {
    assert.ok(entries.includes(name), `Missing ${name} in ZIP`)
  }
}
const { releaseGameIds } = require('../scripts/release-games.cjs')
test('release game IDs must be explicit, unique positive integers', () => {
  assert.deepEqual(releaseGameIds({ 正式游戏列表: { rank: 387, simple: 2 } }), [2, 387])
  for (const list of [null, {}, {bad: 0}, {bad: '1'}, {a: 2, b: 2}, [1, 2]]) {
    assert.throws(() => releaseGameIds({ 正式游戏列表: list }), /正式游戏列表/)
  }
})

function prepareDatabase({ stage }) {
  const directory = path.join(stage, 'customer-database')
  write(directory, 'runtime/ledgame.mv.db', 'official games only')
  return directory
}
const run = (fixture, options = {}) => rebuildPortable({ projectRoot: fixture.root,
  probe: noProcesses, prepare: noPreparation, build: fakeBuild, verify, verifyArchive, signer, prepareDatabase, ...options })

test('rebuilding retains edited data and resources, while ZIP excludes machine license and temporary data', async t => {
  const current = fixture(t)
  const before = await preservedFingerprint(current.source)
  const result = await run(current)
  assert.equal(result.passed, true)
  assert.equal(result.buildIds.development, 'development')
  assert.match(result.buildIds.release, /^[0-9a-f-]{36}$/)
  assert.deepEqual(await preservedFingerprint(current.source), before)
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'new-program')
  assert.equal(fs.readFileSync(path.join(current.source, 'touch_display_direct_start.exe'), 'utf8'), 'new-play-program')
  assert.equal(fs.existsSync(path.join(current.source, 'LED Game Play.exe')), false)
  assert.equal(fs.readFileSync(path.join(result.work, 'LED Game Play.exe'), 'utf8'), 'old-play-program')
  const archived = JSON.parse(fs.readFileSync(result.archives[0], 'utf8'))
  assert.equal(archived.includes('LED Game Play.exe'), false)
  assert.equal(archived.includes('data/database/backups/saved.mv.db'), false)
  assert.ok(fs.existsSync(path.join(current.source,'data/database/backups/saved.mv.db')))
  for (const required of ['data/database/runtime/ledgame.mv.db', 'resources/seed-database/runtime/ledgame.mv.db',
    'data/settings/application.json', 'data/settings/language.json',
    'data/branding/application-icon-user.png', 'data/branding/secondary-display-background-user.png',
    'data/branding/secondary-idle-media-user.mp4', 'resources/media/user.mp4', 'elc408/conf.json']) {
    assert.ok(archived.includes(required), required)
  }
  assert.equal(archived.some(item => /^data\/(activation|logs|session)\//.test(item)), false)
  assert.equal(archived.includes('resources/media/factory.mp4'), false)
  assert.equal(fs.readFileSync(path.join(result.work, 'snapshot/data/activation/license.json'), 'utf8'), 'keep-private-on-this-machine')
  assert.ok(fs.existsSync(path.join(result.work, 'snapshot-manifest.json')))
})

test('release identities rotate independently while development identity stays stable and both are signed', async t => {
  const current = fixture(t)
  const first = await run(current)
  const second = await run(current)
  assert.equal(first.buildIds.development, second.buildIds.development)
  assert.notEqual(first.buildIds.release, second.buildIds.release)
  for (const [kind, buildId] of Object.entries(second.buildIds)) {
    const resources = path.join(second.work, kind)
    assert.equal(fs.existsSync(path.join(resources, 'output')), false)
    const manifest = fs.readFileSync(path.join(resources, 'activation-build.json'))
    const signature = Buffer.from(fs.readFileSync(path.join(resources, 'activation-build.sig'), 'utf8'), 'base64')
    assert.deepEqual(JSON.parse(manifest), { schemaVersion: 1, kind, buildId })
    assert.ok(verifySignature(null, signaturePayload(manifest), publicKey, signature))
  }
})

test('successful runs rotate two snapshots and leave failed builds and unrelated directories intact', async t => {
  const current = fixture(t)
  const first = await run(current)
  const other = path.join(current.root, '.build', 'portable-rebuild-ABC123')
  write(other, 'result.json', '{}')
  write(other, 'snapshot/file', 'unrelated')
  let failedOutput
  await assert.rejects(run(current, { build: options => {
    failedOutput = options.config.directories.output
    write(failedOutput, 'diagnostic', 'failed')
    throw new Error('failed build')
  } }), /failed build/)
  const second = await run(current, { target: 'dir' })
  assert.ok(fs.existsSync(path.join(first.work, 'snapshot')))
  const third = await run(current, { target: 'zip' })
  assert.equal(fs.existsSync(path.join(first.work, 'snapshot')), false)
  for (const result of [second, third]) {
    assert.ok(fs.existsSync(path.join(result.work, 'snapshot/data/database/runtime/ledgame.mv.db')))
    assert.equal(fs.existsSync(path.join(result.work, 'development/output')), false)
  }
  assert.ok(fs.existsSync(path.join(failedOutput, 'diagnostic')))
  assert.ok(fs.existsSync(path.resolve(failedOutput, '../../snapshot/data')))
  assert.ok(fs.existsSync(path.join(other, 'snapshot/file')))
})

test('a first build uses seed media and controller defaults without borrowing other data', async t => {
  const current = fixture(t, { existing: false })
  const result = await run(current)
  assert.equal(fs.existsSync(path.join(current.source, 'data')), false)
  assert.equal(fs.readFileSync(path.join(current.source, 'resources/media/factory.mp4'), 'utf8'), 'factory-media')
  assert.equal(fs.readFileSync(path.join(current.source, 'resources/seed-database/runtime/ledgame.mv.db'), 'utf8'), 'factory-db')
  assert.equal(fs.readFileSync(path.join(current.source, 'elc408/conf.json'), 'utf8'), 'factory-controller')
  assert.deepEqual(result.preserved, [])
})

test('intentionally empty old media and controller directories remain authoritative', async t => {
  const current = fixture(t)
  fs.unlinkSync(path.join(current.source, 'resources/media/user.mp4'))
  fs.unlinkSync(path.join(current.source, 'elc408/conf.json'))
  fs.unlinkSync(path.join(current.source, 'elc408/wiring.json'))
  await run(current)
  assert.deepEqual(fs.readdirSync(path.join(current.source, 'resources/media')), [])
  assert.deepEqual(fs.readdirSync(path.join(current.source, 'elc408')), [])
})

test('build failures leave the original program and all customer data intact with a recovery snapshot', async t => {
  const current = fixture(t)
  const before = await preservedFingerprint(current.source)
  await assert.rejects(run(current, { build: () => { throw new Error('builder failed') } }), /builder failed/)
  assert.deepEqual(await preservedFingerprint(current.source), before)
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')
  const work = path.join(current.root, '.build', fs.readdirSync(path.join(current.root, '.build'))[0])
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'result.json'))).passed, false)
  assert.deepEqual(await preservedFingerprint(path.join(work, 'snapshot')), before)
  assert.equal(fs.existsSync(path.join(current.root, 'release/.portable-rebuild.lock')), false)
})

test('active package processes are rejected before prepare or snapshotting an open H2 database', async t => {
  const current = fixture(t)
  const before = await preservedFingerprint(current.source)
  await assert.rejects(run(current, { probe: () => [{ ProcessId: 123 }], prepare: () => assert.fail('must not prepare') }),
    { code: 'PORTABLE_PACKAGE_RUNNING' })
  assert.deepEqual(await preservedFingerprint(current.source), before)
  assert.deepEqual(fs.readdirSync(path.join(current.root, '.build')), [])
})

test('data changed during building aborts publication and preserves the newer user edit', async t => {
  const current = fixture(t)
  await assert.rejects(run(current, { build: async options => {
    await fakeBuild(options)
    write(current.source, 'data/settings/application.json', '{"coinCount":9}')
  } }), /构建期间发生变化/)
  assert.equal(fs.readFileSync(path.join(current.source, 'data/settings/application.json'), 'utf8'), '{"coinCount":9}')
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')
})

test('a package started during building aborts publication even if its data has not changed yet', async t => {
  const current = fixture(t)
  let checks = 0
  await assert.rejects(run(current, { probe: () => ++checks === 1 ? [] : [{ ProcessId: 456 }] }),
    { code: 'PORTABLE_PACKAGE_RUNNING' })
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')
})

test('staged files must actually match saved customer data before replacing the program', async t => {
  const current = fixture(t)
  await assert.rejects(run(current, { build: async options => {
    await fakeBuild(options)
    write(path.join(options.config.directories.output, 'win-unpacked'), 'data/settings/application.json', '{}')
  } }), /did not preserve data\/settings/)
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')
})

test('a missing game or an unfiltered seed refuses publication', async t => {
  const current = fixture(t)
  const before = await preservedFingerprint(current.source)
  await assert.rejects(run(current, {prepareDatabase: () => { throw new Error('missing game') }}), /missing game/)
  await assert.rejects(run(current, {build: async options => {
    await fakeBuild(options)
    if (options.targets.includes('zip')) {
      write(path.join(options.config.directories.output,'win-unpacked'), 'resources/seed-database/runtime/ledgame.mv.db', 'unfiltered')
    }
  }}), /did not preserve resources/)
  assert.deepEqual(await preservedFingerprint(current.source), before)
})

test('a ZIP missing the play executable is rejected before replacing either release artifact', async t => {
  const current = fixture(t)
  const previousArchive = path.join(current.root, 'release', 'LED Game-test-win.zip')
  fs.writeFileSync(previousArchive, 'previous ZIP')
  await assert.rejects(run(current, { build: async options => {
    await fakeBuild(options)
    if (options.targets.includes('zip')) write(options.config.directories.output, 'LED Game-test-win.zip', JSON.stringify(['LED Game.exe']))
  } }), /Missing touch_display_direct_start\.exe in ZIP/)
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')
  assert.equal(fs.readFileSync(previousArchive, 'utf8'), 'previous ZIP')
})

test('directory-only target retains live data but does not regenerate or overwrite an existing ZIP', async t => {
  const current = fixture(t)
  write(current.root, 'release/previous.zip', 'previous-archive')
  const result = await run(current, { target: 'dir' })
  assert.deepEqual(result.archives, [])
  assert.equal(fs.readFileSync(path.join(current.root, 'release/previous.zip'), 'utf8'), 'previous-archive')
})

test('linked source directories and output paths outside the project are rejected', async t => {
  const current = fixture(t)
  write(current.root, 'outside-preserved/sensitive.txt', 'never-follow')
  try {
    fs.symlinkSync(path.join(current.root, 'outside-preserved'), path.join(current.source, 'data/linked'),
      process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('symlink creation unavailable')
    throw error
  }
  await assert.rejects(run(current), /refuses linked paths/)
  assert.equal(fs.readFileSync(path.join(current.root, 'outside-preserved/sensitive.txt'), 'utf8'), 'never-follow')
  write(current.root, 'electron-builder.json', JSON.stringify({ directories: { output: '../outside-release' } }))
  await assert.rejects(run(current), /must remain inside/)
})

test('new versions publish separate ZIPs and reuse the same unpacked directory', async t => {
  const current = fixture(t)
  const priorArchive = path.join(current.root, 'release', 'LED Game-0.1.0-win.zip')
  fs.writeFileSync(priorArchive, 'previous-archive')
  write(current.root, 'package.json', JSON.stringify({ version: '1.0.3' }))
  const first = await run(current)
  write(current.root, 'package.json', JSON.stringify({ version: '1.0.4' }))
  const second = await run(current)

  assert.equal(first.source, current.source)
  assert.equal(second.source, current.source)
  assert.deepEqual(first.archives.map(file => path.basename(file)), ['LED Game-1.03-win.zip'])
  assert.deepEqual(second.archives.map(file => path.basename(file)), ['LED Game-1.04-win.zip'])
  assert.ok(fs.existsSync(first.archives[0]))
  assert.equal(fs.readFileSync(priorArchive, 'utf8'), 'previous-archive')
})

test('ZIP publication retains the previous archive when copying is interrupted', t => {
  const current = fixture(t)
  const original = path.join(current.root, 'release', 'LED Game-win.zip')
  const staged = path.join(current.root, 'validated-new.zip')
  fs.writeFileSync(original, 'previous-valid-archive')
  fs.writeFileSync(staged, 'new-valid-archive')
  assert.throws(() => publishArchive(staged, original, { copy: (_source, temporary) => {
    fs.writeFileSync(temporary, 'interrupted-partial-copy')
    throw Object.assign(new Error('disk full during copy'), { code: 'ENOSPC' })
  } }), /disk full/)
  assert.equal(fs.readFileSync(original, 'utf8'), 'previous-valid-archive')
  assert.equal(fs.readFileSync(staged, 'utf8'), 'new-valid-archive')
  publishArchive(staged, original)
  assert.equal(fs.readFileSync(original, 'utf8'), 'new-valid-archive')
})

test('a resources junction cannot redirect preservation or publication outside the package', async t => {
  const current = fixture(t)
  const external = path.join(current.root, 'external-resources')
  write(external, 'media/private.mp4', 'do-not-read-or-overwrite')
  fs.unlinkSync(path.join(current.source, 'resources/media/user.mp4'))
  fs.rmdirSync(path.join(current.source, 'resources/media'))
  fs.rmdirSync(path.join(current.source, 'resources'))
  try {
    fs.symlinkSync(external, path.join(current.source, 'resources'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('symlink creation unavailable')
    throw error
  }
  await assert.rejects(run(current), /refuses linked paths/)
  assert.equal(fs.readFileSync(path.join(external, 'media/private.mp4'), 'utf8'), 'do-not-read-or-overwrite')
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')
})

test('a release root junction is rejected before creating locks or writing external files', async t => {
  const current = fixture(t, { existing: false })
  const external = path.join(current.root, 'external-release')
  fs.mkdirSync(external)
  try {
    fs.symlinkSync(external, path.join(current.root, 'release'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('symlink creation unavailable')
    throw error
  }
  await assert.rejects(run(current), /requires a real directory|refuses linked paths/)
  assert.deepEqual(fs.readdirSync(external), [])
})

test('builder loads the generated complete config once without adding the old default resource sources', async t => {
  const current = fixture(t)
  const work = path.join(current.root, '.build', 'single-config')
  fs.mkdirSync(work, { recursive: true })
  const config = { directories: { output: path.join(work, 'output') },
    extraResources: [{ from: path.join(work, 'snapshot', 'media'), to: 'media' }],
    extraFiles: [{ from: path.join(work, 'snapshot', 'elc408'), to: 'elc408' }],
  }
  let configPath
  await buildRelease({ projectRoot: current.root, config, targets: ['dir', 'zip'] }, {
    run: (node, args, options) => {
      assert.equal(node, process.execPath)
      configPath = args[args.indexOf('--config') + 1]
      assert.equal(args.filter(arg => arg === '--config').length, 1)
      assert.deepEqual(args.slice(args.indexOf('--win') + 1), ['dir', 'zip'])
      assert.equal(options.cwd, current.root)
      assert.deepEqual(JSON.parse(fs.readFileSync(configPath)), config)
    },
  })
  const builderRequire = createRequire(require.resolve('electron-builder'))
  const packagerRequire = createRequire(builderRequire.resolve('app-builder-lib'))
  const { getConfig } = packagerRequire('./util/config/config.js')
  const effective = await getConfig(current.root, configPath, undefined)
  assert.deepEqual(effective.extraResources, config.extraResources)
  assert.deepEqual(effective.extraFiles, config.extraFiles)
  assert.equal(effective.extraResources.length, 1)
  assert.equal(effective.extraResources[0].from.includes('defaults'), false)
})

test('a failed builder child propagates its failure and leaves the original package unchanged', async t => {
  const current = fixture(t)
  const before = await preservedFingerprint(current.source)
  const failingCli = path.join(current.root, 'failing-builder.cjs')
  fs.writeFileSync(failingCli, 'process.exit(23)\n')
  await assert.rejects(run(current, {
    build: options => buildRelease(options, {
      cli: failingCli,
      run: (node, args, options) => execFileSync(node, args, { ...options, stdio: 'ignore' }),
    }),
  }), error => error.status === 23)
  assert.deepEqual(await preservedFingerprint(current.source), before)
  assert.equal(fs.readFileSync(path.join(current.source, 'LED Game.exe'), 'utf8'), 'old-program')

  const work = path.join(current.root, '.build', 'exit-status')
  fs.mkdirSync(work)
  const modulePath = require.resolve('../scripts/portable-rebuild.cjs')
  const script = `require(${JSON.stringify(modulePath)}).buildRelease({projectRoot:${JSON.stringify(current.root)},config:{directories:{output:${JSON.stringify(path.join(work, 'output'))}}},targets:['dir']},{cli:${JSON.stringify(failingCli)}}).catch(()=>{process.exitCode=1})`
  const child = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', windowsHide: true })
  assert.equal(child.status, 1, 'The parent command must retain a nonzero status after the failed builder exits')
})

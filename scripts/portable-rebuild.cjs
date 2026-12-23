const fs = require('node:fs')
const path = require('node:path')
const { createHash, createPrivateKey, createPublicKey, randomUUID, sign } = require('node:crypto')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')

const { prepareReleaseDatabase } = require('./release-games.cjs')
const PERSISTENT_DATA = ['database', 'settings', 'branding']
const PRESERVED_ROOTS = ['data', 'resources/media', 'elc408']
const ACTIVATION_MANIFEST = 'activation-build.json'
const ACTIVATION_SIGNATURE = 'activation-build.sig'
const LEGACY_PLAY_EXECUTABLE = 'LED Game Play.exe'

function buildEnvironment() {
  const env = { ...process.env }
  delete env.LED_ACTIVATION_BUILD_PRIVATE_KEY_FILE
  return env
}

function buildSigner(projectRoot) {
  const keyFile = process.env.LED_ACTIVATION_BUILD_PRIVATE_KEY_FILE
  if (!keyFile) throw new Error('Set LED_ACTIVATION_BUILD_PRIVATE_KEY_FILE to the manufacturer Ed25519 private key file')
  const privateKey = fs.realpathSync(keyFile)
  const relativeKey = path.relative(fs.realpathSync(projectRoot), privateKey)
  if (!path.isAbsolute(relativeKey) && relativeKey !== '..' && !relativeKey.startsWith(`..${path.sep}`)) {
    throw new Error('The build signing key must be kept outside the game repository')
  }
  const key = createPrivateKey(fs.readFileSync(privateKey))
  const { verifyActivationPublicKey } = require('./activation-release-check.cjs')
  const backendRoot = path.resolve(process.env.BACKEND_DIR || path.join(projectRoot, '../ledGame-backend'))
  const trusted = createPublicKey(fs.readFileSync(verifyActivationPublicKey(backendRoot)))
  if (key.asymmetricKeyType !== 'ed25519' || !createPublicKey(key).equals(trusted)) {
    throw new Error('Build signing key does not match the manufacturer public key')
  }
  return bytes => sign(null, Buffer.concat([Buffer.from('LED-ACTIVATION-BUILD-V1\n'), bytes]), key)
}

function createBuildIdentity(stage, kind, signManifest) {
  fs.mkdirSync(stage)
  const identity = { schemaVersion: 1, kind, buildId: kind === 'development' ? 'development' : randomUUID() }
  const bytes = Buffer.from(`${JSON.stringify(identity)}\n`)
  const manifest = path.join(stage, ACTIVATION_MANIFEST)
  const signature = path.join(stage, ACTIVATION_SIGNATURE)
  fs.writeFileSync(manifest, bytes, { flag: 'wx' })
  fs.writeFileSync(signature, `${signManifest(bytes).toString('base64')}\n`, { flag: 'wx' })
  return { ...identity, manifest, signature }
}

function verifyBuildIdentity(app, identity) {
  for (const file of [identity.manifest, identity.signature]) {
    const packaged = path.join(app, 'resources', path.basename(file))
    if (!fs.readFileSync(file).equals(fs.readFileSync(packaged))) throw new Error(`Packaged build identity is incorrect: ${packaged}`)
  }
}

function inside(root, candidate) {
  const resolved = path.resolve(candidate)
  const relative = path.relative(path.resolve(root), resolved)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Portable rebuild path must remain inside ${root}: ${resolved}`)
  }
  return resolved
}

function exists(file) {
  try { fs.lstatSync(file); return true } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

function requireRealDirectory(directory) {
  if (!exists(directory)) return
  const stat = fs.lstatSync(directory)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Portable rebuild requires a real directory: ${directory}`)
}

function requireUnlinkedAncestors(root, candidate) {
  requireRealDirectory(root)
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Portable rebuild path must remain inside ${root}: ${candidate}`)
  }
  let current = root
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    if (!exists(current)) return
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Portable rebuild refuses linked paths: ${current}`)
  }
}

function walk(directory, visitor, relative = '') {
  const stat = fs.lstatSync(directory)
  if (stat.isSymbolicLink()) throw new Error(`Portable rebuild refuses linked paths: ${directory}`)
  if (stat.isDirectory()) {
    visitor(directory, relative, true)
    for (const name of fs.readdirSync(directory).sort()) walk(path.join(directory, name), visitor, path.join(relative, name))
  } else if (stat.isFile()) visitor(directory, relative, false)
  else throw new Error(`Unsupported portable rebuild file: ${directory}`)
}

function copyTree(source, target, { skipData = false, workspaceRoot } = {}) {
  if (workspaceRoot) {
    requireUnlinkedAncestors(workspaceRoot, source)
    requireUnlinkedAncestors(workspaceRoot, target)
  }
  walk(source, (file, relative, directory) => {
    if (skipData && relative.split(path.sep)[0] === 'data') return
    const destination = relative ? inside(target, path.join(target, relative)) : target
    if (workspaceRoot) requireUnlinkedAncestors(workspaceRoot, destination)
    if (exists(destination) && fs.lstatSync(destination).isSymbolicLink()) {
      throw new Error(`Portable rebuild refuses linked destinations: ${destination}`)
    }
    if (directory) fs.mkdirSync(destination, { recursive: true })
    else fs.copyFileSync(file, destination)
  })
}

async function streamFingerprint(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

async function fingerprint(directory) {
  const manifest = {}
  if (!exists(directory)) return manifest
  const files = []
  walk(directory, (file, relative, isDirectory) => {
    const key = relative.split(path.sep).join('/') || '.'
    if (isDirectory) manifest[`${key}/`] = 'directory'
    else files.push([key, file])
  })
  for (const [relative, file] of files) {
    manifest[relative] = await streamFingerprint(fs.createReadStream(file))
  }
  return manifest
}

async function preservedFingerprint(source) {
  const manifest = {}
  requireRealDirectory(source)
  for (const relative of PRESERVED_ROOTS) {
    const candidate = path.join(source, relative)
    requireUnlinkedAncestors(source, candidate)
    manifest[relative] = await fingerprint(candidate)
  }
  return manifest
}

function publishArchive(source, destination, { copy = fs.copyFileSync, rename = fs.renameSync } = {}) {
  const directory = path.dirname(destination)
  requireUnlinkedAncestors(path.dirname(source), source)
  requireUnlinkedAncestors(directory, destination)
  const temporary = inside(directory, path.join(directory, `.portable-rebuild-${randomUUID()}.zip.tmp`))
  // Never open the previous ZIP for writing. An interrupted copy leaves its
  // original contents and the validated stage intact for the next attempt.
  copy(source, temporary, fs.constants.COPYFILE_EXCL)
  rename(temporary, destination)
}

async function verifyPreservedFiles(snapshot, stagedApp, projectRoot, customerDatabase) {
  for (const relative of [...PERSISTENT_DATA.map(name => `data/${name}`), 'resources/media', 'elc408', ...(customerDatabase ? ['resources/seed-database'] : [])]) {
    const original = customerDatabase && ['data/database', 'resources/seed-database'].includes(relative)
      ? customerDatabase : path.join(snapshot, relative)
    if (!exists(original)) continue
    requireUnlinkedAncestors(projectRoot, original)
    requireUnlinkedAncestors(projectRoot, path.join(stagedApp, relative))
    const expected = await fingerprint(original)
    const actual = await fingerprint(path.join(stagedApp, relative))
    // An empty source directory may be omitted by electron-builder. It still
    // must not be replaced with the default source's files.
    const empty = manifest => Object.values(manifest).every(value => value === 'directory')
    if (!(empty(expected) && empty(actual)) && !sameManifest(expected, actual)) {
      throw new Error(`Rebuilt package did not preserve ${relative}; old output remains unchanged`)
    }
  }
}

function sameManifest(a, b) { return JSON.stringify(a) === JSON.stringify(b) }

function runningPackageProcesses(directory, { platform = process.platform, run = execFileSync } = {}) {
  if (platform !== 'win32') return []
  const { windowsSystemEnvironment } = require('../electron/backend-protection.cjs')
  const system = windowsSystemEnvironment(process.report.getReport())
  const powershell = path.join(system.SYSTEMROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = '$ErrorActionPreference="Stop"; $prefix=[IO.Path]::GetFullPath($env:LED_REBUILD_PROCESS_ROOT).TrimEnd([char]92)+[char]92; '
    + '@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) } '
    + '| Select-Object ProcessId,Name) | ConvertTo-Json -Compress'
  const result = run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 20000,
    env: { ...buildEnvironment(), ...system, LED_REBUILD_PROCESS_ROOT: path.resolve(directory) },
  }).trim()
  if (!result) return []
  const parsed = JSON.parse(result)
  return Array.isArray(parsed) ? parsed : [parsed]
}

async function requireStopped(source, probe) {
  const running = await probe(source)
  if (running.length) {
    const error = new Error('旧发行包仍在运行，请保存编辑内容并关闭游戏端及其后台服务后重新打包。')
    error.code = 'PORTABLE_PACKAGE_RUNNING'
    throw error
  }
}

function createBuildConfig(base, snapshot, output, projectRoot, customerDatabase) {
  const config = structuredClone(base)
  config.directories = { ...config.directories, output }
  const { version } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const compactVersion = /^(\d+)\.0\.(\d+)$/.exec(version)
  if (compactVersion) {
    const [, major, patch] = compactVersion
    const releaseVersion = `${major}.${patch.padStart(2, '0')}`
    config.win = { ...config.win, artifactName: `\${productName}-${releaseVersion}-win.\${ext}` }
  }
  config.extraResources = (config.extraResources || []).map(entry => {
    if (customerDatabase && entry.to === 'seed-database') return { ...entry, from: customerDatabase }
    if (typeof entry !== 'object' || entry.to !== 'media' || !exists(path.join(snapshot, 'resources', 'media'))) return entry
    return { from: path.join(snapshot, 'resources', 'media'), to: 'media', filter: ['**/*'] }
  })
  config.extraFiles = (config.extraFiles || []).map(entry => {
    if (typeof entry !== 'object' || entry.to !== 'elc408' || !exists(path.join(snapshot, 'elc408'))) return entry
    return { from: path.join(snapshot, 'elc408'), to: 'elc408', filter: ['**/*'] }
  })
  for (const name of PERSISTENT_DATA) {
    const from = name === 'database' && customerDatabase ? customerDatabase : path.join(snapshot, 'data', name)
    if (exists(from)) config.extraFiles.push({ from, to: `data/${name}`, filter: ['**/*'] })
  }
  // Reuse the installed Electron version. The normal hook, fuses and embedded
  // integrity generation still run, without the Windows archive-rename issue.
  const installedElectron = path.join(projectRoot, 'node_modules', 'electron', 'dist')
  if (exists(installedElectron)) config.electronDist = installedElectron
  return config
}

function prepareBuild(projectRoot) {
  const localRequire = createRequire(path.join(projectRoot, 'package.json'))
  const vite = path.join(path.dirname(localRequire.resolve('vite/package.json')), 'bin', 'vite.js')
  for (const [script, args] of [
    [path.join(projectRoot, 'scripts', 'prepare-portable-resources.cjs'), []],
    [vite, ['build']],
  ]) execFileSync(process.execPath, [script, ...args], { cwd: projectRoot, stdio: 'inherit', windowsHide: true, env: buildEnvironment() })
}

async function buildRelease({ projectRoot, config, targets, identity }, {
  run = execFileSync, cli = require.resolve('electron-builder/cli.js'),
} = {}) {
  const configPath = inside(projectRoot, path.join(path.dirname(config.directories.output), 'electron-builder.generated.json'))
  requireUnlinkedAncestors(projectRoot, configPath)
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' })
  // Passing an object to build() merges it with electron-builder.json again,
  // duplicating extraResources and racing two copies of each media file.
  // The complete config is the CLI's sole config file. A child-process boundary
  // also prevents unfinished builder work from resetting this process's exit.
  run(process.execPath, [cli, '--config', configPath, '--win', ...targets], {
    cwd: projectRoot, stdio: 'inherit', windowsHide: true,
    env: { ...buildEnvironment(), ...(identity ? { LED_PACKAGING_ACTIVATION_MANIFEST: identity.manifest } : {}) },
  })
}

async function verifyRelease(appDirectory) {
  const { verifyPortableProtection } = require('./verify-portable-protection.cjs')
  await verifyPortableProtection(appDirectory)
  const builderRequire = createRequire(require.resolve('electron-builder'))
  const packagingRequire = createRequire(builderRequire.resolve('app-builder-lib'))
  const asar = packagingRequire('@electron/asar')
  const resources = path.join(appDirectory, 'resources')
  const archive = path.join(resources, 'app.asar')
  const entry = 'electron/activation-build.generated.cjs'
  const file = asar.statFile(archive, entry, false)
  const expectedHash = createHash('sha256').update(fs.readFileSync(path.join(resources, ACTIVATION_MANIFEST))).digest('hex')
  const expectedModule = Buffer.from(`module.exports = ${JSON.stringify({ manifestSha256: expectedHash })}\n`)
  const expectedIntegrity = createHash('sha256').update(expectedModule).digest('hex')
  if (file.unpacked || file.link || file.files || file.integrity?.hash !== expectedIntegrity
      || !expectedModule.equals(asar.extractFile(archive, entry, false))) {
    throw new Error('Packaged activation identity is not bound to app.asar')
  }
}

async function verifyReleaseArchive(archivePath, stagedApp) {
  const { standardExecutable, playExecutable } = require('./prepare-play-executable.cjs')
  const builderRequire = createRequire(require.resolve('electron-builder'))
  const packagingRequire = createRequire(builderRequire.resolve('app-builder-lib'))
  const { files } = await packagingRequire('unzipper').Open.file(archivePath)
  const databases = ['data/database/runtime/ledgame.mv.db', 'resources/seed-database/runtime/ledgame.mv.db']
  if (files.some(entry => entry.type === 'File' && /^(data\/database|resources\/seed-database)\//i.test(entry.path)
      && !databases.includes(entry.path))) throw new Error('Unexpected database or backup in ZIP')
  for (const name of [...databases, standardExecutable.name, playExecutable.name,
    'resources/app.asar', `resources/${ACTIVATION_MANIFEST}`, `resources/${ACTIVATION_SIGNATURE}`]) {
    const matching = files.filter(entry => entry.path.toLowerCase() === name.toLowerCase())
    if (matching.length !== 1 || matching[0].type !== 'File') {
      throw new Error(`Expected one ${name} in the rebuilt ZIP`)
    }
    const archived = await streamFingerprint(matching[0].stream())
    const staged = await streamFingerprint(fs.createReadStream(path.join(stagedApp, name)))
    if (archived !== staged) throw new Error(`ZIP differs from the verified staged file: ${name}`)
  }
  if (files.some(entry => /^data\/(activation|logs|session)(\/|$)/i.test(entry.path))) {
    throw new Error('Unexpected activation or transient data in ZIP')
  }
}

// Called under the publication lock. Only trust completed builds for this release root.
function cleanSuccessfulBuilds(buildRoot, source, currentWork) {
  const completed = []
  for (const entry of fs.readdirSync(buildRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^portable-rebuild-[a-zA-Z0-9]{6}$/.test(entry.name)) continue
    const work = inside(buildRoot, path.join(buildRoot, entry.name))
    const record = path.join(work, 'result.json')
    try {
      requireUnlinkedAncestors(buildRoot, record)
      if (!exists(record)) continue
      const result = JSON.parse(fs.readFileSync(record, 'utf8'))
      if (result.passed !== true || result.work !== work || result.source !== source) continue
      for (const relative of ['development/output', 'release/output', 'output']) {
        removeBuildDirectory(buildRoot, work, relative)
      }
      const snapshot = path.join(work, 'snapshot')
      requireUnlinkedAncestors(buildRoot, snapshot)
      if (!exists(snapshot) || !exists(path.join(work, 'snapshot-manifest.json'))) continue
      requireRealDirectory(snapshot)
      completed.push({ work, time: fs.statSync(record).mtimeMs })
    } catch (error) {
      console.warn('跳过无法核实的打包目录', work, error.message)
    }
  }
  // Always retain this run, including when the system clock has moved backwards.
  if (!completed.some(item => item.work === currentWork)) return
  const previous = completed.filter(item => item.work !== currentWork).sort((a, b) => b.time - a.time)
  for (const { work } of previous.slice(1)) removeBuildDirectory(buildRoot, work, 'snapshot')
}

function removeBuildDirectory(buildRoot, work, relative) {
  const directory = inside(work, path.join(work, relative))
  try {
    requireUnlinkedAncestors(buildRoot, directory)
    if (!exists(directory)) return
    requireRealDirectory(directory)
    fs.rmSync(directory, { recursive: true, maxRetries: 3 })
  } catch (error) {
    console.warn('打包清理未完成', directory, error.message)
  }
}

async function rebuildPortable({ projectRoot = path.resolve(__dirname, '..'), target = 'dist',
  probe = runningPackageProcesses, prepare = prepareBuild, build = buildRelease, verify = verifyRelease,
  verifyArchive = verifyReleaseArchive, signer = buildSigner, prepareDatabase = prepareReleaseDatabase } = {}) {
  if (!['dir', 'zip', 'dist'].includes(target)) throw new Error('Expected portable rebuild target: dir, zip or dist')
  projectRoot = path.resolve(projectRoot)
  const base = JSON.parse(fs.readFileSync(path.join(projectRoot, 'electron-builder.json'), 'utf8'))
  const release = inside(projectRoot, path.resolve(projectRoot, base.directories?.output || 'release'))
  const source = inside(release, path.join(release, 'win-unpacked'))
  const buildRoot = inside(projectRoot, path.join(projectRoot, '.build'))
  requireUnlinkedAncestors(projectRoot, release)
  requireUnlinkedAncestors(projectRoot, buildRoot)
  requireUnlinkedAncestors(projectRoot, source)
  requireRealDirectory(release)
  requireRealDirectory(buildRoot)
  requireRealDirectory(source)
  fs.mkdirSync(release, { recursive: true })
  fs.mkdirSync(buildRoot, { recursive: true })
  const lock = inside(release, path.join(release, '.portable-rebuild.lock'))
  let lockCreated = false
  let work
  try {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }) } catch (error) {
      if (error.code === 'EEXIST') throw new Error(`已有打包任务或未完成的打包锁：${lock}；确认没有打包进程后再移除该锁。`)
      throw error
    }
    lockCreated = true
    await requireStopped(source, probe)
    work = fs.mkdtempSync(path.join(buildRoot, 'portable-rebuild-'))
    const snapshot = inside(work, path.join(work, 'snapshot'))
    fs.mkdirSync(snapshot)
    const before = await preservedFingerprint(source)
    for (const relative of PRESERVED_ROOTS) {
      const from = path.join(source, relative)
      if (exists(from)) copyTree(from, path.join(snapshot, relative), { workspaceRoot: projectRoot })
    }
    if (!sameManifest(before, await preservedFingerprint(snapshot)) || !sameManifest(before, await preservedFingerprint(source))) {
      throw new Error('旧发行包数据在备份期间发生变化，请关闭相关程序后重试；原目录未修改。')
    }
    fs.writeFileSync(path.join(work, 'snapshot-manifest.json'), JSON.stringify(before, null, 2))
    const signManifest = signer(projectRoot)
    const buildKinds = target === 'dir' ? ['development'] : ['development', 'release']
    const stages = new Map()
    console.log(`Portable rebuild snapshot: ${snapshot}`)
    await prepare(projectRoot)
    for (const kind of buildKinds) {
      const stage = inside(work, path.join(work, kind))
      const identity = createBuildIdentity(stage, kind, signManifest)
      const output = inside(stage, path.join(stage, 'output'))
      const customerDatabase = kind === 'release'
        ? await prepareDatabase({ projectRoot, snapshot, stage, env: buildEnvironment() }) : null
      const config = createBuildConfig(base, snapshot, output, projectRoot, customerDatabase)
      config.extraResources.push({ from: identity.manifest, to: ACTIVATION_MANIFEST },
        { from: identity.signature, to: ACTIVATION_SIGNATURE })
      const targets = kind === 'development' ? ['dir'] : ['dir', 'zip']
      await build({ projectRoot, config, targets, identity })
      const app = inside(output, path.join(output, 'win-unpacked'))
      requireUnlinkedAncestors(projectRoot, app)
      await verify(app)
      verifyBuildIdentity(app, identity)
      await verifyPreservedFiles(snapshot, app, projectRoot, customerDatabase)
      for (const forbidden of ['activation', 'logs', 'session']) {
        if (exists(path.join(app, 'data', forbidden))) throw new Error(`Unexpected runtime data in release staging: ${forbidden}`)
      }
      const archives = fs.readdirSync(output).filter(name => name.endsWith('.zip'))
      if (archives.length !== (kind === 'release' ? 1 : 0)) throw new Error(`Unexpected ZIP archive count for ${kind}`)
      const archive = archives[0] ? inside(output, path.join(output, archives[0])) : null
      if (archive) {
        requireUnlinkedAncestors(projectRoot, archive)
        await verifyArchive(archive, app)
        removeBuildDirectory(buildRoot, work, 'release/customer-database')
      }
      stages.set(kind, { app, identity, archive })
    }
    await requireStopped(source, probe)
    if (!sameManifest(before, await preservedFingerprint(source))) {
      throw new Error('旧发行包数据在构建期间发生变化，已停止发布；原目录与备份均保留。')
    }
    // Keep all existing data in place, including old activation files needed
    // for first-run migration, logs and caches. Do not rename/delete its root.
    // If publishing fails, both the full data backup and staged build remain.
    const development = stages.get('development')
    const customer = stages.get('release')
    if (development) {
      const hadSourceData = exists(path.join(source, 'data'))
      fs.mkdirSync(source, { recursive: true })
      copyTree(development.app, source, { skipData: hadSourceData, workspaceRoot: projectRoot })
      await verify(source)
      verifyBuildIdentity(source, development.identity)
      const legacyExecutable = path.join(source, LEGACY_PLAY_EXECUTABLE)
      if (exists(legacyExecutable)) {
        requireUnlinkedAncestors(source, legacyExecutable)
        if (!fs.lstatSync(legacyExecutable).isFile()) {
          throw new Error(`Expected a regular legacy launcher file: ${legacyExecutable}`)
        }
        fs.renameSync(legacyExecutable, path.join(work, LEGACY_PLAY_EXECUTABLE))
      }
    }
    const archive = customer ? inside(release, path.join(release, path.basename(customer.archive))) : null
    if (archive) publishArchive(customer.archive, archive)
    const result = { passed: true, target, source, work, preserved: PRESERVED_ROOTS.filter(relative => exists(path.join(snapshot, relative))),
      archives: archive ? [archive] : [],
      buildIds: Object.fromEntries([...stages].map(([kind, stage]) => [kind, stage.identity.buildId])) }
    fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(result, null, 2))
    try {
      cleanSuccessfulBuilds(buildRoot, source, work)
    } catch (error) {
      console.warn('发布已完成，清理暂存文件时出错', error.message)
    }
    console.log(JSON.stringify(result, null, 2))
    return result
  } catch (error) {
    if (work) {
      fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify({ passed: false, error: error.message, work }, null, 2))
      error.message += `\n备份和构建文件保留于：${work}`
    }
    throw error
  } finally {
    if (lockCreated) fs.unlinkSync(lock)
  }
}

if (require.main === module) {
  rebuildPortable({ target: process.argv[2] || 'dist' }).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

module.exports = { rebuildPortable, createBuildConfig, preservedFingerprint, runningPackageProcesses, publishArchive, buildRelease, verifyReleaseArchive }

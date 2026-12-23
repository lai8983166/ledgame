const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')

function releaseGameIds(config) {
  const list = config?.['正式游戏列表']
  const ids = Object.values(list || {})
  if (!ids.length || Array.isArray(list) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)
      || new Set(ids).size !== ids.length) {
    throw new Error('正式游戏列表必须包含唯一的正整数游戏 ID')
  }
  return ids.sort((a, b) => a - b)
}

// Work only on an exclusive copy. Never open the live database or its snapshot
// via JDBC. Use the same H2 version as the embedded service.
async function prepareReleaseDatabase({ projectRoot, snapshot, stage, env }) {
  const ids = releaseGameIds(JSON.parse(fs.readFileSync(path.join(projectRoot, 'release-games.json'), 'utf8')))
  const resources = path.join(projectRoot, 'build-resources')
  const builder = createRequire(require.resolve('electron-builder'))
  const packaging = createRequire(builder.resolve('app-builder-lib'))
  const backend = await packaging('unzipper').Open.file(path.join(resources, 'backend', 'ledGame-backend.jar'))
  const drivers = backend.files.filter(entry => /^BOOT-INF\/lib\/h2-[^/]+\.jar$/.test(entry.path))
  if (drivers.length !== 1) throw new Error('Expected one H2 driver in the packaged backend')
  const driver = path.join(stage, 'h2.jar')
  fs.writeFileSync(driver, await drivers[0].buffer(), { flag: 'wx' })

  const directory = path.join(stage, 'customer-database')
  const runtime = path.join(directory, 'runtime')
  const database = path.join(runtime, 'ledgame')
  const existing = path.join(snapshot, 'data', 'database', 'runtime', 'ledgame.mv.db')
  const seed = path.join(resources, 'seed-database', 'runtime', 'ledgame.mv.db')
  fs.mkdirSync(runtime, { recursive: true })
  fs.copyFileSync(fs.existsSync(existing) ? existing : seed, database + '.mv.db', fs.constants.COPYFILE_EXCL)

  const java = path.join(resources, 'jre', 'bin', 'java.exe')
  const url = `jdbc:h2:file:${database};MODE=MySQL;DATABASE_TO_LOWER=TRUE;IFEXISTS=TRUE`
  function run(tool, options, connection = url) {
    return execFileSync(java, ['-cp', driver, 'org.h2.tools.' + tool,
      '-url', connection, '-user', 'sa', '-password', '', ...options],
    { env, cwd: stage, windowsHide: true, encoding: 'utf8', timeout: 120000 })
  }
  // Older factory seeds predate game_category. Spring creates it at first launch.
  const readOnly = url + ';ACCESS_MODE_DATA=r'
  const tables = run('Shell', ['-sql', 'SHOW TABLES'], readOnly)
  if (/Error:|Exception/.test(tables)) throw new Error(tables)
  const statements = [`DELETE FROM game WHERE id NOT IN (${ids.join(',')})`]
  if (/^game_category\s*\|/im.test(tables)) {
    statements.push(`DELETE FROM game_category WHERE NOT EXISTS
      (SELECT 1 FROM game WHERE first_catalog = CAST(game_category.id AS VARCHAR))`)
  }
  statements.push('SHUTDOWN COMPACT')
  const script = path.join(stage, 'filter-games.sql')
  fs.writeFileSync(script, statements.join(';\n') + ';', { flag: 'wx' })
  run('RunScript', ['-script', script])
  const rows = run('Shell', ['-sql', "SELECT CONCAT('game-id=', id) AS entry FROM game ORDER BY id"],
    readOnly)
  const actual = Array.from(rows.matchAll(/^game-id=(\d+)\s*$/gm), match => Number(match[1]))
  if (actual.join(',') !== ids.join(',')) {
    throw new Error(`正式游戏列表不匹配，预期 ID ${ids}，实际 ID ${actual}`)
  }
  console.log(`Verified ZIP game IDs: ${actual}`)
  return directory
}

module.exports = { releaseGameIds, prepareReleaseDatabase }

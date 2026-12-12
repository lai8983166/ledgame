const fs = require('node:fs')
const path = require('node:path')

const buildRoot = path.resolve(__dirname, '../../.build')

// Only register fresh, isolated test directories. Top-level evidence stays available.
function cleanTestRuntime(directory) {
  try {
    const relative = path.relative(buildRoot, directory)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return
    if (fs.realpathSync(directory) !== path.resolve(directory)) return
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const child = path.join(directory, entry.name)
      if (fs.lstatSync(child).isSymbolicLink()) continue
      fs.rmSync(child, { recursive: true, maxRetries: 3 })
    }
    if (!fs.readdirSync(directory).length) fs.rmdirSync(directory)
  } catch (error) {
    console.warn('测试临时目录清理未完成', directory, error.message)
  }
}

function cleanOnSuccess(directory) {
  process.once('exit', code => {
    if (code === 0) cleanTestRuntime(directory)
  })
}

module.exports = { cleanTestRuntime, cleanOnSuccess }

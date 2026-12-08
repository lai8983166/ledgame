const path = require('node:path')

const gameExecutableName = 'touch_display_direct_start.exe'

function executableStartsGame(isPackaged, executablePath) {
  return isPackaged && path.win32.basename(executablePath).toLowerCase() === gameExecutableName.toLowerCase()
}

module.exports = { executableStartsGame, gameExecutableName }

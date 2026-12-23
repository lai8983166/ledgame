const path = require('node:path')
const { isIPv4 } = require('node:net')
const { createApplicationResourcePaths } = require('./application-resource-paths.cjs')

const ENTRY_METHODS = Object.freeze(['touch', 'coin', 'wristband'])
const APPLICATION_MODES = Object.freeze(['debug', 'game'])
const subtitleStyles = require('./secondary-subtitle-styles.json')
const TOUCH_IDLE_PROMPT_DEFAULTS = Object.freeze({
  'zh-CN': '开始游戏',
  'en-US': 'Start Game',
  'es-ES': 'Iniciar juego',
  'pt-PT': 'Iniciar jogo',
  'fr-FR': 'Démarrer le jeu',
  'de-DE': 'Spiel starten',
  'pl-PL': 'Rozpocznij grę',
  'ru-RU': 'Начать игру',
  'vi-VN': 'Bắt đầu trò chơi',
  'it-IT': 'Avvia gioco',
  'cs-CZ': 'Spustit hru',
  'ko-KR': '게임 시작',
  'ro-RO': 'Pornește jocul',
  'ar-SA': 'ابدأ اللعبة',
})
const TOUCH_IDLE_PROMPT_MAX_LENGTH = 48
const TOUCH_IDLE_PROMPT_FONT_SIZE_DEFAULT = 72
const TOUCH_IDLE_PROMPT_FONT_SIZE_MIN = 32
const TOUCH_IDLE_PROMPT_FONT_SIZE_MAX = 200
const SECONDARY_IDLE_PROMPT_DEFAULT = 'LED FLOOR GAME'
const SECONDARY_IDLE_PROMPT_MAX_LENGTH = 64
const SECONDARY_IDLE_PROMPT_FONT_SIZE_DEFAULT = 72
const SECONDARY_IDLE_PROMPT_FONT_SIZE_MIN = 32
const SECONDARY_IDLE_PROMPT_FONT_SIZE_MAX = 200
const APPLICATION_TITLE_DEFAULT = 'LED Game'
const NAVIGATION_TITLE_DEFAULT = '我的游戏'
const TOUCH_EXIT_PASSWORD_DEFAULT = '888888'
const SECONDARY_DISPLAY_BACKGROUND_DEFAULT = null
const SECONDARY_IDLE_MEDIA_DEFAULT = null
const DEFAULT_APPLICATION_SETTINGS = Object.freeze({
  entryMethod: 'touch',
  coinCount: 1,
  mode: 'game',
  memberPlatformHost: '127.0.0.1',
  memberPlatformPort: 8090,
  openSecondaryOnStartup: false,
  secondaryDisplay: null,
  touchIdlePromptTexts: TOUCH_IDLE_PROMPT_DEFAULTS,
  touchIdlePromptFontSize: TOUCH_IDLE_PROMPT_FONT_SIZE_DEFAULT,
  touchPreparationTimeoutSeconds: 20,
  touchReadyCountdownSeconds: 5,
  secondaryIdlePromptText: SECONDARY_IDLE_PROMPT_DEFAULT,
  secondaryIdleSubtitleText: '',
  secondaryIdleSubtitleStyle: 'sans',
  secondaryIdlePromptFontSize: SECONDARY_IDLE_PROMPT_FONT_SIZE_DEFAULT,
  secondaryIdleSubtitleFontSize: SECONDARY_IDLE_PROMPT_FONT_SIZE_DEFAULT,
  applicationTitle: APPLICATION_TITLE_DEFAULT,
  navigationTitle: NAVIGATION_TITLE_DEFAULT,
  applicationIconPath: null,
  secondaryDisplayBackgroundPath: SECONDARY_DISPLAY_BACKGROUND_DEFAULT,
  secondaryIdleMediaPath: SECONDARY_IDLE_MEDIA_DEFAULT,
  touchExitPassword: TOUCH_EXIT_PASSWORD_DEFAULT,
})

function normalizeNavigationTitle(value) {
  const title = typeof value === 'string' ? value.trim() : ''
  return title && Array.from(title).length <= 64 ? title : NAVIGATION_TITLE_DEFAULT
}

function normalizeTouchExitPassword(value) {
  return typeof value === 'string' && /^\d{4,12}$/.test(value)
    ? value : TOUCH_EXIT_PASSWORD_DEFAULT
}

function normalizeBounds(value) {
  if (!value || typeof value !== 'object') {
    return null
  }
  const bounds = {
    x: Number(value.x),
    y: Number(value.y),
    width: Number(value.width),
    height: Number(value.height),
  }
  return Object.values(bounds).every(Number.isFinite) && bounds.width > 0 && bounds.height > 0
    ? bounds
    : null
}

function normalizeSecondaryDisplay(value) {
  if (!value || typeof value !== 'object') {
    return null
  }
  const id = String(value.id ?? '').trim()
  const label = String(value.label ?? '').trim()
  const bounds = normalizeBounds(value.bounds)
  if (!id || !bounds) {
    return null
  }
  return {
    id,
    label,
    bounds,
  }
}

function normalizeTouchIdlePromptTexts(value) {
  const source = value && typeof value === 'object'
    ? value
    : typeof value === 'string'
      ? { 'zh-CN': value }
      : {}
  return Object.fromEntries(Object.entries(TOUCH_IDLE_PROMPT_DEFAULTS).map(([locale, fallback]) => {
    const text = typeof source[locale] === 'string' ? source[locale].trim() : ''
    return [locale, text && Array.from(text).length <= TOUCH_IDLE_PROMPT_MAX_LENGTH ? text : fallback]
  }))
}

function normalizeTouchIdlePromptFontSize(value) {
  return Number.isInteger(value)
    && value >= TOUCH_IDLE_PROMPT_FONT_SIZE_MIN
    && value <= TOUCH_IDLE_PROMPT_FONT_SIZE_MAX
    ? value
    : TOUCH_IDLE_PROMPT_FONT_SIZE_DEFAULT
}

function normalizeSecondaryIdlePromptText(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text && Array.from(text).length <= SECONDARY_IDLE_PROMPT_MAX_LENGTH
    ? text : SECONDARY_IDLE_PROMPT_DEFAULT
}

function normalizeSecondaryIdlePromptFontSize(value) {
  return Number.isInteger(value)
    && value >= SECONDARY_IDLE_PROMPT_FONT_SIZE_MIN
    && value <= SECONDARY_IDLE_PROMPT_FONT_SIZE_MAX
    ? value
    : SECONDARY_IDLE_PROMPT_FONT_SIZE_DEFAULT
}

function normalizeMemberPlatformHost(value) {
  const host = typeof value === 'string' ? value.trim() : ''
  return host && !host.includes('/') && !host.includes(':') ? host : DEFAULT_APPLICATION_SETTINGS.memberPlatformHost
}

function normalizeMemberPlatformPort(value) {
  const port = Number(value)
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? port
    : DEFAULT_APPLICATION_SETTINGS.memberPlatformPort
}

function normalizeApplicationSettings(value) {
  const source = value && typeof value === 'object' ? value : {}
  return {
    entryMethod: ENTRY_METHODS.includes(source.entryMethod)
      ? source.entryMethod
      : DEFAULT_APPLICATION_SETTINGS.entryMethod,
    // Global debug mode is retired; editor debugging owns its simulation session.
    mode: 'game',
    coinCount: Number.isInteger(source.coinCount) && source.coinCount >= 1 && source.coinCount <= 999 ? source.coinCount : 1,
    memberPlatformHost: normalizeMemberPlatformHost(source.memberPlatformHost),
    memberPlatformPort: normalizeMemberPlatformPort(source.memberPlatformPort),
    openSecondaryOnStartup: source.openSecondaryOnStartup === true,
    secondaryDisplay: normalizeSecondaryDisplay(source.secondaryDisplay),
    touchIdlePromptTexts: normalizeTouchIdlePromptTexts(
      source.touchIdlePromptTexts ?? source.touchIdlePromptText,
    ),
    touchIdlePromptFontSize: normalizeTouchIdlePromptFontSize(source.touchIdlePromptFontSize),
    touchPreparationTimeoutSeconds: Number.isInteger(source.touchPreparationTimeoutSeconds)
      && source.touchPreparationTimeoutSeconds >= 1 && source.touchPreparationTimeoutSeconds <= 3600
      ? source.touchPreparationTimeoutSeconds : 20,
    touchReadyCountdownSeconds: Number.isInteger(source.touchReadyCountdownSeconds)
      && source.touchReadyCountdownSeconds >= 1 && source.touchReadyCountdownSeconds <= 3600
      ? source.touchReadyCountdownSeconds : DEFAULT_APPLICATION_SETTINGS.touchReadyCountdownSeconds,
    secondaryIdlePromptText: normalizeSecondaryIdlePromptText(source.secondaryIdlePromptText),
    secondaryIdleSubtitleText: typeof source.secondaryIdleSubtitleText === 'string' && Array.from(source.secondaryIdleSubtitleText.trim()).length <= SECONDARY_IDLE_PROMPT_MAX_LENGTH ? source.secondaryIdleSubtitleText.trim() : '',
    secondaryIdleSubtitleStyle: subtitleStyles.includes(source.secondaryIdleSubtitleStyle) ? source.secondaryIdleSubtitleStyle : 'sans',
    secondaryIdlePromptFontSize: normalizeSecondaryIdlePromptFontSize(source.secondaryIdlePromptFontSize),
    secondaryIdleSubtitleFontSize: normalizeSecondaryIdlePromptFontSize(source.secondaryIdleSubtitleFontSize ?? source.secondaryIdlePromptFontSize),
    applicationTitle: APPLICATION_TITLE_DEFAULT,
    navigationTitle: normalizeNavigationTitle(source.navigationTitle ?? (source.applicationTitle?.trim?.() !== APPLICATION_TITLE_DEFAULT ? source.applicationTitle : null)),
    applicationIconPath: typeof source.applicationIconPath === 'string' && source.applicationIconPath.trim()
      ? path.resolve(source.applicationIconPath) : null,
    secondaryDisplayBackgroundPath: typeof source.secondaryDisplayBackgroundPath === 'string'
      && source.secondaryDisplayBackgroundPath.trim()
      ? path.resolve(source.secondaryDisplayBackgroundPath) : SECONDARY_DISPLAY_BACKGROUND_DEFAULT,
    secondaryIdleMediaPath: typeof source.secondaryIdleMediaPath === 'string'
      && source.secondaryIdleMediaPath.trim()
      ? path.resolve(source.secondaryIdleMediaPath) : SECONDARY_IDLE_MEDIA_DEFAULT,
    touchExitPassword: normalizeTouchExitPassword(source.touchExitPassword),
  }
}

function validateSettingsPatch(value) {
  const patch = value && typeof value === 'object' ? value : {}
  if ('openSecondaryOnStartup' in patch && typeof patch.openSecondaryOnStartup !== 'boolean') {
    throw new Error('Expected a boolean startup display setting')
  }
  if ('touchPreparationTimeoutSeconds' in patch && (!Number.isInteger(patch.touchPreparationTimeoutSeconds)
    || patch.touchPreparationTimeoutSeconds < 1 || patch.touchPreparationTimeoutSeconds > 3600)) {
    throw new Error('Touch preparation timeout must be an integer between 1 and 3600 seconds')
  }
  if ('touchReadyCountdownSeconds' in patch && (!Number.isInteger(patch.touchReadyCountdownSeconds)
    || patch.touchReadyCountdownSeconds < 1 || patch.touchReadyCountdownSeconds > 3600)) {
    throw new Error('Touch ready countdown must be an integer between 1 and 3600 seconds')
  }
  if ('secondaryIdleSubtitleFontSize' in patch && (!Number.isInteger(patch.secondaryIdleSubtitleFontSize)
    || patch.secondaryIdleSubtitleFontSize < SECONDARY_IDLE_PROMPT_FONT_SIZE_MIN
    || patch.secondaryIdleSubtitleFontSize > SECONDARY_IDLE_PROMPT_FONT_SIZE_MAX)) {
    throw new Error('Secondary idle subtitle font size must be an integer between 32 and 200')
  }
  if ('coinCount' in patch && (!Number.isInteger(patch.coinCount) || patch.coinCount < 1 || patch.coinCount > 999)) throw new Error('Coin count must be an integer between 1 and 999')
  if ('secondaryIdleSubtitleText' in patch && (typeof patch.secondaryIdleSubtitleText !== 'string' || Array.from(patch.secondaryIdleSubtitleText.trim()).length > SECONDARY_IDLE_PROMPT_MAX_LENGTH)) throw new Error('Secondary idle subtitle must contain at most 64 characters')
  if ('secondaryIdleSubtitleStyle' in patch && !subtitleStyles.includes(patch.secondaryIdleSubtitleStyle)) throw new Error('Invalid secondary idle subtitle style')
  if ('entryMethod' in patch && !ENTRY_METHODS.includes(patch.entryMethod)) {
    throw new Error(`Unsupported entry method: ${patch.entryMethod}`)
  }
  if ('mode' in patch && !APPLICATION_MODES.includes(patch.mode)) {
    throw new Error(`Unsupported application mode: ${patch.mode}`)
  }
  if ('navigationTitle' in patch && (typeof patch.navigationTitle !== 'string'
    || !patch.navigationTitle.trim() || Array.from(patch.navigationTitle.trim()).length > 64)) {
    throw new Error('Navigation title must contain 1 to 64 characters')
  }
  if ('touchExitPassword' in patch && (typeof patch.touchExitPassword !== 'string'
    || !/^\d{4,12}$/.test(patch.touchExitPassword))) {
    throw new Error('Touch exit password must contain 4 to 12 digits')
  }
  if ('secondaryDisplayBackgroundPath' in patch && patch.secondaryDisplayBackgroundPath !== null
    && (typeof patch.secondaryDisplayBackgroundPath !== 'string' || !patch.secondaryDisplayBackgroundPath.trim())) {
    throw new Error('Secondary display background path must be a file path or null')
  }
  if ('secondaryIdleMediaPath' in patch && patch.secondaryIdleMediaPath !== null
    && (typeof patch.secondaryIdleMediaPath !== 'string' || !patch.secondaryIdleMediaPath.trim())) {
    throw new Error('Secondary idle media path must be a file path or null')
  }
  if ('memberPlatformHost' in patch && (typeof patch.memberPlatformHost !== 'string'
    || !isIPv4(patch.memberPlatformHost.trim()))) {
    throw new Error('Member platform host is invalid')
  }
  if ('memberPlatformPort' in patch && normalizeMemberPlatformPort(patch.memberPlatformPort) !== Number(patch.memberPlatformPort)) {
    throw new Error('Member platform port must be between 1 and 65535')
  }
  if ('touchIdlePromptTexts' in patch || 'touchIdlePromptText' in patch) {
    const value = patch.touchIdlePromptTexts ?? patch.touchIdlePromptText
    if (!value || typeof value !== 'object' && typeof value !== 'string') {
      throw new Error('Touch idle prompt texts must be a locale map or string')
    }
    const entries = typeof value === 'string' ? [['zh-CN', value]] : Object.entries(value)
    for (const [locale, rawText] of entries) {
      if (!(locale in TOUCH_IDLE_PROMPT_DEFAULTS)) continue
      if (typeof rawText !== 'string' || !rawText.trim()) {
        throw new Error(`Touch idle prompt text for ${locale} must not be blank`)
      }
      if (Array.from(rawText.trim()).length > TOUCH_IDLE_PROMPT_MAX_LENGTH) {
        throw new Error(`Touch idle prompt text for ${locale} must be at most ${TOUCH_IDLE_PROMPT_MAX_LENGTH} characters`)
      }
    }
  }
  if (
    'touchIdlePromptFontSize' in patch &&
    (!Number.isInteger(patch.touchIdlePromptFontSize)
      || patch.touchIdlePromptFontSize < TOUCH_IDLE_PROMPT_FONT_SIZE_MIN
      || patch.touchIdlePromptFontSize > TOUCH_IDLE_PROMPT_FONT_SIZE_MAX)
  ) {
    throw new Error(
      `Touch idle prompt font size must be an integer between ${TOUCH_IDLE_PROMPT_FONT_SIZE_MIN} and ${TOUCH_IDLE_PROMPT_FONT_SIZE_MAX}`,
    )
  }
  if ('secondaryIdlePromptText' in patch && (typeof patch.secondaryIdlePromptText !== 'string'
    || !patch.secondaryIdlePromptText.trim()
    || Array.from(patch.secondaryIdlePromptText.trim()).length > SECONDARY_IDLE_PROMPT_MAX_LENGTH)) {
    throw new Error(`Secondary idle prompt text must contain 1 to ${SECONDARY_IDLE_PROMPT_MAX_LENGTH} characters`)
  }
  if (
    'secondaryIdlePromptFontSize' in patch &&
    (!Number.isInteger(patch.secondaryIdlePromptFontSize)
      || patch.secondaryIdlePromptFontSize < SECONDARY_IDLE_PROMPT_FONT_SIZE_MIN
      || patch.secondaryIdlePromptFontSize > SECONDARY_IDLE_PROMPT_FONT_SIZE_MAX)
  ) {
    throw new Error(
      `Secondary idle prompt font size must be an integer between ${SECONDARY_IDLE_PROMPT_FONT_SIZE_MIN} and ${SECONDARY_IDLE_PROMPT_FONT_SIZE_MAX}`,
    )
  }
  if (
    'secondaryDisplay' in patch &&
    patch.secondaryDisplay !== null &&
    !normalizeSecondaryDisplay(patch.secondaryDisplay)
  ) {
    throw new Error('Invalid secondary display selection')
  }
  return patch
}

// Keep legacy invalid values visible for correction, but never pass them to Java.
function memberPlatformRuntimeHost(host) {
  return isIPv4(host) ? host : DEFAULT_APPLICATION_SETTINGS.memberPlatformHost
}

function createApplicationSettingsStore({ fs, settingsPath, resourceRoot, configureMemberPlatform }) {
  if (!fs || !settingsPath) {
    throw new Error('Application settings store requires fs and settingsPath')
  }

  let cachedSettings = null
  let writeQueue = Promise.resolve()
  const resources = resourceRoot ? createApplicationResourcePaths(resourceRoot) : null

  async function get() {
    if (cachedSettings) {
      return structuredClone(cachedSettings)
    }
    try {
      const content = await fs.readFile(settingsPath, 'utf8')
      const stored = JSON.parse(content)
      cachedSettings = normalizeApplicationSettings(resources ? resources.hydrate(stored) : stored)
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.name !== 'SyntaxError') {
        throw error
      }
      cachedSettings = normalizeApplicationSettings(null)
    }
    return structuredClone(cachedSettings)
  }

  async function update(value) {
    const validated = validateSettingsPatch(value)
    const patch = resources ? resources.hydrate(validated, { strict: true }) : validated
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      const current = await get()
      const next = normalizeApplicationSettings({
        ...current,
        ...patch,
        secondaryDisplay:
          'secondaryDisplay' in patch ? patch.secondaryDisplay : current.secondaryDisplay,
      })
      const directory = path.dirname(settingsPath)
      const temporaryPath = `${settingsPath}.tmp`
      await fs.mkdir(directory, { recursive: true })
      const stored = resources ? resources.serialize(next) : next
      const connectionChanged = next.memberPlatformHost !== current.memberPlatformHost
        || next.memberPlatformPort !== current.memberPlatformPort
      let applied = false
      try {
        await fs.writeFile(temporaryPath, `${JSON.stringify(stored, null, 2)}\n`, 'utf8')
        if (configureMemberPlatform && connectionChanged) {
          await configureMemberPlatform(next.memberPlatformHost, next.memberPlatformPort)
          applied = true
        }
        await fs.rename(temporaryPath, settingsPath)
      } catch (error) {
        await fs.rm(temporaryPath, { force: true }).catch(() => {})
        if (applied) {
          try {
            await configureMemberPlatform(memberPlatformRuntimeHost(current.memberPlatformHost), current.memberPlatformPort)
          } catch (rollbackError) {
            console.error('Could not restore member platform connection', rollbackError)
          }
        }
        throw error
      }
      cachedSettings = next
      return structuredClone(next)
    })
    return writeQueue
  }

  return { get, update }
}

module.exports = {
  APPLICATION_MODES,
  APPLICATION_TITLE_DEFAULT,
  NAVIGATION_TITLE_DEFAULT,
  DEFAULT_APPLICATION_SETTINGS,
  ENTRY_METHODS,
  TOUCH_IDLE_PROMPT_DEFAULTS,
  TOUCH_IDLE_PROMPT_FONT_SIZE_DEFAULT,
  TOUCH_IDLE_PROMPT_FONT_SIZE_MAX,
  TOUCH_IDLE_PROMPT_FONT_SIZE_MIN,
  TOUCH_IDLE_PROMPT_MAX_LENGTH,
  SECONDARY_IDLE_PROMPT_DEFAULT,
  SECONDARY_IDLE_PROMPT_FONT_SIZE_DEFAULT,
  SECONDARY_IDLE_PROMPT_FONT_SIZE_MAX,
  SECONDARY_IDLE_PROMPT_FONT_SIZE_MIN,
  SECONDARY_IDLE_PROMPT_MAX_LENGTH,
  TOUCH_EXIT_PASSWORD_DEFAULT,
  SECONDARY_DISPLAY_BACKGROUND_DEFAULT,
  SECONDARY_IDLE_MEDIA_DEFAULT,
  createApplicationSettingsStore,
  memberPlatformRuntimeHost,
  normalizeApplicationSettings,
  normalizeSecondaryDisplay,
}

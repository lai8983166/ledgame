const path = require('node:path')
const childProcess = require('node:child_process')
const nodeNet = require('node:net')
const { createDebugFrameServer } = require('./debug-frame-server.cjs')
const nodeFs = require('node:fs')
const fs = require('node:fs/promises')
const { gameId: normalizeGameRecordId, exportGameRecord, importGameRecord } = require('./game-transfer.cjs')
const { createLibraryFolder, importMediaFiles, resolveLibraryFolder } = require('./media-library-import.cjs')
const { createApplicationResourcePaths } = require('./application-resource-paths.cjs')
const { streamMediaFile } = require('./media-file-response.cjs')
const { app, BrowserWindow, clipboard, dialog, ipcMain: nativeIpcMain, Menu, nativeImage, protocol, shell, screen } = require('electron')
const { resolveLaunchOptions, createBackendEnvironment, backendArguments, packagedActivationEnvironment, verifyBackendIntegrity } = require('./backend-protection.cjs')
const { configureDataDirectory } = require('./portable-data.cjs')
const { executableStartsGame } = require('./game-launch.cjs')
const { resolveActivationStorage } = require('./activation-storage.cjs')
const { registerActivationIpc, createActivationIpcGate } = require('./game-activation.cjs')
const ipcMain = createActivationIpcGate({ ipcMain: nativeIpcMain, requireActivated: requireGameActivation })
const {
  appendPreparationWristband,
  debugGameSplitBounds,
  gameFlowWindowPlan,
  isTouchExitCode,
  preparationRequest,
  queueRequest,
  shouldInitializeSystemIdle,
} = require('./game-flow.cjs')
const {
  createLanguagePreferenceStore,
} = require('./language-settings.cjs')
const {
  createApplicationSettingsStore,
  memberPlatformRuntimeHost,
} = require('./application-settings.cjs')
const {
  MAX_BACKGROUND_BYTES,
  applyApplicationBrand: applyBrandToWindows,
  installApplicationIcon,
  installSecondaryDisplayBackground,
  installSecondaryIdleMedia,
  toPublicApplicationSettings,
} = require('./application-branding.cjs')
const { createApplicationResourcePreview } = require('./application-resource-preview.cjs')
const { createSplashLifecycle } = require('./splash-lifecycle.cjs')
const { createBackendReadiness, createCloseApproval, finishTouchSession } = require('./application-lifecycle.cjs')
const {
  describeDisplays,
  automaticSecondaryDisplay,
  secondaryWindowPlacement,
  toDisplaySelection,
} = require('./secondary-display.cjs')
const {
  appendBoundedLogSync,
  createBoundedLogSink,
  resolveRuntimeLogOptions,
} = require('./runtime-logs.cjs')
const {
  refreshDatabaseFiles,
  restoreDatabaseFiles,
} = require('./database-refresh.cjs')
const {
  normalizeConfigDraft,
  normalizeWiringDraft,
  normalizeSearchRequest,
  normalizeDebugStartRequest,
  normalizePointTestRequest,
  normalizeLogCaptureRequest,
  normalizeSaveFilePayload,
} = require('./elc408Ipc.cjs')
const {
  inferFrameSize,
} = require('./frame-size.cjs')
const {
  createKeyboardWristbandReader,
  normalizeWristbandId,
} = require('./wristband-reader.cjs')
const {
  restoreBrowserWindowFocus,
  createDeferredWindowPresentation,
  showNativeDialogWithFocusRestore,
} = require('./window-focus.cjs')

const launchOptions = resolveLaunchOptions(app.isPackaged)
const isDev = Boolean(launchOptions.devServerUrl)
const shouldUseEmbeddedBackend = !launchOptions.backendUrl
const preferredBackendPort = Number(process.env.LED_PORTABLE_BACKEND_PORT || 37680)
let framePort = Number(process.env.LED_DEBUG_TCP_PORT || 3002)
const runtimeStateThrottleMs = Number(process.env.LED_RUNTIME_STATE_THROTTLE_MS || 100)
const mediaProtocol = 'led-media'
const idleMediaProtocol = 'led-idle-media'
const mediaRootName = 'media'
const imageExtensions = new Set(['.apng', '.avif', '.bmp', '.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'])
const videoExtensions = new Set(['.m4v', '.mov', '.mp4', '.ogg', '.ogv', '.webm'])
const audioExtensions = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac'])
const runtimeLogOptions = resolveRuntimeLogOptions(process.env)
const layoutDiagnosticsEnabled = process.env.LED_LAYOUT_DIAGNOSTICS === 'true'

const customMainTitleBarEnabled = process.platform === 'win32'

protocol.registerSchemesAsPrivileged([
  {
    scheme: idleMediaProtocol,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
  {
    scheme: mediaProtocol,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
])

try {
  configureDataDirectory({ app, fs: nodeFs })
} catch (error) {
  // Do not initialize stores, windows or the backend after a storage failure.
  // Wait for readiness so this remains an ordinary startup error dialog.
  app.whenReady().then(() => {
    dialog.showErrorBox('LED Game 数据目录不可用', error.message)
    app.exit(1)
  }).catch(() => app.exit(1))
  return
}

const launchDirectlyInGame = executableStartsGame(app.isPackaged, app.getPath('exe'))
if (!app.requestSingleInstanceLock({ enterGame: launchDirectlyInGame })) {
  app.quit()
  return
}

const languagePreferences = createLanguagePreferenceStore({
  fs,
  settingsPath: path.join(app.getPath('userData'), 'settings', 'language.json'),
})
const applicationSettings = createApplicationSettingsStore({
  fs,
  settingsPath: path.join(app.getPath('userData'), 'settings', 'application.json'),
  configureMemberPlatform: (host, port) => backendRequest('/api/member-platform/connection', {
    method: 'PUT',
    body: JSON.stringify({ host, port }),
  }),
  resourceRoot: app.getPath('userData'),
})

const applicationResources = createApplicationResourcePreview({ settingsStore: applicationSettings })

appendStartupLog('Electron main loaded')

let mainWindow
let splashWindow
let debugWindow
let touchWindow
let secondaryWindow
let secondaryWindowDisplayId = null
let touchPresentationMode = 'debug'
let touchKeyboardEditableFocused = false
let currentEntryMethod = 'touch'
let backendBaseUrl = launchOptions.backendUrl || 'http://127.0.0.1:8080'
let runtimeStateStreamUrl = launchOptions.runtimeStateUrl || defaultRuntimeStateStreamUrl(backendBaseUrl)
let latestFrame = null
let latestEngineState = null
const debugFrameServer = createDebugFrameServer({
  isActivated: () => activationConfirmed,
  onPayload: publishFrame,
  onWarning: error => console.warn(`LED debug TCP socket error: ${error.message || String(error)}`),
})
let runtimeStateSocket = null
let runtimeStateReconnectTimer = null
let runtimeStateStreamStopped = false
let pendingRuntimeState = null
let runtimeStatePublishTimer = null
let embeddedBackendProcess = null
let embeddedBackendLogSink = null
let databaseRefreshPromise = null
let NodeWebSocket = null
let quitCleanupStarted = false
let quitCleanupFinished = false
let mainCloseApproved = false
let quitRequestPromise = null
let mainCloseListening = false
let mainReadyToShow = false
let initialGamePresentationPending = launchDirectlyInGame
let gameLaunchRequested = launchDirectlyInGame
let gameLaunchInProgress = false
let activationConfirmed = false
let activationFeaturesStarted = false
let startupDisplayChecked = false
const startupAbortController = new AbortController()
const backendReadiness = createBackendReadiness((state) => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('backend-status-changed', state)
  }
})
const mainCloseApproval = createCloseApproval({
  isAvailable: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainCloseListening),
  send: (request) => mainWindow.webContents.send('window:close-requested', request),
})

function activateMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  mainWindow.webContents.focus()
}

function revealMainWindowAfterGameLaunch() {
  if (!initialGamePresentationPending) return
  initialGamePresentationPending = false
  if (!mainReadyToShow) return
  activateMainWindow()
  splashLifecycle.close('main-ready')
  splashWindow = null
}

async function requestApplicationQuit() {
  if (quitCleanupStarted) return
  if (quitRequestPromise) return quitRequestPromise
  quitRequestPromise = (async () => {
    if (!await mainCloseApproval.request()) return
    mainCloseApproved = true
    app.quit()
  })().finally(() => { quitRequestPromise = null })
  return quitRequestPromise
}

app.on('second-instance', (_event, _argv, _workingDirectory, additionalData) => {
  if (additionalData?.enterGame !== true) {
    if (initialGamePresentationPending) revealMainWindowAfterGameLaunch()
    else activateMainWindow()
    return
  }
  if (touchPresentationMode === 'game' && touchWindow && !touchWindow.isDestroyed()) {
    if (touchWindow.isVisible() || touchWindow.isMinimized()) activateTouchWindow()
    return
  }
  if (quitCleanupStarted || gameLaunchRequested || gameLaunchInProgress) return
  gameLaunchRequested = true
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainReadyToShow) activateMainWindow()
  mainWindow.webContents.send('window:game-launch-requested')
})
const splashLifecycle = createSplashLifecycle({
  createWindow: () => {
    const window = new BrowserWindow({
      width: 420, height: 260, frame: false, resizable: false, show: false,
      backgroundColor: '#07131e', alwaysOnTop: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) window.show()
    })
    window.loadFile(path.join(__dirname, 'splash.html'))
    return window
  },
  onWatchdog: () => handleStartupFailure(new Error('启动超时，请检查游戏服务配置与运行日志。')),
})

function appendStartupLog(message) {
  const logsDir = path.join(app.getPath('userData'), 'logs')
  appendBoundedLogSync(
    path.join(logsDir, 'startup.log'),
    `[${new Date().toISOString()}] ${message}\n`,
    {
      maxBytes: runtimeLogOptions.startupMaxBytes,
      history: runtimeLogOptions.startupHistory,
      onWarning: (error) => console.warn(`Startup log write failed: ${error.message || String(error)}`),
    },
  )
}

function broadcastApplicationLanguage(locale) {
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send('app-language-changed', locale)
    }
  })
}

async function setApplicationLanguage(locale) {
  const savedLocale = await languagePreferences.set(locale)
  broadcastApplicationLanguage(savedLocale)
  return savedLocale
}

function broadcastApplicationSettings(settings) {
  const publicSettings = toPublicApplicationSettings(settings)
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send('app-settings-changed', window === mainWindow ? settings : publicSettings)
    }
  })
}

async function updateApplicationSettings(patch) {
  const settings = await applicationResources.update(patch)
  currentEntryMethod = settings.entryMethod
  broadcastApplicationSettings(settings)
  applyApplicationBrand(await applicationResources.effective())
  await broadcastSecondaryDisplayStatus()
  return toPublicApplicationSettings(settings)
}

async function previewApplicationResources(patch) {
  const settings = await applicationResources.select(patch)
  broadcastApplicationSettings(settings)
  applyApplicationBrand(await applicationResources.effective())
  return settings
}

function isManagedBrandingPath(field, filePath) {
  return createApplicationResourcePaths(app.getPath('userData')).isManaged(field, filePath)
}

async function readSecondaryDisplayBackground() {
  const settings = await applicationResources.effective()
  const configuredPath = settings.secondaryDisplayBackgroundPath
  if (!isManagedBrandingPath('secondaryDisplayBackgroundPath', configuredPath)) {
    return { dataUrl: null }
  }
  try {
    const stat = await fs.stat(configuredPath)
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_BACKGROUND_BYTES) return { dataUrl: null }
    const image = nativeImage.createFromPath(configuredPath)
    return { dataUrl: image.isEmpty() ? null : image.toDataURL() }
  } catch (_error) {
    return { dataUrl: null }
  }
}

function isManagedSecondaryIdleMediaPath(filePath) {
  return isManagedBrandingPath('secondaryIdleMediaPath', filePath)
}

async function getSecondaryIdleMediaPreview() {
  const settings = await applicationResources.effective()
  const configuredPath = settings.secondaryIdleMediaPath
  if (!isManagedSecondaryIdleMediaPath(configuredPath)) return { url: null, mediaType: null }
  try {
    const stat = await fs.stat(configuredPath)
    if (!stat.isFile() || stat.size <= 0) return { url: null, mediaType: null }
    const extension = path.extname(configuredPath).toLowerCase()
    const mediaType = imageExtensions.has(extension)
      ? 'image'
      : videoExtensions.has(extension) ? 'video' : null
    if (!mediaType) return { url: null, mediaType: null }
    return { url: `${idleMediaProtocol}://current?resource=${encodeURIComponent(path.relative(app.getPath('userData'), configuredPath))}`, mediaType }
  } catch (_error) {
    return { url: null, mediaType: null }
  }
}

function currentDisplayDescriptors() {
  return describeDisplays(screen.getAllDisplays(), screen.getPrimaryDisplay())
}

async function getSecondaryDisplayState() {
  const settings = await applicationSettings.get()
  const displays = currentDisplayDescriptors()
  const selected = automaticSecondaryDisplay(displays, settings.secondaryDisplay)
  return {
    displays,
    selectedId: selected?.id ?? null,
    selectedAvailable: Boolean(selected),
    windowOpen: Boolean(secondaryWindow && !secondaryWindow.isDestroyed()),
    activeDisplayId: secondaryWindowDisplayId,
  }
}

async function broadcastSecondaryDisplayStatus(error = null) {
  const state = {
    ...(await getSecondaryDisplayState()),
    error,
  }
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send('secondary-display-changed', state)
    }
  })
  return state
}

function defaultRuntimeStateStreamUrl(baseUrl) {
  try {
    const url = new URL('/ws/runtime', baseUrl)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    return url.toString()
  } catch (_error) {
    return 'ws://127.0.0.1:8080/ws/runtime'
  }
}

function setBackendBaseUrl(baseUrl) {
  backendBaseUrl = baseUrl
  if (!launchOptions.runtimeStateUrl) {
    runtimeStateStreamUrl = defaultRuntimeStateStreamUrl(baseUrl)
  }
}

function resolveWindowBounds({ targetWidth, targetHeight, minWidth, minHeight }) {
  // workArea is in DIPs, which equals the CSS pixels the renderer sees, so the
  // renderer's clientWidth/clientHeight measurements line up with these numbers.
  const work = screen.getPrimaryDisplay().workArea
  const availWidth = Math.max(0, work.width)
  const availHeight = Math.max(0, work.height)

  const width = availWidth > 0 ? Math.min(targetWidth, availWidth) : targetWidth
  const height = availHeight > 0 ? Math.min(targetHeight, availHeight) : targetHeight
  const x = work.x + Math.max(0, Math.floor((availWidth - width) / 2))
  const y = work.y + Math.max(0, Math.floor((availHeight - height) / 2))

  return {
    width,
    height,
    x,
    y,
    minWidth: Math.min(minWidth, width),
    minHeight: Math.min(minHeight, height),
  }
}

function resolveDebugGameSplitBounds() {
  const display = mainWindow && !mainWindow.isDestroyed()
    ? screen.getDisplayMatching(mainWindow.getBounds())
    : screen.getPrimaryDisplay()
  return debugGameSplitBounds(display.workArea)
}

function applyWindowBounds(targetWindow, bounds, { split = false } = {}) {
  if (!targetWindow || targetWindow.isDestroyed() || !bounds) {
    return
  }
  targetWindow.setFullScreen(false)
  targetWindow.setResizable(!split)
  targetWindow.setBounds(bounds)
}

function logWindowGeometry(window, label) {
  if (!window || window.isDestroyed()) {
    return
  }
  const bounds = window.getBounds()
  const contentBounds = window.getContentBounds()
  const display = screen.getDisplayMatching(bounds)
  const displays = screen
    .getAllDisplays()
    .map(
      (item) =>
        `${item.id}:bounds=${item.bounds.x},${item.bounds.y},${item.bounds.width}x${item.bounds.height},` +
        `workArea=${item.workArea.x},${item.workArea.y},${item.workArea.width}x${item.workArea.height},` +
        `scale=${item.scaleFactor}`,
    )
    .join('|')
  appendStartupLog(
    `${label}: diagnostic=layout-v2; appVersion=${app.getVersion()}; execPath=${process.execPath}; ` +
      `bounds=${bounds.x},${bounds.y},${bounds.width}x${bounds.height}; ` +
      `contentBounds=${contentBounds.x},${contentBounds.y},${contentBounds.width}x${contentBounds.height}; ` +
      `workArea=${display.workArea.x},${display.workArea.y},${display.workArea.width}x${display.workArea.height}; ` +
      `scaleFactor=${display.scaleFactor}; zoomFactor=${window.webContents.getZoomFactor()}; displays=[${displays}]`,
  )
}

function createWindow() {
  const bounds = resolveWindowBounds({
    targetWidth: 1480,
    targetHeight: 900,
    minWidth: 1100,
    minHeight: 720,
  })

  const windowOptions = {
    width: bounds.width,
    height: bounds.height,
    minWidth: bounds.minWidth,
    minHeight: bounds.minHeight,
    x: bounds.x,
    y: bounds.y,
    // Start hidden, maximize, then show on ready-to-show so the app opens maximized
    // without a small-then-maximized flicker. The bounds above become the restore size.
    // NOTE: do NOT combine maximize() with useContentSize — on Windows that inflates the
    // reported content area (100vh/clientHeight) beyond the visible work area, which makes
    // the simple editor's fit-scaling overflow bottom-right and clip the right edge.
    show: false,
    autoHideMenuBar: false,
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Keep the renderer at 1:1 CSS px so it matches workArea DIPs; prevents
      // OS display scaling from being read as zoom and re-introducing clipping.
      zoomFactor: 1.0,
    },
  }
  if (customMainTitleBarEnabled) {
    windowOptions.frame = false
  }
  mainWindow = new BrowserWindow(windowOptions)
  mainCloseListening = false
  mainReadyToShow = false
  mainWindow.webContents.on('did-start-loading', () => {
    mainCloseListening = false
    mainCloseApproval.cancel()
    if (gameLaunchInProgress) {
      gameLaunchInProgress = false
      revealMainWindowAfterGameLaunch()
    }
  })
  preventRendererTitleOverride(mainWindow)
  mainWindow.setMenuBarVisibility(false)
  logWindowGeometry(mainWindow, 'main-window-created')
  mainWindow.once('maximize', () => logWindowGeometry(mainWindow, 'main-window-maximized'))
  // Maximizing can show a hidden window. Keep it hidden until play ends or
  // the management window is explicitly needed for activation or an error.
  if (launchDirectlyInGame) mainWindow.once('show', () => mainWindow.maximize())
  else mainWindow.maximize()
  mainWindow.once('ready-to-show', () => {
    logWindowGeometry(mainWindow, 'main-window-ready')
    mainReadyToShow = true
    if (initialGamePresentationPending) return
    mainWindow.show()
    splashLifecycle.close('main-ready')
    splashWindow = null
  })
  mainWindow.on('close', (event) => {
    if (quitCleanupFinished) return
    event.preventDefault()
    if (quitCleanupStarted) return
    void requestApplicationQuit()
  })
  mainWindow.on('closed', () => {
    mainCloseApproval.cancel()
    mainCloseListening = false
    mainReadyToShow = false
    void releaseElc408LogCapture()
    mainWindow = null
  })

  if (isDev) {
    mainWindow.loadURL(launchOptions.devServerUrl)
    if (process.env.LED_DISABLE_DEVTOOLS !== '1') {
      mainWindow.webContents.openDevTools({ mode: 'detach' })
    }
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

function createDebugWindow(layoutBounds = null) {
  if (debugWindow && !debugWindow.isDestroyed()) {
    if (layoutBounds) {
      applyWindowBounds(debugWindow, layoutBounds, { split: true })
    }
    debugWindow.focus()
    return
  }

  const bounds = layoutBounds || resolveWindowBounds({
    targetWidth: 1380,
    targetHeight: 920,
    minWidth: 720,
    minHeight: 640,
  })

  debugWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    minWidth: layoutBounds ? Math.min(720, bounds.width) : bounds.minWidth,
    minHeight: layoutBounds ? Math.min(640, bounds.height) : bounds.minHeight,
    x: bounds.x,
    y: bounds.y,
    useContentSize: true,
    center: !layoutBounds,
    resizable: !layoutBounds,
    title: 'LED Game',
    backgroundColor: '#0f1115',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      zoomFactor: 1.0,
    },
  })
  preventRendererTitleOverride(debugWindow)
  debugWindow.setMenuBarVisibility(false)

  debugWindow.on('closed', () => {
    void releaseElc408LogCapture()
    debugWindow = null
  })

  if (isDev) {
    debugWindow.loadURL(`${launchOptions.devServerUrl}?window=debug`)
  } else {
    debugWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { window: 'debug' },
    })
  }

  debugWindow.webContents.once('did-finish-load', () => {
    if (latestFrame) {
      debugWindow.webContents.send('led-frame', latestFrame)
    }
    if (latestEngineState) {
      debugWindow.webContents.send('engine-state', latestEngineState)
    }
  })
}

function createSplashWindow() {
  splashWindow = splashLifecycle.open()
}

function applyApplicationBrand(settings) {
  return applyBrandToWindows({ app, BrowserWindow, fsSync: nodeFs, settings, splashWindow })
}

function preventRendererTitleOverride(window) {
  window.on('page-title-updated', (event) => event.preventDefault())
}

function normalizeTouchPresentationMode(value) {
  return value === 'game' ? 'game' : 'debug'
}

function applyTouchPresentationMode(targetWindow, mode) {
  if (!targetWindow || targetWindow.isDestroyed() || targetWindow !== touchWindow) {
    return
  }
  touchPresentationMode = normalizeTouchPresentationMode(mode)
  targetWindow.setFullScreen(touchPresentationMode === 'game')
  targetWindow.webContents.send('touch-presentation-mode', touchPresentationMode)
}

function activateTouchWindow(targetWindow = touchWindow, mode = touchPresentationMode) {
  if (!targetWindow || targetWindow.isDestroyed() || targetWindow !== touchWindow) {
    return
  }
  applyTouchPresentationMode(targetWindow, mode)
  targetWindow.setFocusable(true)
  if (targetWindow.isMinimized()) {
    targetWindow.restore()
  }
  if (!targetWindow.isVisible()) {
    targetWindow.show()
  }
  targetWindow.moveTop()
  targetWindow.focus()
  targetWindow.webContents.focus()
}

function createTouchWindow(mode = 'debug', layoutBounds = null) {
  const presentationMode = normalizeTouchPresentationMode(mode)
  if (touchWindow && !touchWindow.isDestroyed()) {
    if (layoutBounds) {
      applyWindowBounds(touchWindow, layoutBounds, { split: true })
    }
    activateTouchWindow(touchWindow, presentationMode)
    return touchWindow
  }
  touchPresentationMode = presentationMode
  const firstDirectPresentation = initialGamePresentationPending && presentationMode === 'game'
  const requestWindow = BrowserWindow.getFocusedWindow()

  const bounds = layoutBounds || resolveWindowBounds({
    targetWidth: 960,
    targetHeight: 720,
    minWidth: 640,
    minHeight: 480,
  })

  touchWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    minWidth: layoutBounds ? Math.min(640, bounds.width) : bounds.minWidth,
    minHeight: layoutBounds ? Math.min(480, bounds.height) : bounds.minHeight,
    x: bounds.x,
    y: bounds.y,
    useContentSize: true,
    center: !layoutBounds,
    resizable: !layoutBounds,
    title: 'LED Game',
    backgroundColor: '#071018',
    autoHideMenuBar: false,
    fullscreen: firstDirectPresentation,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      zoomFactor: 1.0,
    },
  })
  preventRendererTitleOverride(touchWindow)
  touchWindow.setMenuBarVisibility(false)
  const createdTouchWindow = touchWindow
  const presentTouchWindow = createDeferredWindowPresentation({
    targetWindow: createdTouchWindow,
    requestWindow,
    getFocusedWindow: () => BrowserWindow.getFocusedWindow(),
    isCurrentTarget: () => createdTouchWindow === touchWindow,
    activate: () => activateTouchWindow(createdTouchWindow, presentationMode),
  })
  touchKeyboardEditableFocused = false
  const wristbandReader = createKeyboardWristbandReader()

  createdTouchWindow.webContents.on('before-input-event', (event, input) => {
    if (touchKeyboardEditableFocused) {
      wristbandReader.reset()
      return
    }
    const acceptedPlayers = Array.isArray(latestEngineState?.playerAccesses)
      ? latestEngineState.playerAccesses.length
      : latestEngineState?.playerAccess ? 1 : 0
    const configuredPlayers = Math.max(1, Number(latestEngineState?.preparation?.options?.userCount) || 1)
    if (
      currentEntryMethod !== 'wristband' ||
      !['PREPARING', 'STARTING', 'RUNNING'].includes(String(latestEngineState?.engineState || '').toUpperCase()) ||
      (String(latestEngineState?.engineState || '').toUpperCase() === 'PREPARING' &&
        (!latestEngineState?.preparation?.sessionId || acceptedPlayers >= configuredPlayers))
    ) {
      wristbandReader.reset()
      return
    }
    const result = wristbandReader.push(input)
    if (result.consumed) {
      event.preventDefault()
    }
    if (result.wristbandId && !createdTouchWindow.isDestroyed()) {
      createdTouchWindow.webContents.send('wristband-scanned', {
        wristbandId: result.wristbandId,
      })
    }
  })

  touchWindow.once('ready-to-show', () => {
    presentTouchWindow()
  })
  if (firstDirectPresentation) {
    createdTouchWindow.once('show', () => {
      if (!initialGamePresentationPending) return
      initialGamePresentationPending = false
      splashLifecycle.close('game-ready')
      splashWindow = null
    })
    createdTouchWindow.webContents.on('did-fail-load', (_event, _code, _description, _url, isMainFrame) => {
      if (isMainFrame && initialGamePresentationPending) {
        revealMainWindowAfterGameLaunch()
        createdTouchWindow.close()
      }
    })
  }
  touchWindow.on('focus', () => {
    if (!createdTouchWindow.isDestroyed()) {
      createdTouchWindow.webContents.focus()
    }
  })

  touchWindow.on('closed', () => {
    if (touchWindow === createdTouchWindow) {
      touchWindow = null
      touchKeyboardEditableFocused = false
      if (firstDirectPresentation) revealMainWindowAfterGameLaunch()
    }
  })

  if (isDev) {
    touchWindow.loadURL(
      `${launchOptions.devServerUrl}?window=touch&presentation=${encodeURIComponent(presentationMode)}`,
    )
  } else {
    touchWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { window: 'touch', presentation: presentationMode },
    })
  }

  createdTouchWindow.webContents.once('did-finish-load', () => {
    if (latestEngineState && !createdTouchWindow.isDestroyed()) {
      createdTouchWindow.webContents.send('engine-state', latestEngineState)
    }
    setImmediate(presentTouchWindow)
  })
  return createdTouchWindow
}

async function exitTouchFullScreen(event, code) {
  const settings = await applicationSettings.get()
  if (
    !touchWindow ||
    touchWindow.isDestroyed() ||
    event.sender !== touchWindow.webContents ||
    !isTouchExitCode(code, settings.touchExitPassword)
  ) {
    return { success: false }
  }
  const targetWindow = touchWindow
  const current = await requestCurrentGameState()
  await finishTouchSession({
    state: current?.data,
    cancelPreparation: (sessionId) => executePreparationRequest('cancel', sessionId),
    stopGame: () => engineStateRequest('/engine/game/stop', { method: 'POST' }),
  })
  if (!targetWindow.isDestroyed()) targetWindow.close()
  activateMainWindow()
  return { success: true }
}

function activateSecondaryWindow(targetWindow = secondaryWindow) {
  if (!targetWindow || targetWindow.isDestroyed() || targetWindow !== secondaryWindow) {
    return
  }
  if (targetWindow.isMinimized()) {
    targetWindow.restore()
  }
  if (!targetWindow.isFocusable()) {
    if (!targetWindow.isVisible()) targetWindow.showInactive()
    return
  }
  // Explicit fullscreen preview on the primary screen must remain dismissible.
  targetWindow.show()
}

function closeSecondaryWindow() {
  if (secondaryWindow && !secondaryWindow.isDestroyed()) {
    secondaryWindow.close()
  }
  secondaryWindow = null
  secondaryWindowDisplayId = null
}

function createSecondaryWindow(display) {
  const placement = secondaryWindowPlacement(display)
  if (!placement || (!display.primary && !display.selectable)) {
    throw new Error('SECONDARY_DISPLAY_UNAVAILABLE')
  }
  if (
    secondaryWindow &&
    !secondaryWindow.isDestroyed() &&
    secondaryWindowDisplayId === String(display.id)
  ) {
    activateSecondaryWindow(secondaryWindow)
    return secondaryWindow
  }
  closeSecondaryWindow()

  const { bounds, fullScreen } = placement
  secondaryWindowDisplayId = String(display.id)
  secondaryWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    useContentSize: !display.primary,
    focusable: display.primary,
    show: false,
    title: 'LED Game',
    backgroundColor: '#061019',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      zoomFactor: 1.0,
    },
  })
  preventRendererTitleOverride(secondaryWindow)
  secondaryWindow.setMenuBarVisibility(false)
  const createdWindow = secondaryWindow

  createdWindow.once('ready-to-show', () => {
    if (createdWindow.isDestroyed() || createdWindow !== secondaryWindow) {
      return
    }
    createdWindow.setBounds(bounds)
    createdWindow.setFullScreen(fullScreen)
    activateSecondaryWindow(createdWindow)
  })
  createdWindow.on('closed', () => {
    if (secondaryWindow === createdWindow) {
      secondaryWindow = null
      secondaryWindowDisplayId = null
      void broadcastSecondaryDisplayStatus()
    }
  })

  if (isDev) {
    createdWindow.loadURL(`${launchOptions.devServerUrl}?window=secondary`)
  } else {
    createdWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { window: 'secondary' },
    })
  }
  createdWindow.webContents.once('did-finish-load', () => {
    if (latestEngineState && !createdWindow.isDestroyed()) {
      createdWindow.webContents.send('engine-state', latestEngineState)
    }
  })
  return createdWindow
}

async function selectSecondaryDisplay(displayId) {
  const display = currentDisplayDescriptors().find(
    (item) => item.selectable && String(item.id) === String(displayId),
  )
  if (!display) {
    throw new Error('SECONDARY_DISPLAY_UNAVAILABLE')
  }
  await updateApplicationSettings({ secondaryDisplay: toDisplaySelection(display) })
  return getSecondaryDisplayState()
}

async function openSecondaryDisplay(reason = 'manual') {
  const settings = await applicationSettings.get()
  if (reason === 'startup' && (!settings.openSecondaryOnStartup || quitCleanupStarted || !activationConfirmed)) return
  const displays = currentDisplayDescriptors()
  const display = automaticSecondaryDisplay(displays, settings.secondaryDisplay)
  if (!display) {
    throw new Error('SECONDARY_DISPLAY_UNAVAILABLE')
  }
  // A single-screen fullscreen preview is only safe when explicitly requested.
  if (!display.primary || reason === 'manual') createSecondaryWindow(display)
  return getSecondaryDisplayState()
}

function startFrameServer() {
  return debugFrameServer.listen(framePort, shouldUseEmbeddedBackend).then(port => {
    framePort = port
    appendStartupLog(`LED debug TCP server listening on 127.0.0.1:${framePort}`)
    return port
  })
}

function stopFrameServer(keepListener = false) {
  debugFrameServer.disconnect()
  latestFrame = null
  if (!keepListener) void debugFrameServer.close().catch(error => {
    console.warn(`Close LED debug TCP server failed: ${error.message || String(error)}`)
  })
}

function publishFrame(payload) {
  const rgb = Array.from(payload)
  const frameSize = inferFrameSize(rgb.length, latestEngineState, latestFrame)
  latestFrame = {
    width: frameSize.width,
    height: frameSize.height,
    rgb,
    receivedAt: Date.now(),
  }

  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('led-frame', latestFrame)
  if (debugWindow && !debugWindow.isDestroyed()) {
    debugWindow.webContents.send('led-frame', latestFrame)
  }
}

function publishEngineState(state) {
  if (!state) {
    return
  }

  if (isStalePreparationState(latestEngineState, state)) {
    return
  }

  latestEngineState = state
  refreshLatestFrameSize(state)

  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send('engine-state', state)
    }
  })
}

function scheduleEngineStatePublish(state) {
  if (!state) {
    return
  }
  const throttleMs = Number.isFinite(runtimeStateThrottleMs)
    ? Math.max(0, runtimeStateThrottleMs)
    : 100
  // Deliver the first post-countdown snapshot before the opening GIF frames.
  const countdownEnded = state.debugSwitchCountdownComplete === true
    && !latestEngineState?.debugSwitchCountdownComplete
  if (countdownEnded) {
    clearTimeout(runtimeStatePublishTimer)
    runtimeStatePublishTimer = null
    pendingRuntimeState = null
  }
  if (throttleMs === 0 || countdownEnded) {
    publishEngineState(state)
    return
  }
  pendingRuntimeState = state
  if (runtimeStatePublishTimer) {
    return
  }
  runtimeStatePublishTimer = setTimeout(() => {
    const latestState = pendingRuntimeState
    pendingRuntimeState = null
    runtimeStatePublishTimer = null
    publishEngineState(latestState)
  }, throttleMs)
}

function startRuntimeStateStream() {
  if (!runtimeStateStreamUrl || runtimeStateSocket || runtimeStateReconnectTimer) {
    return
  }
  runtimeStateStreamStopped = false
  connectRuntimeStateStream()
}

function connectRuntimeStateStream() {
  if (runtimeStateStreamStopped || !runtimeStateStreamUrl || runtimeStateSocket) {
    return
  }
  const WebSocketClient = typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : getNodeWebSocket()
  if (typeof WebSocketClient !== 'function') {
    console.warn('Runtime state stream unavailable: WebSocket is not supported in Electron main')
    return
  }

  try {
    runtimeStateSocket = new WebSocketClient(runtimeStateStreamUrl)
  } catch (error) {
    runtimeStateSocket = null
    console.warn(`Runtime state stream connection failed: ${error.message || String(error)}`)
    scheduleRuntimeStateReconnect()
    return
  }

  addRuntimeSocketListener(runtimeStateSocket, 'message', (eventOrData) => {
    handleRuntimeStateMessage(extractSocketMessageData(eventOrData))
  })
  addRuntimeSocketListener(runtimeStateSocket, 'close', () => {
    runtimeStateSocket = null
    scheduleRuntimeStateReconnect()
  })
  addRuntimeSocketListener(runtimeStateSocket, 'error', () => {
    if (runtimeStateSocket) {
      runtimeStateSocket.close()
    }
  })
}

function getNodeWebSocket() {
  if (NodeWebSocket) {
    return NodeWebSocket
  }
  try {
    NodeWebSocket = require('ws')
    return NodeWebSocket
  } catch (error) {
    appendStartupLog(`Runtime state stream unavailable: ${error.message || String(error)}`)
    return null
  }
}

function addRuntimeSocketListener(socket, eventName, listener) {
  if (typeof socket.addEventListener === 'function') {
    socket.addEventListener(eventName, listener)
    return
  }
  socket.on(eventName, listener)
}

function extractSocketMessageData(eventOrData) {
  if (eventOrData && typeof eventOrData === 'object' && 'data' in eventOrData) {
    return eventOrData.data
  }
  return eventOrData
}

function scheduleRuntimeStateReconnect() {
  if (runtimeStateStreamStopped || !runtimeStateStreamUrl || runtimeStateReconnectTimer) {
    return
  }
  runtimeStateReconnectTimer = setTimeout(() => {
    runtimeStateReconnectTimer = null
    connectRuntimeStateStream()
  }, 2000)
}

function stopRuntimeStateStream() {
  runtimeStateStreamStopped = true
  if (runtimeStateReconnectTimer) {
    clearTimeout(runtimeStateReconnectTimer)
    runtimeStateReconnectTimer = null
  }
  if (runtimeStatePublishTimer) {
    clearTimeout(runtimeStatePublishTimer)
    runtimeStatePublishTimer = null
    pendingRuntimeState = null
  }
  if (runtimeStateSocket) {
    const socket = runtimeStateSocket
    runtimeStateSocket = null
    socket.close()
  }
}

function handleRuntimeStateMessage(message) {
  try {
    const response = parseRuntimeStateMessage(message)
    if (!response || response.action !== 12 || !response.data) {
      return
    }
    scheduleEngineStatePublish(response.data)
  } catch (error) {
    console.warn(`Invalid runtime state message ignored: ${error.message || String(error)}`)
  }
}

function parseRuntimeStateMessage(message) {
  if (Buffer.isBuffer(message)) {
    return JSON.parse(message.toString('utf8'))
  }
  if (message instanceof ArrayBuffer) {
    return JSON.parse(Buffer.from(message).toString('utf8'))
  }
  if (ArrayBuffer.isView(message)) {
    return JSON.parse(Buffer.from(message.buffer, message.byteOffset, message.byteLength).toString('utf8'))
  }
  if (typeof message === 'string') {
    return JSON.parse(message)
  }
  return null
}

async function backendRequest(pathname, options = {}) {
  await backendReadiness.wait()
  const response = await fetch(`${backendBaseUrl}${pathname}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  })

  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    const backendMessage = data?.message || `Backend request failed: ${response.status}`
    throw new Error(data?.code ? `${data.code}: ${backendMessage}` : backendMessage)
  }
  return data
}

async function applyActivationState(state) {
  activationConfirmed = state?.activated === true
  if (!activationConfirmed) {
    revealMainWindowAfterGameLaunch()
    activationFeaturesStarted = false
    stopRuntimeStateStream()
    stopFrameServer(shouldUseEmbeddedBackend && !quitCleanupStarted)
    return
  }
  if (!activationFeaturesStarted && !quitCleanupStarted) {
    await startFrameServer()
    if (!activationConfirmed || quitCleanupStarted) return
    activationFeaturesStarted = true
    startRuntimeStateStream()
    if (!startupDisplayChecked) {
      startupDisplayChecked = true
      void openSecondaryDisplay('startup').catch(error => appendStartupLog(`Secondary display unavailable: ${error.message}`))
    }
  }
}

async function requireGameActivation() {
  if (!activationConfirmed) await applyActivationState((await backendRequest('/activation'))?.data)
  if (!activationConfirmed) throw new Error('游戏端尚未激活，请先在本机完成激活')
}

function getResourcesPath() {
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..', 'build-resources')
}

function getEmbeddedBackendJarPath() {
  return path.join(getResourcesPath(), 'backend', 'ledGame-backend.jar')
}

function getEmbeddedJavaPath() {
  return path.join(getResourcesPath(), 'jre', 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
}

function getSeedDatabaseRuntimeDir() {
  return path.join(getResourcesPath(), 'seed-database', 'runtime')
}

function getUserDatabaseRuntimeDir() {
  return path.join(app.getPath('userData'), 'database', 'runtime')
}

function getUserDatabaseBasePath() {
  return path.join(getUserDatabaseRuntimeDir(), 'ledgame')
}

function getUserDatabaseFilePath() {
  return `${getUserDatabaseBasePath()}.mv.db`
}

function isStalePreparationState(previous, next) {
  if (
    !previous || !next ||
    String(previous.engineState || '').toUpperCase() !== 'PREPARING' ||
    String(next.engineState || '').toUpperCase() !== 'PREPARING'
  ) {
    return false
  }
  const previousPreparation = previous.preparation
  const nextPreparation = next.preparation
  if (
    !previousPreparation || !nextPreparation ||
    String(previousPreparation.sessionId || '') !== String(nextPreparation.sessionId || '')
  ) {
    return false
  }
  const previousRevision = Number(previousPreparation.revision || 0)
  const nextRevision = Number(nextPreparation.revision || 0)
  if (nextRevision < previousRevision) {
    return true
  }
  return Boolean(previous.playerAccess && !next.playerAccess && nextRevision <= previousRevision)
}

function getDatabaseBackupRoot() {
  return path.join(app.getPath('userData'), 'database', 'backups')
}

function getEmbeddedBackendWorkingDirectory() {
  return app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath()
}

function getElc408ConfigDirectory() {
  return path.join(getEmbeddedBackendWorkingDirectory(), 'elc408')
}

function getPackagedMediaRoot() {
  return path.join(getResourcesPath(), mediaRootName)
}

async function prepareUserDatabase() {
  const userDatabaseFile = getUserDatabaseFilePath()
  await fs.mkdir(getUserDatabaseRuntimeDir(), { recursive: true })
  if (nodeFs.existsSync(userDatabaseFile)) {
    return
  }

  const seedRuntimeDir = getSeedDatabaseRuntimeDir()
  if (!nodeFs.existsSync(seedRuntimeDir)) {
    console.warn(`Seed database directory not found: ${seedRuntimeDir}`)
    return
  }

  const entries = await fs.readdir(seedRuntimeDir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.mv.db')) {
      continue
    }
    await fs.copyFile(
      path.join(seedRuntimeDir, entry.name),
      path.join(getUserDatabaseRuntimeDir(), entry.name),
    )
  }
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = nodeNet.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    server.listen(port, '127.0.0.1')
  })
}

async function findAvailablePort(startPort, attempts = 40) {
  const normalizedStartPort = Number.isFinite(startPort) && startPort > 0 ? startPort : 37680
  for (let offset = 0; offset < attempts; offset += 1) {
    const port = normalizedStartPort + offset
    if (await isPortAvailable(port)) {
      return port
    }
  }
  throw new Error(`No available backend port found from ${normalizedStartPort} to ${normalizedStartPort + attempts - 1}`)
}

async function waitForBackend(baseUrl, timeoutMs = 30000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    startupAbortController.signal.throwIfAborted()
    try {
      const signal = AbortSignal.any([
        startupAbortController.signal,
        AbortSignal.timeout(Math.min(1500, Math.max(1, timeoutMs - (Date.now() - startedAt)))),
      ])
      const response = await fetch(new URL('/dev/ping', baseUrl), { signal })
      if (response.ok && (await response.json())?.data === 'pong') return
    } catch (_error) {
      startupAbortController.signal.throwIfAborted()
    }
    await new Promise((resolve) => setTimeout(resolve, 350))
  }
  throw new Error('游戏服务启动超时，请重新打开应用。')
}

async function startEmbeddedBackend() {
  if (!shouldUseEmbeddedBackend || embeddedBackendProcess) {
    appendStartupLog('Embedded backend skipped')
    return
  }

  const backendJarPath = getEmbeddedBackendJarPath()
  const javaPath = getEmbeddedJavaPath()
  appendStartupLog(`Starting embedded backend with jar=${backendJarPath} java=${javaPath}`)
  if (app.isPackaged) {
    try {
      await verifyBackendIntegrity(backendJarPath, () => require('./backend-integrity.generated.cjs'))
    } catch (error) {
      appendStartupLog(`Backend integrity verification failed: ${error.cause?.message || error.message}`)
      throw error
    }
  }
  if (!nodeFs.existsSync(backendJarPath)) {
    throw new Error(`Embedded backend jar not found: ${backendJarPath}`)
  }
  if (!nodeFs.existsSync(javaPath)) {
    throw new Error(`Embedded Java runtime not found: ${javaPath}`)
  }

  await prepareUserDatabase()

  // Reserve the actual RGB receiver before starting Java. When another local
  // app owns the default port, the embedded backend follows the chosen port.
  await startFrameServer()

  const backendPort = await findAvailablePort(preferredBackendPort)
  const selectedBackendBaseUrl = `http://127.0.0.1:${backendPort}`
  const savedApplicationSettings = await applicationSettings.get()
  const activationStorage = resolveActivationStorage({ app })
  const activationBuildEnvironment = app.isPackaged
    ? packagedActivationEnvironment(process.resourcesPath, () => require('./activation-build.generated.cjs'))
    : {}
  const mediaRoot = getPackagedMediaRoot()
  const elc408ConfigDirectory = getElc408ConfigDirectory()
  const hasElc408Config =
    nodeFs.existsSync(path.join(elc408ConfigDirectory, 'conf.json')) &&
    nodeFs.existsSync(path.join(elc408ConfigDirectory, 'wiring.json'))
  setBackendBaseUrl(selectedBackendBaseUrl)
  appendStartupLog(`Embedded backend selected port ${backendPort}`)
  appendStartupLog(`ELC-408 configuration ${hasElc408Config ? 'found' : 'not found'} at ${elc408ConfigDirectory}`)

  const logsDir = path.join(app.getPath('userData'), 'logs')
  await fs.mkdir(logsDir, { recursive: true })
  embeddedBackendLogSink = await createBoundedLogSink(path.join(logsDir, 'backend.log'), {
    maxBytes: runtimeLogOptions.backendMaxBytes,
    history: runtimeLogOptions.backendHistory,
    onWarning: (error) => console.warn(`Backend log write failed: ${error.message || String(error)}`),
  })

  startupAbortController.signal.throwIfAborted()
  embeddedBackendProcess = childProcess.spawn(javaPath, backendArguments(backendJarPath), {
    // Spring resolves ${user.dir}/elc408 against the portable app directory.
    cwd: getEmbeddedBackendWorkingDirectory(),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: createBackendEnvironment({ values: {
      SERVER_PORT: String(backendPort),
      LED_DEBUG_TCP_PORT: String(framePort),
      // Allow the packaged app to start before the first conf/wiring files are generated.
      ELC408_ENABLED: process.env.ELC408_ENABLED ?? String(hasElc408Config),
      // Windows termination cannot run Java's shutdown hook: acknowledge commits only after the H2 log is flushed.
      SPRING_DATASOURCE_URL: `jdbc:h2:file:${getUserDatabaseBasePath()};MODE=MySQL;DATABASE_TO_LOWER=TRUE;WRITE_DELAY=0`,
      LED_MEDIA_ROOT: mediaRoot,
      LED_ACTIVATION_DIRECTORY: activationStorage.directory,
      LED_ACTIVATION_LEGACY_DIRECTORIES: JSON.stringify(activationStorage.legacyDirectories),
      ...activationBuildEnvironment,
      LED_BRIDGE_ENABLED: process.env.LED_BRIDGE_ENABLED || 'false',
      MEMBER_PLATFORM_BASE_URL: `http://${memberPlatformRuntimeHost(savedApplicationSettings.memberPlatformHost)}:${savedApplicationSettings.memberPlatformPort}`,
      LED_ROOM_CONNECTION_ENABLED: process.env.LED_ROOM_CONNECTION_ENABLED ?? 'true',
    } }),
  })
  const spawnedBackend = embeddedBackendProcess
  spawnedBackend.once('error', (error) => {
    backendReadiness.fail(new Error('游戏服务启动失败，请检查运行环境后重新打开应用。'))
    appendStartupLog(`Embedded backend spawn failed: ${error.message || String(error)}`)
  })
  spawnedBackend.stdout.pipe(embeddedBackendLogSink, { end: false })
  spawnedBackend.stderr.pipe(embeddedBackendLogSink, { end: false })

  spawnedBackend.once('exit', (code, signal) => {
    const message = `Embedded backend exited: code=${code ?? 'null'} signal=${signal ?? 'null'}`
    console.warn(message)
    appendStartupLog(message)
    if (embeddedBackendProcess === spawnedBackend) {
      embeddedBackendProcess = null
    }
    closeEmbeddedBackendLogSink(spawnedBackend)
  })

  await waitForBackend(selectedBackendBaseUrl)
  appendStartupLog('Embedded backend is ready')
}

function stopEmbeddedBackend() {
  if (embeddedBackendProcess) {
    const processToStop = embeddedBackendProcess
    embeddedBackendProcess = null
    closeEmbeddedBackendLogSink(processToStop)
    processToStop.kill()
    return processToStop
  }
  closeEmbeddedBackendLogSink()
  return null
}

function waitForProcessExit(processToWait, timeoutMs = 10000) {
  if (!processToWait || processToWait.exitCode !== null) {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      reject(new Error('Embedded backend did not stop before the refresh timeout'))
    }, timeoutMs)
    const finish = () => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      resolve()
    }
    processToWait.once('exit', finish)
    if (processToWait.exitCode !== null) {
      finish()
    }
  })
}

function refreshLatestFrameSize(state) {
  if (!latestFrame?.rgb) {
    return
  }
  const frameSize = inferFrameSize(latestFrame.rgb.length, state, latestFrame)
  if (frameSize.width === latestFrame.width && frameSize.height === latestFrame.height) {
    return
  }
  latestFrame = {
    ...latestFrame,
    width: frameSize.width,
    height: frameSize.height,
  }
  if (debugWindow && !debugWindow.isDestroyed()) {
    debugWindow.webContents.send('led-frame', latestFrame)
  }
}

async function stopEmbeddedBackendAndWait() {
  const processToStop = stopEmbeddedBackend()
  await waitForProcessExit(processToStop)
}

function closeEmbeddedBackendLogSink(sourceProcess) {
  const sink = embeddedBackendLogSink
  embeddedBackendLogSink = null
  if (sink) {
    sourceProcess?.stdout?.unpipe(sink)
    sourceProcess?.stderr?.unpipe(sink)
    sink.close().catch((error) => {
      console.warn(`Backend log close failed: ${error.message || String(error)}`)
    })
  }
}

function handleStartupFailure(error) {
  const message = error?.message || String(error)
  console.error(`Application startup failed: ${message}`)
  appendStartupLog(`Application startup failed: ${message}`)
  splashLifecycle.close('startup-failure')
  splashWindow = null
  dialog.showErrorBox('LED Game 启动失败', message)
  // A fatal startup error must not wait for a renderer close confirmation.
  mainCloseApproved = true
  app.quit()
}

async function engineStateRequest(pathname, options = {}) {
  const result = await backendRequest(pathname, options)
  publishEngineState(result?.data)
  return result
}

function requestCurrentGameState() {
  return engineStateRequest('/engine/game/state')
}

const ACTIVE_DATABASE_REFRESH_STATES = new Set(['PREPARING', 'STARTING', 'RUNNING', 'SETTLING'])

function isRuntimeActiveForDatabaseRefresh() {
  const state = latestEngineState || {}
  const engineState = String(state.engineState || '').toUpperCase()
  return state.running === true || ACTIVE_DATABASE_REFRESH_STATES.has(engineState)
}

function refreshResult(status, message, details = {}) {
  return {
    ok: status === 'SUCCESS',
    status,
    message,
    ...details,
  }
}

function refreshErrorDetails(error) {
  return {
    status: error?.code || 'REFRESH_FAILED',
    message: error?.message || String(error),
    backupDirectory: error?.backupDirectory || null,
  }
}

function databaseRefreshAvailability() {
  if (!shouldUseEmbeddedBackend) {
    return {
      available: false,
      status: 'UNSUPPORTED_RUNTIME_MODE',
      message: 'Database refresh is only available when the packaged embedded backend is active.',
    }
  }
  if (isRuntimeActiveForDatabaseRefresh()) {
    return {
      available: false,
      status: 'RUNTIME_ACTIVE',
      message: 'Stop the game or demo before refreshing the database.',
    }
  }
  if (!embeddedBackendProcess) {
    return {
      available: false,
      status: 'BACKEND_NOT_READY',
      message: 'The embedded backend is not ready for database refresh.',
    }
  }
  return { available: true, status: 'AVAILABLE', message: '' }
}

async function restartEmbeddedBackend() {
  try {
    await startEmbeddedBackend()
    return null
  } catch (error) {
    try {
      await stopEmbeddedBackendAndWait()
    } catch (stopError) {
      error.restartCleanupError = stopError.message || String(stopError)
    }
    return error
  }
}

async function performDatabaseRefresh() {
  if (!shouldUseEmbeddedBackend) {
    return refreshResult(
      'UNSUPPORTED_RUNTIME_MODE',
      'Database refresh is only available when the packaged embedded backend is active.',
    )
  }
  if (isRuntimeActiveForDatabaseRefresh()) {
    return refreshResult(
      'RUNTIME_ACTIVE',
      'Stop the game or demo before refreshing the database.',
    )
  }
  if (!embeddedBackendProcess) {
    return refreshResult('BACKEND_NOT_READY', 'The embedded backend is not ready for database refresh.')
  }

  let refreshData = null
  try {
    await stopEmbeddedBackendAndWait()
  } catch (error) {
    return refreshResult('BACKEND_STOP_FAILED', error.message || String(error))
  }

  try {
    refreshData = await refreshDatabaseFiles({
      userDatabaseRuntimeDir: getUserDatabaseRuntimeDir(),
      seedDatabaseRuntimeDir: getSeedDatabaseRuntimeDir(),
      backupRoot: getDatabaseBackupRoot(),
    })
  } catch (error) {
    const restartError = await restartEmbeddedBackend()
    const details = refreshErrorDetails(error)
    if (restartError) {
      return refreshResult(
        'RESTART_FAILED',
        `Database refresh failed and the backend could not be restarted: ${restartError.message || String(restartError)}`,
        { ...details, restartError: restartError.message || String(restartError) },
      )
    }
    return refreshResult(details.status, details.message, details)
  }

  const startError = await restartEmbeddedBackend()
  if (!startError) {
    latestEngineState = null
    const result = refreshResult('SUCCESS', 'Database refreshed successfully.', {
      backupDirectory: refreshData.backupDirectory,
      replacedFiles: refreshData.replacedFiles,
    })
    BrowserWindow.getAllWindows().forEach((window) => {
      if (!window.isDestroyed()) {
        window.webContents.send('database-refreshed', result)
      }
    })
    return result
  }

  let restoreError = null
  try {
    await restoreDatabaseFiles({
      userDatabaseRuntimeDir: getUserDatabaseRuntimeDir(),
      backupDirectory: refreshData.backupDirectory,
    })
  } catch (error) {
    restoreError = error
  }

  if (!restoreError) {
    const recoveryStartError = await restartEmbeddedBackend()
    if (!recoveryStartError) {
      return refreshResult(
        'RESTART_FAILED_RECOVERED',
        `Database was refreshed, but the new backend failed to start. The previous database was restored.`,
        {
          backupDirectory: refreshData.backupDirectory,
          restartError: startError.message || String(startError),
        },
      )
    }
    restoreError = recoveryStartError
  }

  return refreshResult(
    'RESTORE_FAILED',
    `Database refresh failed and recovery was incomplete: ${restoreError.message || String(restoreError)}`,
    {
      backupDirectory: refreshData.backupDirectory,
      restartError: startError.message || String(startError),
      restoreError: restoreError.message || String(restoreError),
    },
  )
}

function refreshDatabase() {
  if (databaseRefreshPromise) {
    return Promise.resolve(
      refreshResult('REFRESH_IN_PROGRESS', 'A database refresh is already in progress.'),
    )
  }
  databaseRefreshPromise = performDatabaseRefresh()
  return databaseRefreshPromise.finally(() => {
    databaseRefreshPromise = null
  })
}

async function enterGameFlow() {
  const settings = await applicationSettings.get()
  currentEntryMethod = settings.entryMethod
  const windowPlan = gameFlowWindowPlan('game')
  const splitBounds = windowPlan.openDebugPanel ? resolveDebugGameSplitBounds() : null
  if (windowPlan.openDebugPanel) {
    createDebugWindow(splitBounds.debug)
  }
  createTouchWindow(windowPlan.presentationMode, splitBounds?.touch)
  const current = await requestCurrentGameState()
  if (shouldInitializeSystemIdle(current?.data)) {
    return engineStateRequest('/engine/game/idle', { method: 'POST' })
  }
  return current
}

function executePreparationRequest(kind, sessionId, payload) {
  const request = preparationRequest(kind, sessionId, payload)
  return engineStateRequest(request.pathname, request.options)
}

function normalizeGameStartRequest(request) {
  const source = request && typeof request === 'object' ? request : { id: request }
  const id = Number(source.id ?? source.gameId)
  const startLevelIndex = Number(source.startLevelIndex ?? 0)
  if (!Number.isFinite(id)) {
    throw new Error('Game id is required')
  }
  return {
    id,
    icList: Array.isArray(source.icList) ? source.icList : [],
    userCount: source.userCount ?? null,
    ...(source.stageFailurePolicy ? { stageFailurePolicy: source.stageFailurePolicy } : {}),
    skipGameStartAudio: source.skipGameStartAudio === true,
    startLevelIndex: Number.isFinite(startLevelIndex) ? startLevelIndex : 0,
    tokenList: Array.isArray(source.tokenList) ? source.tokenList : [],
    isAdmin: source.isAdmin ?? false,
    launchMethod: source.launchMethod || 'debug',
    runtimeMode: String(source.runtimeMode || 'PRODUCTION').toUpperCase() === 'SIMULATION'
      ? 'SIMULATION'
      : 'PRODUCTION',
  }
}

function getMediaRoot() {
  return path.resolve(process.env.LED_MEDIA_DIR || getDefaultMediaRoot())
}

function getDefaultMediaRoot() {
  if (app.isPackaged) {
    return getPackagedMediaRoot()
  }
  const frontendRoot = app.getAppPath()
  const backendMediaRoot = path.resolve(frontendRoot, '../ledGame-backend', mediaRootName)
  if (nodeFs.existsSync(backendMediaRoot)) {
    return backendMediaRoot
  }
  return path.join(frontendRoot, mediaRootName)
}

function toMediaRelativePath(value) {
  if (typeof value !== 'string') {
    throw new Error('Media path is required')
  }
  const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized || normalized.includes('\0')) {
    throw new Error('Media path is required')
  }
  return normalized
}

function resolveMediaPath(relativePath) {
  const mediaRoot = getMediaRoot()
  const normalizedRelativePath = toMediaRelativePath(relativePath)
  const resolvedPath = path.resolve(mediaRoot, normalizedRelativePath)
  const relativeFromRoot = path.relative(mediaRoot, resolvedPath)
  if (
    relativeFromRoot === '' ||
    relativeFromRoot.startsWith('..') ||
    path.isAbsolute(relativeFromRoot)
  ) {
    throw new Error('Media path is outside the media directory')
  }
  return resolvedPath
}

function toPortableRelativePath(value) {
  return value.split(path.sep).join('/')
}

function getMediaKind(fileName) {
  const extension = path.extname(fileName).toLowerCase()
  if (imageExtensions.has(extension)) {
    return 'image'
  }
  if (videoExtensions.has(extension)) {
    return 'video'
  }
  if (audioExtensions.has(extension)) {
    return 'audio'
  }
  return 'file'
}

function isPreviewableMediaKind(mediaType) {
  return mediaType === 'image' || mediaType === 'video' || mediaType === 'audio'
}

async function readMediaDirectory(directoryPath, relativeBase = '') {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true })
  const nodes = []

  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue
    }
    const childRelativePath = relativeBase
      ? `${relativeBase}/${entry.name}`
      : entry.name
    const childPath = path.join(directoryPath, entry.name)

    if (entry.isDirectory()) {
      nodes.push({
        name: entry.name,
        kind: 'directory',
        relativePath: childRelativePath,
        mediaType: 'directory',
        previewable: false,
        children: await readMediaDirectory(childPath, childRelativePath),
      })
      continue
    }

    if (entry.isFile()) {
      const mediaType = getMediaKind(entry.name)
      nodes.push({
        name: entry.name,
        kind: 'file',
        relativePath: childRelativePath,
        mediaType,
        previewable: isPreviewableMediaKind(mediaType),
        children: [],
      })
    }
  }

  nodes.sort((left, right) => {
    if (left.kind !== right.kind) {
      return left.kind === 'directory' ? -1 : 1
    }
    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
  })

  return nodes
}

async function listMediaLibrary() {
  const mediaRoot = getMediaRoot()
  try {
    const stat = await fs.stat(mediaRoot)
    if (!stat.isDirectory()) {
      return {
        rootName: mediaRootName,
        exists: false,
        items: [],
      }
    }
    return {
      rootName: mediaRootName,
      exists: true,
      items: await readMediaDirectory(mediaRoot),
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return {
        rootName: mediaRootName,
        exists: false,
        items: [],
      }
    }
    throw new Error(`Unable to read media directory: ${error.message || String(error)}`)
  }
}

async function getMediaPreviewUrl(relativePath) {
  const resolvedPath = resolveMediaPath(relativePath)
  const stat = await fs.stat(resolvedPath)
  if (!stat.isFile()) {
    throw new Error('Media preview target is not a file')
  }
  const mediaType = getMediaKind(resolvedPath)
  if (!isPreviewableMediaKind(mediaType)) {
    throw new Error('Media file is not previewable')
  }
  const portablePath = toPortableRelativePath(path.relative(getMediaRoot(), resolvedPath))
  const encodedPath = portablePath.split('/').map(encodeURIComponent).join('/')
  return {
    url: `${mediaProtocol}://preview/${encodedPath}`,
    mediaType,
  }
}

async function openMediaFolder() {
  const mediaRoot = getMediaRoot()
  await fs.mkdir(mediaRoot, { recursive: true })
  const failure = await shell.openPath(mediaRoot)
  if (failure) {
    throw new Error(`Unable to open media folder: ${failure}`)
  }
  return { ok: true }
}

function registerMediaProtocol() {
  protocol.handle(mediaProtocol, async (request) => {
    try { await requireGameActivation() } catch { return new Response('Software activation required', { status: 403 }) }
    const requestUrl = new URL(request.url)
    const relativePath = decodeURIComponent(requestUrl.pathname.replace(/^\/+/, ''))
    const resolvedPath = resolveMediaPath(relativePath)
    const stat = await fs.stat(resolvedPath)
    if (!stat.isFile() || !isPreviewableMediaKind(getMediaKind(resolvedPath))) {
      return new Response('Media file is not previewable', { status: 404 })
    }
    return streamMediaFile(resolvedPath, stat.size, request)
  })
}

ipcMain.handle('open-debug-panel', () => {
  createDebugWindow()
})
ipcMain.handle('backend:status', () => backendReadiness.get())
registerActivationIpc({
  ipcMain, backendRequest, clipboard,
  isMainSender: (event) => Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents),
  broadcast: (state) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('activation-changed', state)
    }
  },
  onStatus: applyActivationState,
  exitUnactivated: async () => {
    if (activationConfirmed) return false
    await requestApplicationQuit()
    return true
  },
})
ipcMain.on('window:close-listening', (event) => {
  if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) {
    mainCloseListening = true
  }
})
ipcMain.handle('window:take-game-launch', (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false
  if (!gameLaunchRequested || gameLaunchInProgress) return false
  gameLaunchRequested = false
  gameLaunchInProgress = true
  return true
})
ipcMain.on('window:game-launch-finished', (event, launched) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return
  gameLaunchInProgress = false
  if (launched !== true) revealMainWindowAfterGameLaunch()
})
ipcMain.on('window:close-response', (event, requestId, allowed) => {
  if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) {
    mainCloseApproval.respond(requestId, allowed)
  }
})
ipcMain.handle('window:restore-focus', (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  return restoreBrowserWindowFocus(targetWindow)
})
ipcMain.handle('window:minimize', (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  if (targetWindow && !targetWindow.isDestroyed()) targetWindow.minimize()
  return true
})
ipcMain.handle('window:toggle-maximize', (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  if (!targetWindow || targetWindow.isDestroyed()) return false
  if (targetWindow.isMaximized()) targetWindow.unmaximize()
  else targetWindow.maximize()
  return targetWindow.isMaximized()
})
ipcMain.handle('window:close', (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  if (targetWindow && !targetWindow.isDestroyed()) targetWindow.close()
  return true
})
ipcMain.on('game:editable-focus', (event, focused) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  if (!targetWindow || targetWindow !== touchWindow || targetWindow.isDestroyed()) {
    return
  }
  touchKeyboardEditableFocused = Boolean(focused)
})
ipcMain.handle('game-flow:enter', (_event, options) => enterGameFlow(options))

ipcMain.handle('frame:latest', () => latestFrame)
ipcMain.handle('frame:export-json', async (event, payload) => {
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow,
    dialog,
    event,
    method: 'showSaveDialog',
    options: {
    title: payload?.title || '导出帧',
    defaultPath: payload?.defaultFileName || 'led-frame.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    },
  })
  if (result.canceled || !result.filePath) {
    return { canceled: true }
  }
  await fs.writeFile(result.filePath, payload?.content ?? '', 'utf8')
  return { canceled: false, filePath: result.filePath }
})
ipcMain.handle('frame:import-json', async (event, payload) => {
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow,
    dialog,
    event,
    method: 'showOpenDialog',
    options: {
    title: payload?.title || '导入帧',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
    },
  })
  if (result.canceled || !result.filePaths?.length) {
    return { canceled: true }
  }
  const filePath = result.filePaths[0]
  const content = await fs.readFile(filePath, 'utf8')
  return { canceled: false, filePath, content }
})
ipcMain.handle('level:save-gif', async (event, payload) => {
  const bytes = payload?.bytes
  if (!bytes || typeof bytes.byteLength !== 'number' || bytes.byteLength === 0) {
    throw new Error('GIF 数据为空')
  }
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow,
    dialog,
    event,
    method: 'showSaveDialog',
    options: {
    title: '导出当前关卡 GIF',
    defaultPath: payload?.defaultFileName || 'simple-level.gif',
    filters: [{ name: 'GIF', extensions: ['gif'] }],
    },
  })
  if (result.canceled || !result.filePath) {
    return { canceled: true }
  }
  await fs.writeFile(result.filePath, Buffer.from(bytes))
  return { canceled: false, filePath: result.filePath, fileName: path.basename(result.filePath) }
})
ipcMain.handle('engine:start-fixed', () => engineStateRequest('/engine/demo/fixed/start', { method: 'POST' }))
ipcMain.handle('engine:start-input', () => engineStateRequest('/engine/demo/input/start', { method: 'POST' }))
ipcMain.handle('engine:start-game', (_event, request) =>
  engineStateRequest('/game/start', {
    method: 'POST',
    body: JSON.stringify(normalizeGameStartRequest(request)),
  }),
)
ipcMain.handle('engine:stop-game', () => engineStateRequest('/engine/game/stop', { method: 'POST' }))
ipcMain.handle('engine:game-state', () =>
  requestCurrentGameState(),
)
ipcMain.handle('engine:game-input', (_event, input) =>
  engineStateRequest('/engine/game/input', {
    method: 'POST',
    body: JSON.stringify(input),
  }),
)
ipcMain.handle('engine:stop', () => engineStateRequest('/engine/demo/stop', { method: 'POST' }))
ipcMain.handle('engine:state', () => engineStateRequest('/engine/demo/state'))
ipcMain.handle('game:list', () => backendRequest('/game'))
ipcMain.handle('game:playable-list', () => backendRequest('/games/playable'))
ipcMain.handle('game:manageable-list', () => backendRequest('/games/manageable'))
function requireCatalogWindow(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) throw new Error('仅允许主窗口维护游戏')
}
function notifyGameCatalogChanged() {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('game-catalog-changed', {})
  }
}
ipcMain.handle('game:export', async (event, id) => {
  requireCatalogWindow(event)
  return exportGameRecord({ id, request: backendRequest, chooseFile: (options) =>
    showNativeDialogWithFocusRestore({ BrowserWindow, dialog, event, method: 'showSaveDialog', options }) })
})
ipcMain.handle('game:import', async (event, family) => {
  requireCatalogWindow(event)
  const result = await importGameRecord({ family, request: backendRequest, chooseFile: (options) =>
    showNativeDialogWithFocusRestore({ BrowserWindow, dialog, event, method: 'showOpenDialog', options }) })
  if (!result.canceled) notifyGameCatalogChanged()
  return result
})
ipcMain.handle('game:delete', async (event, id) => {
  requireCatalogWindow(event)
  const result = await backendRequest(`/game/${normalizeGameRecordId(id)}`, { method: 'DELETE' })
  notifyGameCatalogChanged()
  return result
})
ipcMain.handle('game-categories:delete', async (event, id) => {
  requireCatalogWindow(event)
  const result = await backendRequest(`/game-categories/${normalizeGameRecordId(id)}`, { method: 'DELETE' })
  notifyGameCatalogChanged()
  return result
})
ipcMain.handle('game:new-draft', async (_event, family) => {
  if (!['entertainment', 'ranked'].includes(family)) throw new Error('不支持的游戏类型')
  return backendRequest('/games/draft', { method: 'POST', body: JSON.stringify({ family }) })
})
ipcMain.handle('game-categories:list', () => backendRequest('/game-categories'))
ipcMain.handle('game-categories:reorder', (_event, categoryIds) => backendRequest('/game-categories/display-order', {
  method: 'PUT', body: JSON.stringify({ categoryIds }),
}))
ipcMain.handle('game-categories:create', (_event, payload) => backendRequest('/game-categories', {
  method: 'POST', body: JSON.stringify(payload || {}),
}))
ipcMain.handle('game-categories:update', (_event, categoryId, payload) => {
  if (!categoryId) throw new Error('缺少游戏分类 ID')
  return backendRequest(`/game-categories/${encodeURIComponent(categoryId)}`, {
    method: 'PATCH', body: JSON.stringify(payload || {}),
  })
})
ipcMain.handle('database:refresh-availability', () => databaseRefreshAvailability())
ipcMain.handle('database:refresh', () => refreshDatabase())
ipcMain.handle('game:state', () => requestCurrentGameState())
ipcMain.handle('game:idle', () => engineStateRequest('/engine/game/idle', { method: 'POST' }))
ipcMain.handle('game:stop', () => engineStateRequest('/engine/game/stop', { method: 'POST' }))
ipcMain.handle('game:preparation:create', async () => {
  const settings = await applicationSettings.get()
  currentEntryMethod = settings.entryMethod
  return executePreparationRequest('create', null, {
    launchMethod: settings.entryMethod,
    runtimeMode: 'PRODUCTION',
  })
})
ipcMain.handle('game:preparation:create-wristband', async (event, sessionId, value) => {
  if (
    !touchWindow ||
    touchWindow.isDestroyed() ||
    event.sender !== touchWindow.webContents
  ) {
    throw new Error('WRISTBAND_TOUCH_WINDOW_REQUIRED')
  }
  const settings = await applicationSettings.get()
  currentEntryMethod = settings.entryMethod
  if (settings.entryMethod !== 'wristband') {
    throw new Error('WRISTBAND_ENTRY_DISABLED')
  }
  if (
    String(latestEngineState?.engineState || '').toUpperCase() !== 'PREPARING' ||
    latestEngineState?.preparation?.sessionId !== String(sessionId || '')
  ) {
    throw new Error('WRISTBAND_SCAN_NOT_ALLOWED')
  }
  const wristbandId = normalizeWristbandId(value)
  if (!wristbandId) {
    throw new Error('WRISTBAND_ID_INVALID')
  }
  return executePreparationRequest('update', sessionId, {
    launchMethod: 'wristband',
    tokenList: appendPreparationWristband(latestEngineState, wristbandId),
  })
})
ipcMain.handle('game:preparation:select', (_event, sessionId, gameId) =>
  executePreparationRequest('select', sessionId, gameId),
)
ipcMain.handle('game:preparation:update', (_event, sessionId, patch) =>
  executePreparationRequest('update', sessionId, patch),
)
ipcMain.handle('game:preparation:confirm', (_event, sessionId) =>
  executePreparationRequest('confirm', sessionId),
)
ipcMain.handle('game:preparation:cancel', (_event, sessionId) =>
  executePreparationRequest('cancel', sessionId),
)
ipcMain.handle('game:queue:enqueue', async (_event, payload) => {
  const source = payload && typeof payload === 'object' ? payload : {}
  const request = queueRequest('enqueue', null, source)
  await backendRequest(request.pathname, request.options)
  return requestCurrentGameState()
})
ipcMain.handle('game:queue:list', () => backendRequest(queueRequest('list').pathname))
ipcMain.handle('game:queue:cancel', async (_event, itemId) => {
  const request = queueRequest('cancel', itemId)
  await backendRequest(request.pathname, request.options)
  return requestCurrentGameState()
})
ipcMain.handle('editor-debug:hardware', async (event, gameId) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Editor debugging requires the main window');
  const query = gameId == null ? '' : `?gameId=${normalizeGameRecordId(gameId)}`;
  return backendRequest(`/hardware/elc408/debug/prepare${query}`, { method: 'POST' });
})
ipcMain.handle('editor-debug:prepare', async (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('EDITOR_DEBUG_MAIN_WINDOW_REQUIRED')
  const current = (await requestCurrentGameState())?.data
  if (current?.queueSummary?.waiting?.length) throw new Error('EDITOR_DEBUG_RUNTIME_BUSY')
  return engineStateRequest('/game/preparations', {
    method: 'POST', body: JSON.stringify({ ...normalizeGameStartRequest(payload), gameId: Number(payload?.gameId), runtimeMode: 'SIMULATION' }),
  })
})
ipcMain.handle('engine:debug-command', async (_event, command) => {
  const result = await backendRequest('/engine/game/debug/command', {
    method: 'POST',
    body: JSON.stringify(command || {}),
  })
  publishEngineState(result?.data)
  return result
})
ipcMain.handle('engine:input', (_event, input) =>
  backendRequest('/engine/demo/input', {
    method: 'POST',
    body: JSON.stringify(input),
  }),
)
ipcMain.handle('dev:seed-simple-demo', () =>
  backendRequest('/dev/seed/simple-demo', { method: 'POST' }),
)
ipcMain.handle('dev:seed-simple-variants', () =>
  backendRequest('/dev/seed/simple-variants', { method: 'POST' }),
)
ipcMain.handle('dev:seed-rank-type1', () =>
  backendRequest('/dev/seed/rank-type1', { method: 'POST' }),
)
ipcMain.handle('game-editor:get', (_event, gameId) =>
  backendRequest(`/game-editor/${gameId}`),
)
ipcMain.handle('game-editor:validate', (_event, document) =>
  backendRequest('/game-editor/validate', {
    method: 'POST',
    body: JSON.stringify(document),
  }),
)
ipcMain.handle('game-editor:save', async (_event, gameId, document) => {
  const result = await backendRequest(`/game-editor/${gameId}`, {
    method: 'PUT',
    body: JSON.stringify(document),
  })
  if (result?.data?.saved === true) notifyGameCatalogChanged()
  return result
})
ipcMain.handle('game-editor:create', async (_event, document) => {
  const result = await backendRequest('/game-editor', { method: 'POST', body: JSON.stringify(document) })
  if (result?.data?.saved === true) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('game-catalog-changed', { gameId: result.data.gameId })
    }
  }
  return result
})
ipcMain.handle('spirit:list', () => backendRequest('/spirit/simpleListSpirits'))
ipcMain.handle('spirit:create', (_event, payload) => backendRequest('/spirit', {
  method: 'POST',
  body: JSON.stringify(payload),
}))
ipcMain.handle('spirit:update', (_event, spiritId, payload) => {
  if (!spiritId) {
    throw new Error('缺少精灵 ID')
  }
  return backendRequest(`/spirit/${encodeURIComponent(spiritId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
})
ipcMain.handle('media:list', () => listMediaLibrary())
ipcMain.handle('media:get-preview-url', (_event, relativePath) => getMediaPreviewUrl(relativePath))
ipcMain.handle('media:open-folder', () => openMediaFolder())
ipcMain.handle('media:create-folder', (_event, folder, name) => createLibraryFolder(getMediaRoot(), folder, name))
ipcMain.handle('media:upload', async (event, folder) => {
  const destination = await resolveLibraryFolder(getMediaRoot(), folder)
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow, dialog, event, method:'showOpenDialog',
    options: {
      title:'上传文件到媒体库', properties:['openFile', 'multiSelections'],
      filters:[{ name:'媒体文件', extensions:[...new Set([...imageExtensions, ...videoExtensions, ...audioExtensions])].map(extension => extension.slice(1)) }],
    },
  })
  if (result.canceled || !result.filePaths?.length) return { canceled:true }
  // Resolve again after the picker closes in case the folder changed meanwhile.
  return { canceled:false, ...await importMediaFiles(getMediaRoot(), destination.relative, result.filePaths,
    source => isPreviewableMediaKind(getMediaKind(source))) }
})
ipcMain.handle('app-language:get', () => languagePreferences.get())
ipcMain.handle('app-language:set', (_event, locale) => setApplicationLanguage(locale))
ipcMain.handle('app-settings:get', async (event) => {
  const settings = await applicationResources.get()
  return mainWindow && event.sender === mainWindow.webContents ? settings : toPublicApplicationSettings(settings)
})
ipcMain.handle('app-settings:icon-data', async () => {
  const settings = await applicationResources.effective()
  const configuredPath = settings?.applicationIconPath
  const configuredIcon = configuredPath && nodeFs.existsSync(configuredPath)
    ? nativeImage.createFromPath(configuredPath)
    : null
  if (configuredIcon && !configuredIcon.isEmpty()) {
    return { dataUrl: configuredIcon.toDataURL() }
  }
  try {
    const defaultIcon = await app.getFileIcon(process.execPath, { size: 'small' })
    return { dataUrl: defaultIcon && !defaultIcon.isEmpty() ? defaultIcon.toDataURL() : null }
  } catch (_error) {
    return { dataUrl: null }
  }
})
ipcMain.handle('app-settings:update', async (event, patch) => {
  const result = await updateApplicationSettings(patch)
  return mainWindow && event.sender === mainWindow.webContents ? applicationResources.get() : result
})
ipcMain.handle('app-settings:choose-icon', async (event) => {
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow, dialog, event, method: 'showOpenDialog',
    options: { title: '选择应用图标', properties: ['openFile'],
      filters: [{ name: '应用图标', extensions: ['ico', 'png'] }] },
  })
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true }
  const source = result.filePaths[0]
  const target = await installApplicationIcon({
    fs,
    nativeImage,
    source,
    userDataPath: app.getPath('userData'),
  })
  return { canceled: false, settings: await previewApplicationResources({ applicationIconPath: target }) }
})
ipcMain.handle('app-settings:choose-secondary-background', async (event) => {
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow, dialog, event, method: 'showOpenDialog',
    options: {
      title: '选择副屏背景',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'apng', 'avif'] }],
    },
  })
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true }
  const target = await installSecondaryDisplayBackground({
    fs,
    nativeImage,
    source: result.filePaths[0],
    userDataPath: app.getPath('userData'),
  })
  return {
    canceled: false,
    settings: await previewApplicationResources({ secondaryDisplayBackgroundPath: target }),
  }
})
ipcMain.handle('app-settings:choose-secondary-idle-media', async (event) => {
  const result = await showNativeDialogWithFocusRestore({
    BrowserWindow, dialog, event, method: 'showOpenDialog',
    options: {
      title: '选择副屏待机画面',
      properties: ['openFile'],
      filters: [{
        name: '待机画面',
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'apng', 'avif', 'mp4', 'm4v', 'mov', 'webm', 'ogv', 'ogg'],
      }],
    },
  })
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true }
  const target = await installSecondaryIdleMedia({
    fs,
    nativeImage,
    source: result.filePaths[0],
    userDataPath: app.getPath('userData'),
  })
  return { canceled: false, settings: await previewApplicationResources({ secondaryIdleMediaPath: target }) }
})
ipcMain.handle('app-settings:clear-secondary-idle-media', () =>
  previewApplicationResources({ secondaryIdleMediaPath: null }))
ipcMain.handle('app-settings:clear-secondary-background', () =>
  previewApplicationResources({ secondaryDisplayBackgroundPath: null }))
ipcMain.handle('secondary-display:background', () => readSecondaryDisplayBackground())
ipcMain.handle('secondary-display:idle-media', () => getSecondaryIdleMediaPreview())
ipcMain.handle('game:reorder', (_event, gameIds) => backendRequest('/games/display-order', {
  method: 'PUT', body: JSON.stringify({ gameIds }),
}))
ipcMain.handle('help:document', async (_event, key) => {
  const files = { changelog: '版本变更记录.txt', about: '软件介绍.txt' }
  if (!files[key]) throw new Error('不支持的帮助文档')
  const candidates = [path.join(app.getAppPath(), files[key]), path.join(process.resourcesPath, 'help', files[key])]
  const file = candidates.find((candidate) => nodeFs.existsSync(candidate))
  if (!file) throw new Error('帮助文档不存在')
  return fs.readFile(file, 'utf8')
})
ipcMain.handle('app-settings:test-member-platform', async (_event, settings) => {
  const current = await applicationSettings.get()
  const draft = settings && typeof settings === 'object' ? settings : current
  return backendRequest('/api/member-platform/connection/test', {
    method: 'POST',
    body: JSON.stringify({
      host: draft.memberPlatformHost,
      port: draft.memberPlatformPort,
    }),
  })
})
ipcMain.handle('spirit:delete', (_event, spiritId) => {
  if (!spiritId) throw new Error('缺少精灵 ID')
  return backendRequest(`/spirit/${encodeURIComponent(spiritId)}`, { method: 'DELETE' })
})
ipcMain.handle('touch:presentation-mode', () => touchPresentationMode)
ipcMain.handle('touch:exit-fullscreen', (event, code) => exitTouchFullScreen(event, code))
ipcMain.handle('secondary-display:list', () => getSecondaryDisplayState())
ipcMain.handle('secondary-display:select', (_event, displayId) =>
  selectSecondaryDisplay(displayId),
)
ipcMain.handle('rank-game-editor:get', (_event, gameId) =>
  backendRequest(`/rank-game-editor/${gameId}`),
)
ipcMain.handle('rank-game-editor:validate', (_event, document) =>
  backendRequest('/rank-game-editor/validate', {
    method: 'POST',
    body: JSON.stringify(document),
  }),
)
ipcMain.handle('rank-game-editor:save', async (_event, gameId, document) => {
  const result = await backendRequest(`/rank-game-editor/${gameId}`, {
    method: 'PUT',
    body: JSON.stringify(document),
  })
  if (result?.data?.saved === true) notifyGameCatalogChanged()
  return result
})
ipcMain.handle('rank-game-editor:create', async (_event, document) => {
  const result = await backendRequest('/rank-game-editor', { method: 'POST', body: JSON.stringify(document) })
  if (result?.data?.saved === true) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('game-catalog-changed', { gameId: result.data.gameId })
    }
  }
  return result
})
ipcMain.handle('game:metadata-update', async (_event, gameId, patch) => {
  const result = await backendRequest(`/games/${gameId}/metadata`, {
    method: 'PATCH',
    body: JSON.stringify(patch || {}),
  })
  if (typeof patch?.childModeVisible === 'boolean' || Object.hasOwn(patch || {}, 'firstCatalog')) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('game-catalog-changed', { gameId })
    }
  }
  return result
})
ipcMain.handle('secondary-display:open', (_event, reason) => openSecondaryDisplay(reason === 'debug' ? 'debug' : 'manual'))

// ELC-408 SDK debug assistant IPC. The renderer can only call fixed actions;
// the main process validates body shape and refuses arbitrary URLs/paths/bytes.
ipcMain.handle('elc408:network-interfaces', () =>
  backendRequest('/hardware/elc408/network-interfaces'),
)
ipcMain.handle('elc408:generate-config', (_event, draft) =>
  backendRequest('/hardware/elc408/files/config', {
    method: 'POST',
    body: JSON.stringify(normalizeConfigDraft(draft)),
  }),
)
ipcMain.handle('elc408:read-wiring', async () => {
  return JSON.parse(await fs.readFile(path.join(getElc408ConfigDirectory(), 'wiring.json'), 'utf8'))
})
ipcMain.handle('elc408:read-controller-channels', async () => {
  const config = JSON.parse(await fs.readFile(path.join(getElc408ConfigDirectory(), 'conf.json'), 'utf8'))
  const match = /^HC0([1248])$/.exec(config.controllerModel === undefined ? 'HC08' : config.controllerModel)
  return match ? Number(match[1]) : null
})
ipcMain.handle('elc408:generate-wiring', (_event, document) =>
  backendRequest('/hardware/elc408/files/wiring', {
    method: 'POST',
    body: JSON.stringify(normalizeWiringDraft(document)),
  }),
)
ipcMain.handle('elc408:reload', () =>
  backendRequest('/hardware/elc408/reload', { method: 'POST' }),
)
ipcMain.handle('elc408:debug-state', () =>
  backendRequest('/hardware/elc408/debug/state'),
)
ipcMain.handle('elc408:debug-search', (_event, request) =>
  backendRequest('/hardware/elc408/debug/search', {
    method: 'POST',
    body: JSON.stringify(normalizeSearchRequest(request)),
  }),
)
ipcMain.handle('elc408:debug-start', (_event, request) => {
  const normalized = normalizeDebugStartRequest(request)
  if (!normalized) {
    throw new Error('Invalid debug start request')
  }
  return backendRequest('/hardware/elc408/debug/start', {
    method: 'POST',
    body: JSON.stringify(normalized),
  })
})
ipcMain.handle('elc408:debug-stop', () =>
  backendRequest('/hardware/elc408/debug/stop', { method: 'POST' }),
)
ipcMain.handle('elc408:debug-test-point', (_event, request) =>
  backendRequest('/hardware/elc408/debug/test-point', {
    method: 'POST',
    body: JSON.stringify(normalizePointTestRequest(request)),
  }),
)
ipcMain.handle('elc408:debug-log-capture', (_event, enabled) => {
  const normalized = normalizeLogCaptureRequest(enabled)
  if (!normalized.ok) {
    throw new Error(normalized.error)
  }
  return backendRequest('/hardware/elc408/debug/logging', {
    method: 'PUT',
    body: JSON.stringify(normalized.value),
  })
})
ipcMain.handle('elc408:debug-logs', (_event, after, limit) =>
  backendRequest(
    `/hardware/elc408/debug/logs?after=${encodeURIComponent(Number(after) || 0)}&limit=${encodeURIComponent(
      Math.min(1024, Math.max(1, Number(limit) || 256)),
    )}`,
  ),
)
ipcMain.handle('elc408:debug-clear-logs', () =>
  backendRequest('/hardware/elc408/debug/logs', { method: 'DELETE' }),
)
ipcMain.handle('elc408:save-generated-file', async (event, payload) => {
  const result = normalizeSaveFilePayload(payload)
  if (!result.ok) {
    throw new Error(result.error)
  }
  const { kind, suggestedFileName, content } = result
  const configDirectory = getElc408ConfigDirectory()
  await fs.mkdir(configDirectory, { recursive: true })
  const dialogResult = await showNativeDialogWithFocusRestore({
    BrowserWindow,
    dialog,
    event,
    method: 'showSaveDialog',
    options: {
    title: kind === 'wiring' ? '保存 wiring.json' : '保存 conf.json',
    defaultPath: path.join(configDirectory, suggestedFileName),
    filters: [{ name: 'JSON', extensions: ['json'] }],
    },
  })
  if (dialogResult.canceled || !dialogResult.filePath) {
    return { canceled: true }
  }
  await fs.writeFile(dialogResult.filePath, content, 'utf8')
  return {
    canceled: false,
    kind,
    filePath: dialogResult.filePath,
    fileName: path.basename(dialogResult.filePath),
  }
})
if (layoutDiagnosticsEnabled) {
  ipcMain.on('diagnostic:editor-layout', (event, snapshot) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return
    }
    try {
      appendStartupLog(`editor-layout: ${JSON.stringify(snapshot).slice(0, 12000)}`)
    } catch (_error) {
      appendStartupLog('editor-layout: unable to serialize snapshot')
    }
  })
}

function registerIdleMediaProtocol() {
  protocol.handle(idleMediaProtocol, async (request) => {
    try { await requireGameActivation() } catch { return new Response('Software activation required', { status: 403 }) }
    const settings = await applicationResources.effective()
    const configuredPath = settings.secondaryIdleMediaPath
    if (!isManagedSecondaryIdleMediaPath(configuredPath)) {
      return new Response('Secondary idle media is not configured', { status: 404 })
    }
    try {
      const stat = await fs.stat(configuredPath)
      const extension = path.extname(configuredPath).toLowerCase()
      if (!stat.isFile() || (!imageExtensions.has(extension) && !videoExtensions.has(extension))) {
        return new Response('Secondary idle media is not a supported file', { status: 404 })
      }
      return await streamMediaFile(configuredPath, stat.size, request)
    } catch (_error) {
      return new Response('Secondary idle media is unavailable', { status: 404 })
    }
  })
}

app.whenReady()
  .then(async () => {
    // The app has no native menu. Removing it keeps the Windows content bounds
    // stable instead of collapsing an auto-hidden menu on first input.
    Menu.setApplicationMenu(null)
    createSplashWindow()
    registerMediaProtocol()
    registerIdleMediaProtocol()
    createWindow()
    // Render the management shell while its data requests wait for backend readiness.
    void startEmbeddedBackend().then(() => {
      if (quitCleanupStarted) return
      backendReadiness.complete()
    }).catch((error) => {
      if (quitCleanupStarted) return
      appendStartupLog(`Backend startup failed: ${error.message || String(error)}`)
      backendReadiness.fail(error.code === 'BACKEND_INTEGRITY_FAILED'
        ? error : new Error('游戏服务启动失败，请重新打开应用。'))
      stopEmbeddedBackend()
      if (error.code === 'BACKEND_INTEGRITY_FAILED') handleStartupFailure(error)
    })
    applyApplicationBrand(await applicationResources.effective())

    screen.on('display-added', () => {
      void broadcastSecondaryDisplayStatus()
    })
    screen.on('display-metrics-changed', () => {
      void broadcastSecondaryDisplayStatus()
    })
    screen.on('display-removed', (_event, display) => {
      if (
        secondaryWindow &&
        !secondaryWindow.isDestroyed() &&
        secondaryWindowDisplayId === String(display?.id)
      ) {
        const detachedWindow = secondaryWindow
        secondaryWindow = null
        secondaryWindowDisplayId = null
        detachedWindow.close()
        void broadcastSecondaryDisplayStatus('SECONDARY_DISPLAY_DISCONNECTED')
        return
      }
      void broadcastSecondaryDisplayStatus()
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  })
  .catch(handleStartupFailure)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', (event) => {
  if (quitCleanupFinished) {
    return
  }
  event.preventDefault()
  if (quitCleanupStarted) return
  if (!mainCloseApproved && mainWindow && !mainWindow.isDestroyed()) {
    void requestApplicationQuit()
    return
  }
  quitCleanupStarted = true
  startupAbortController.abort()
  backendReadiness.fail(new Error('应用正在退出。'))
  splashLifecycle.close('application-quit')
  stopRuntimeStateStream()
  stopFrameServer()
  Promise.race([
    activationConfirmed && backendReadiness.get().status === 'ready' ? releaseElc408LogCapture() : Promise.resolve(),
    new Promise((resolve) => setTimeout(resolve, 500)),
  ]).finally(() => {
    stopEmbeddedBackend()
    quitCleanupFinished = true
    app.quit()
  })
})

async function releaseElc408LogCapture() {
  try {
    await backendRequest('/hardware/elc408/debug/logging', {
      method: 'PUT',
      body: JSON.stringify({ enabled: false }),
    })
  } catch (_error) {
    // Best-effort cleanup; backend owner cleanup remains the final guard.
  }
}

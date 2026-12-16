<script setup>
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import { useI18n } from "vue-i18n";
import LanguageSelectionPanel from "../components/LanguageSelectionPanel.vue";
import IdlePromptDisplay from "../components/IdlePromptDisplay.vue";
import TouchMatrixCanvas from "../components/TouchMatrixCanvas.vue";
import TouchCategoryRail from "../components/TouchCategoryRail.vue";
import GameplayIntroVideo from '../components/GameplayIntroVideo.vue';
import {
  extractErrorMessage,
  hasTermination,
  normalizeRuntimeState,
  shouldIgnoreStalePreparationState,
  touchViewForState,
} from "../lib/gameFlowState.js";
import { loadSupportedGames, supportsPlayerCount } from "../lib/gameCatalog.js";
import { normalizeGameCategoryList, gamesInCategory } from "../lib/gameCategories.js";
import {
  playerAccessRemainingSeconds,
  wristbandErrorMessageKey,
} from "../lib/playerAccess.js";
import {
  confirmTouchPreparationTransaction,
  createTouchStateCoordinator,
  returnTouchRuntimeToIdle,
} from "../lib/touchRuntimeCoordinator.js";
import {
  countdownBackground,
  startingGear,
  playerMore,
  TOUCH_PLAYER_ASSETS,
} from "../lib/touchGameAssets.js";
import {
  createTouchCountdown,
  createTouchPreparationStepTimeout,
  isTouchPreparationStepTimeoutActive,
  isTouchPreparationStepTimeoutCurrent,
  moveTouchCarousel,
  normalizeTouchGameDocument,
  normalizeTouchPreparationTimeoutSeconds,
  normalizeTouchReadyCountdownSeconds,
  normalizeTouchPlayerCount,
  hasRequiredWristbandParticipants,
  TOUCH_GAME_COUNTDOWN_SECONDS,
  TOUCH_PLAYER_COUNTS,
  MAX_PLAYER_COUNT,
  TOUCH_PREPARATION_STEP_TIMEOUT_SECONDS,
  touchCarouselSlots,
} from "../lib/touchGamePreparation.js";
import ConfirmationDialog from '../components/ConfirmationDialog.vue';
import { useConfirmationDialog } from '../lib/useConfirmationDialog.js';

const api = window.ledGame;
const mediaApi = window.mediaLibrary;
const { t, locale } = useI18n({ useScope: "global" });
const { confirmation, confirmAction, resolveConfirmation, isConfirmationCurrent } = useConfirmationDialog();
const defaultIdlePrompt = () => t("applicationSettings.defaultIdlePrompt");
const TOUCH_IDLE_VIDEO_ASSET = "dashboard/idle.mp4";
const TOUCH_GAME_BACKGROUND_ASSET = "touch/background.png";
const runtimeState = ref(normalizeRuntimeState(null));
const games = ref([]);
const coverUrls = ref({});
const categories = ref([]);
const categoryCoverUrls = ref({});
const categoryError = ref("");
const selectedCategoryId = ref(null);
const idleVideoUrl = ref("");
const gameBackgroundUrl = ref("");
const idleVideoElement = ref(null);
const idleVideoFailed = ref(false);
const idleAwakeRequested = ref(false);
const presentationMode = ref("debug");
const entryMethod = ref("touch");
const entrySettingsReady = ref(false);
const requiredCoinCount = ref(1);
const receivedCoinCount = ref(0);
const touchIdlePromptTexts = ref({});
const touchIdlePromptFontSize = ref(72);
const idlePromptFading = ref(false);
const languagePanelOpen = ref(false);
const wristbandRead = ref(null);
const playerAccessClock = ref(Date.now());
const exitKeypadOpen = ref(false);
const exitCode = ref("");
const exitError = ref("");
const returnIdleDialogOpen = ref(false);
const returnIdleBusy = ref(false);
const returnIdleError = ref("");
const loadingState = ref(true);
const loadingGames = ref(false);
const catalogRefreshError = ref(false);
const gameInitializationWarning = ref("");
const busyAction = ref("");
const errorMessage = ref("");
const countdownHandoffSession = ref(null);
const waitingForDevice = ref(false);
const hardwareNoticeOpen = ref(false);
const hardwareNoticeDialog = ref(null);
let hardwareNoticeTimer = null;
let hardwareNoticeReturnFocus = null;
const queuePanelOpen = ref(false);
const queueUid = ref("");
const queueGameId = ref(null);
const queueSubmitting = ref(false);
const gamePreparationStep = ref("players");
const playerCountDialog = ref(null);
const customPlayerCount = ref(7);
const manualIntroVideo = ref('');
let introReturnFocus = null;
function openIntroVideo(asset) {
  if (!asset || busyAction.value) return;
  introReturnFocus = document.activeElement;
  manualIntroVideo.value = asset;
  void nextTick(() => document.querySelector('[data-testid="touch-intro-dialog"] button')?.focus());
}
function closeIntroVideo() {
  manualIntroVideo.value = '';
  if (introReturnFocus?.isConnected) void nextTick(() => introReturnFocus?.focus({ preventScroll: true }));
}
const touchPreparationTimeoutSeconds = ref(TOUCH_PREPARATION_STEP_TIMEOUT_SECONDS);
const touchReadyCountdownSeconds = ref(TOUCH_GAME_COUNTDOWN_SECONDS);
const preparationStepSecondsRemaining = ref(
  TOUCH_PREPARATION_STEP_TIMEOUT_SECONDS,
);
const preparationStepTimeoutPending = ref(false);
const gameCarouselIndex = ref(0);
const gameDocument = ref(null);
const rankPlayerColors = ref([]);
let rankColorGameId = null;
const countdownValue = ref(TOUCH_GAME_COUNTDOWN_SECONDS);
const draft = reactive({
  userCount: 1,
  startLevelIndex: 0,
  stageFailurePolicy: "END_GAME",
});
let removeStateListener = null;
let removePresentationListener = null;
let removeSettingsListener = null;
let removeWristbandListener = null;
let removeCatalogListener = null;
let gamesLoadPromise = null;
let touchMounted = false;
let wristbandAdvanceTimer = null;
let playerAccessClockTimer = null;
let idlePromptTimer = null;
let cancelGameCountdown = null;
let cancelPreparationStepTimeout = null;
let preparationStepTimeoutRetryTimer = null;
let gameWizardSessionId = null;
let syncedPreparationRevision = null;
let suppressCarouselClick = false;
let lastReturnIdleEdgeTapAt = 0;
const carouselGesture = {
  pointerId: null,
  startX: 0,
  moved: false,
};
const stateCoordinator = createTouchStateCoordinator({
  readState: () => api.touchGameState(),
  applyState: applyRuntimeState,
});

const view = computed(() => touchViewForState(runtimeState.value));
const preparation = computed(() => runtimeState.value.preparation);
const selectedGameId = computed(
  () => preparation.value?.gameId ?? runtimeState.value.gameId,
);
const selectedGame = computed(
  () => games.value.find((game) => game.id === selectedGameId.value) || null,
);
const canConfirm = computed(() =>
  Boolean(
    preparation.value?.sessionId &&
      selectedGameId.value &&
      hasRequiredPlayers.value,
  ),
);
const terminated = computed(() => hasTermination(runtimeState.value));
const resultSucceeded = computed(() => runtimeState.value.success === true);
const gameplay = computed(() => runtimeState.value.gameplay || {});
const isRankGameplay = computed(
  () => runtimeState.value.gameType === "rank" || gameplay.value.type === "rank",
);
const rankPlayers = computed(() =>
  Array.isArray(gameplay.value.players) ? gameplay.value.players : [],
);
const rankRemainingTimeLabel = computed(() => {
  const gameplayRemainingMillis = gameplay.value.remainingMillis == null
    ? Number.NaN
    : Number(gameplay.value.remainingMillis);
  if (Number.isFinite(gameplayRemainingMillis)) {
    return formatRemainingTime(Math.ceil(Math.max(0, gameplayRemainingMillis) / 1000));
  }
  const gameTime = runtimeState.value.gameTime;
  if (gameTime?.mode === "LIMITED" && Number.isFinite(gameTime.remainingMillis)) {
    return formatRemainingTime(Math.ceil(Math.max(0, gameTime.remainingMillis) / 1000));
  }
  return t("secondaryDisplay.unlimited");
});
const isGamePresentation = computed(() => presentationMode.value === "game");
const showGameWaiting = computed(() => isGamePresentation.value && (
  ["STARTING", "RUNNING"].includes(view.value)
  || (countdownHandoffSession.value !== null && ["PREPARING", "IDLE"].includes(view.value))
));
const canRetryWaitingGame = computed(() => waitingForDevice.value && countdownHandoffSession.value !== null
  && countdownHandoffSession.value === preparation.value?.sessionId);
const preparationStepTimeoutVisible = computed(() =>
  isTouchPreparationStepTimeoutActive({
    presentationMode: presentationMode.value,
    runtimeView: view.value,
    sessionId: preparation.value?.sessionId,
    step: gamePreparationStep.value,
  }),
);
const isWristbandEntry = computed(() => entryMethod.value === "wristband");
const isCoinEntry = computed(() => entryMethod.value === "coin");
const waitingForCoins = computed(() =>
  isCoinEntry.value && receivedCoinCount.value < requiredCoinCount.value,
);
const canWakeFromIdle = computed(() =>
  view.value === "IDLE" && entrySettingsReady.value && !loadingState.value &&
  !showGameWaiting.value && !busyAction.value,
);
watch([view, entryMethod, requiredCoinCount], () => {
  receivedCoinCount.value = 0;
}, { flush: "sync" });
const playerAccesses = computed(() => runtimeState.value.playerAccesses || []);
const playerAccess = computed(() => playerAccesses.value[0] || null);
const requiredPlayerCount = computed(() =>
  normalizeTouchPlayerCount(
    preparation.value?.options?.userCount ?? draft.userCount,
    draft.userCount,
  ),
);
const hasRequiredPlayers = computed(() =>
  !isWristbandEntry.value ||
  hasRequiredWristbandParticipants(
    playerAccesses.value,
    requiredPlayerCount.value,
  ),
);
const visibleWristbandSlots = computed(() => {
  const size = Math.min(6, requiredPlayerCount.value);
  const first = Math.min(Math.max(1, playerAccesses.value.length - size + 2), requiredPlayerCount.value - size + 1);
  return Array.from({ length: size }, (_, index) => first + index);
});
const needsMoreWristbands = computed(() =>
  isWristbandEntry.value && !hasRequiredPlayers.value,
);
const canChangePlayerCount = computed(() => playerAccesses.value.length === 0);
const queueSummary = computed(() => runtimeState.value.queueSummary || { current: null, waiting: [], failed: [] });
const canCollectQueueEntry = computed(() =>
  isWristbandEntry.value && ["STARTING", "RUNNING"].includes(view.value),
);
const showPlayerAccess = computed(() =>
  Boolean(
    isWristbandEntry.value &&
      playerAccesses.value.length > 0 &&
      ["PREPARING", "STARTING", "RUNNING"].includes(view.value),
  ),
);
const playerAccessRemaining = computed(() =>
  playerAccessRemainingSeconds(playerAccess.value, playerAccessClock.value),
);
const playerAccessRemainingLabel = computed(() =>
  formatRemainingTime(playerAccessRemaining.value),
);
const playerAccessExpiryLabel = computed(() =>
  formatAccessExpiry(playerAccess.value?.access.expiresAt),
);
const carouselSlots = computed(() =>
  touchCarouselSlots(categoryGames.value, gameCarouselIndex.value),
);
const carouselGame = computed(
  () => categoryGames.value[gameCarouselIndex.value] || null,
);
const categoryGames = computed(() => {
  if (selectedCategoryId.value === null) return categorizedGames.value;
  return gamesInCategory(categorizedGames.value, selectedCategoryId.value);
});
const categorizedGames = computed(() => games.value.filter(game =>
  (!isGamePresentation.value || supportsPlayerCount(game, draft.userCount)) &&
  categories.value.some(category => String(category.id) === String(game.firstCatalog))));
const touchCategories = computed(() => categories.value.map(category => ({
  ...category, gameIds: gamesInCategory(categorizedGames.value, category.id).map(game => game.id),
})));
const gameLevels = computed(() => gameDocument.value?.levels || []);
const selectedWizardLevel = computed(
  () => gameLevels.value[draft.startLevelIndex] || gameLevels.value[0] || null,
);
const isRankPreparation = computed(() => selectedGame.value?.type === 'rank');
const rankColorOptions = computed(() => [...new Set((gameDocument.value?.palette || [])
  .map(color => String(color).toUpperCase()).filter(color => /^#[0-9A-F]{6}$/.test(color)))]);
const rankColorsValid = computed(() => rankPlayerColors.value.length === normalizeTouchPlayerCount(draft.userCount)
  && new Set(rankPlayerColors.value).size === rankPlayerColors.value.length
  && rankPlayerColors.value.every(color => rankColorOptions.value.includes(color)));
function rankColorUnavailable(index, color) {
  return rankPlayerColors.value.some((selected, player) => player !== index && selected === color);
}
function selectRankPlayerColor(index, color) {
  if (busyAction.value || rankColorUnavailable(index, color)) return;
  rankPlayerColors.value[index] = rankPlayerColors.value[index] === color ? '' : color;
}
function confirmRankPlayerColors() {
  if (rankColorsValid.value && !busyAction.value) gamePreparationStep.value = 'level';
}

function closeHardwareNotice() {
  clearTimeout(hardwareNoticeTimer);
  hardwareNoticeOpen.value = false;
  if (hardwareNoticeReturnFocus?.isConnected) hardwareNoticeReturnFocus.focus({ preventScroll: true });
}
async function showHardwareNotice() {
  clearTimeout(hardwareNoticeTimer);
  hardwareNoticeReturnFocus = document.activeElement;
  hardwareNoticeOpen.value = true;
  await nextTick();
  if (!touchMounted) return;
  hardwareNoticeDialog.value?.querySelector('button')?.focus();
  hardwareNoticeTimer = setTimeout(closeHardwareNotice, 2000);
}
const gameBackgroundStyle = computed(() =>
  gameBackgroundUrl.value
    ? { backgroundImage: `url("${gameBackgroundUrl.value}")` }
    : {},
);
const idlePrompt = computed(() => {
  if (busyAction.value === "wake") return t("touch.waking");
  if (waitingForCoins.value) {
    return t("touch.insertCoins", {
      received: receivedCoinCount.value,
      required: requiredCoinCount.value,
    });
  }
  return touchIdlePromptTexts.value[locale.value] || defaultIdlePrompt();
});
const showIdleVideo = computed(
  () =>
    view.value === "IDLE" &&
    !idleAwakeRequested.value &&
    idleVideoUrl.value &&
    !idleVideoFailed.value,
);
const statusCanvasMode = computed(() => {
  if (view.value === "STOPPED")
    return resultSucceeded.value ? "success" : "failure";
  return view.value.toLowerCase();
});

onMounted(async () => {
  touchMounted = true;
  removeCatalogListener = api?.onCatalogChanged?.(() => void refreshCatalog()) || null;
  playerAccessClockTimer = window.setInterval(() => {
    playerAccessClock.value = Date.now();
  }, 1000);
  document.addEventListener("visibilitychange", resumeIdleVideoWhenVisible);
  window.addEventListener("focus", resumeIdleVideoWhenVisible);
  window.addEventListener("keydown", handleCoinKeydown, true);
  removeStateListener = api?.onEngineState?.((state) => {
    stateCoordinator.applyBroadcast(state);
  });
  removePresentationListener =
    api?.onTouchPresentationMode?.((mode) => applyPresentationMode(mode)) ||
    null;
  removeSettingsListener =
    window.appSettings?.onChanged?.((settings) =>
      applyApplicationSettings(settings),
    ) || null;
  removeWristbandListener =
    api?.onWristbandScanned?.((payload) => handleWristbandScanned(payload)) ||
    null;
  await Promise.all([
    refreshState(),
    loadIdleVideo(),
    loadGameBackground(),
    loadPresentationMode(),
    loadApplicationSettings(),
  ]);
});

onUnmounted(() => {
  touchMounted = false;
  document.removeEventListener("visibilitychange", resumeIdleVideoWhenVisible);
  window.removeEventListener("focus", resumeIdleVideoWhenVisible);
  window.removeEventListener("keydown", handleCoinKeydown, true);
  removeStateListener?.();
  removePresentationListener?.();
  removeSettingsListener?.();
  removeWristbandListener?.();
  removeCatalogListener?.();
  clearTimeout(wristbandAdvanceTimer);
  clearTimeout(hardwareNoticeTimer);
  window.clearInterval(playerAccessClockTimer);
  stopIdlePromptAnimation();
  stopGameCountdown();
  stopPreparationStepTimeout();
});

watch(view, async (nextView) => {
  if (nextView === "IDLE") {
    idleAwakeRequested.value = false;
    wristbandRead.value = null;
    languagePanelOpen.value = false;
    startIdlePromptAnimation();
  } else {
    stopIdlePromptAnimation();
    languagePanelOpen.value = false;
  }
  if (nextView === "PREPARING") {
    await loadGames();
  }
});

async function refreshCatalog() {
  if (!touchMounted) return;
  const sessionId = preparation.value?.sessionId;
  const selectedBeforeRefresh = selectedGameId.value;
  // Wait for an older read, then fetch a catalog newer than this notification.
  if (gamesLoadPromise) await gamesLoadPromise;
  const refreshed = await loadGames();
  if (!refreshed || !touchMounted) return;
  if (queueGameId.value && !categorizedGames.value.some((game) => game.id === queueGameId.value)) {
    queueGameId.value = null;
  }
  if (view.value === "PREPARING" && sessionId === preparation.value?.sessionId
      && selectedBeforeRefresh === selectedGameId.value && selectedBeforeRefresh
      && !categorizedGames.value.some((game) => game.id === selectedBeforeRefresh)) {
    await cancelPreparation();
  }
}

watch(showIdleVideo, async (visible) => {
  if (!visible) return;
  await nextTick();
  playIdleVideo();
});

watch(
  [view, isGamePresentation, () => preparation.value?.sessionId || null],
  ([nextView, gameMode, sessionId]) => {
    if (!gameMode || !["PREPARING", "IDLE"].includes(nextView)
        || (sessionId && sessionId !== countdownHandoffSession.value)) {
      countdownHandoffSession.value = null;
      waitingForDevice.value = false;
    }
    if (nextView === "PREPARING" && gameMode && sessionId) {
      if (gameWizardSessionId !== sessionId) {
        resetGamePreparationWizard(sessionId);
      }
      return;
    }
    stopGameCountdown();
    if (nextView !== "PREPARING") {
      gameWizardSessionId = null;
    }
  },
  { immediate: true },
);

watch(
  [
    preparationStepTimeoutVisible,
    () => preparation.value?.sessionId || null,
    gamePreparationStep,
    touchPreparationTimeoutSeconds,
  ],
  ([visible, sessionId, step]) => {
    stopPreparationStepTimeout();
    if (visible && sessionId) {
      startPreparationStepTimeout(sessionId, step);
    }
  },
  { immediate: true },
);

function handlePreparationActivity() {
  if (preparationStepTimeoutVisible.value && preparation.value?.sessionId && !preparationStepTimeoutPending.value) {
    startPreparationStepTimeout(preparation.value.sessionId, gamePreparationStep.value);
  }
}

function startPreparationStepTimeout(sessionId, step) {
  stopPreparationStepTimeout();
  preparationStepSecondsRemaining.value =
    touchPreparationTimeoutSeconds.value;
  cancelPreparationStepTimeout = createTouchPreparationStepTimeout({
    seconds: touchPreparationTimeoutSeconds.value,
    onTick: (remaining) => {
      if (isCurrentPreparationStepTimeout(sessionId, step)) {
        preparationStepSecondsRemaining.value = remaining;
      }
    },
    onTimeout: () => {
      cancelPreparationStepTimeout = null;
      void handlePreparationStepTimeout(sessionId, step);
    },
  });
}

function stopPreparationStepTimeout() {
  cancelPreparationStepTimeout?.();
  cancelPreparationStepTimeout = null;
  window.clearTimeout(preparationStepTimeoutRetryTimer);
  preparationStepTimeoutRetryTimer = null;
  preparationStepTimeoutPending.value = false;
}

function isCurrentPreparationStepTimeout(sessionId, step) {
  return isTouchPreparationStepTimeoutCurrent(
    { sessionId, step },
    {
      presentationMode: presentationMode.value,
      runtimeView: view.value,
      sessionId: preparation.value?.sessionId,
      step: gamePreparationStep.value,
    },
  );
}

async function handlePreparationStepTimeout(sessionId, step) {
  if (!isCurrentPreparationStepTimeout(sessionId, step)) return;
  preparationStepSecondsRemaining.value = 0;
  if (busyAction.value) {
    window.clearTimeout(preparationStepTimeoutRetryTimer);
    preparationStepTimeoutRetryTimer = window.setTimeout(() => {
      preparationStepTimeoutRetryTimer = null;
      void handlePreparationStepTimeout(sessionId, step);
    }, 100);
    return;
  }
  if (preparationStepTimeoutPending.value) return;

  preparationStepTimeoutPending.value = true;
  busyAction.value = "preparation-step-timeout";
  errorMessage.value = "";
  try {
    await returnTouchRuntimeToIdle({
      api,
      engineState: view.value,
      preparationSessionId: sessionId,
      applyState: applyRuntimeState,
    });
  } catch (error) {
    const timeoutError = extractErrorMessage(
      error,
      t("touch.preparationStepTimeoutFailed"),
    );
    await refreshState();
    errorMessage.value = timeoutError;
  } finally {
    preparationStepTimeoutPending.value = false;
    if (busyAction.value === "preparation-step-timeout") {
      busyAction.value = "";
    }
  }
}

function playIdleVideo() {
  idleVideoElement.value?.play().catch(() => {
    // canplay will retry after the custom media protocol finishes loading.
  });
}

async function loadPresentationMode() {
  if (!api?.touchPresentationMode) return;
  try {
    applyPresentationMode(await api.touchPresentationMode());
  } catch (_error) {
    applyPresentationMode("debug");
  }
}

function applyPresentationMode(mode) {
  presentationMode.value = mode === "game" ? "game" : "debug";
  if (presentationMode.value !== "game") {
    closeExitKeypad();
  }
}

async function loadApplicationSettings() {
  let settings;
  try {
    settings = await window.appSettings?.get?.();
  } catch (_error) {
    settings = null;
  }
  if (!entrySettingsReady.value) applyApplicationSettings(settings);
}

function applyApplicationSettings(settings) {
  touchPreparationTimeoutSeconds.value = normalizeTouchPreparationTimeoutSeconds(settings?.touchPreparationTimeoutSeconds);
  touchReadyCountdownSeconds.value = normalizeTouchReadyCountdownSeconds(settings?.touchReadyCountdownSeconds);
  entryMethod.value =
    settings?.entryMethod === "wristband"
      ? "wristband"
      : settings?.entryMethod === "coin"
        ? "coin"
        : "touch";
  const coinCount = settings?.coinCount;
  requiredCoinCount.value = Number.isInteger(coinCount) && coinCount >= 1 && coinCount <= 999
    ? coinCount
    : 1;
  entrySettingsReady.value = true;
  const promptTexts =
    settings?.touchIdlePromptTexts &&
    typeof settings.touchIdlePromptTexts === "object"
      ? settings.touchIdlePromptTexts
      : typeof settings?.touchIdlePromptText === "string"
        ? { [locale.value]: settings.touchIdlePromptText }
        : {};
  touchIdlePromptTexts.value = { ...promptTexts };
  const fontSize = Number(settings?.touchIdlePromptFontSize);
  touchIdlePromptFontSize.value =
    Number.isInteger(fontSize) && fontSize >= 32 && fontSize <= 200
      ? fontSize
      : 72;
  if (!isWristbandEntry.value) {
    wristbandRead.value = null;
    clearTimeout(wristbandAdvanceTimer);
  }
}

function startIdlePromptAnimation() {
  stopIdlePromptAnimation();
  if (view.value !== "IDLE") return;
  idlePromptTimer = window.setInterval(() => {
    if (view.value !== "IDLE") {
      stopIdlePromptAnimation();
      return;
    }
    idlePromptFading.value = false;
    window.requestAnimationFrame(() => {
      if (view.value === "IDLE") idlePromptFading.value = true;
    });
  }, 3000);
}

function stopIdlePromptAnimation() {
  if (idlePromptTimer !== null) {
    window.clearInterval(idlePromptTimer);
    idlePromptTimer = null;
  }
  idlePromptFading.value = false;
}

function handleCoinKeydown(event) {
  if (!isCoinEntry.value || event.key.toLowerCase() !== "r" ||
      !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;

  event.preventDefault();
  if (event.repeat || event.isComposing || !canWakeFromIdle.value) return;
  if (waitingForCoins.value) receivedCoinCount.value += 1;
  if (!waitingForCoins.value) void wakeTouch();
}

function handleIdleKeydown(event) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    wakeTouch();
  }
}

function openLanguagePanel(event) {
  event?.stopPropagation();
  languagePanelOpen.value = true;
}

function closeLanguagePanel(event) {
  event?.stopPropagation?.();
  languagePanelOpen.value = false;
}

function resumeIdleVideoWhenVisible() {
  if (document.visibilityState === "visible" && showIdleVideo.value) {
    playIdleVideo();
  }
}

async function loadIdleVideo() {
  if (!mediaApi?.getPreviewUrl) {
    idleVideoFailed.value = true;
    return;
  }
  try {
    const result = await mediaApi.getPreviewUrl(TOUCH_IDLE_VIDEO_ASSET);
    idleVideoUrl.value = result?.url || result || "";
    idleVideoFailed.value = !idleVideoUrl.value;
  } catch (_error) {
    idleVideoFailed.value = true;
  }
}

async function loadGameBackground() {
  if (!mediaApi?.getPreviewUrl) return;
  try {
    const result = await mediaApi.getPreviewUrl(TOUCH_GAME_BACKGROUND_ASSET);
    gameBackgroundUrl.value = result?.url || result || "";
  } catch (_error) {
    gameBackgroundUrl.value = "";
  }
}

async function refreshState() {
  if (!api?.touchGameState) {
    loadingState.value = false;
    errorMessage.value = t("touch.apiUnavailable");
    return;
  }
  loadingState.value = true;
  errorMessage.value = "";
  try {
    await stateCoordinator.refresh();
  } catch (error) {
    errorMessage.value = extractErrorMessage(error, t("touch.stateReadFailed"));
  } finally {
    loadingState.value = false;
  }
}

function applyRuntimeState(value) {
  const next = normalizeRuntimeState(value);
  if (shouldIgnoreStalePreparationState(runtimeState.value, next)) {
    return;
  }
  runtimeState.value = next;
  const nextPreparation = next.preparation;
  if (
    nextPreparation &&
    syncedPreparationRevision !== nextPreparation.revision
  ) {
    syncedPreparationRevision = nextPreparation.revision;
    draft.userCount =
      nextPreparation.options.userCount ??
      selectedGame.value?.participants ??
      1;
    draft.startLevelIndex = nextPreparation.options.startLevelIndex;
    draft.stageFailurePolicy = nextPreparation.options.stageFailurePolicy;
  }
  if (!nextPreparation) {
    syncedPreparationRevision = null;
  }
}

watch(() => [view.value, preparation.value?.sessionId, gameDocument.value?.id, gamePreparationStep.value], () => {
  manualIntroVideo.value = '';
});

async function runAction(name, action, { refreshOnError = false } = {}) {
  if (busyAction.value) return null;
  busyAction.value = name;
  errorMessage.value = "";
  try {
    const result = await action();
    if (result?.data || result?.engineState) {
      applyRuntimeState(result?.data ?? result);
    }
    return result;
  } catch (error) {
    const actionError = localizedOperationError(error);
    if (refreshOnError) {
      await refreshState();
    }
    errorMessage.value = actionError;
    return null;
  } finally {
    busyAction.value = "";
  }
}

async function wakeTouch() {
  if (!canWakeFromIdle.value || waitingForCoins.value) return;
  idleAwakeRequested.value = true;
  const result = await runAction("wake", () => api.createPreparation(), {
    refreshOnError: isCoinEntry.value,
  });
  if (!result && view.value === "IDLE") {
    idleAwakeRequested.value = false;
  }
}

function handleWristbandScanned(payload) {
  if (queuePanelOpen.value && canCollectQueueEntry.value) {
    const scanned = String(payload?.wristbandId || "").trim();
    if (/^\d{1,32}$/.test(scanned)) queueUid.value = scanned;
    return;
  }
  if (
    !isWristbandEntry.value ||
    view.value !== "PREPARING" ||
    !preparation.value?.sessionId ||
    (isGamePresentation.value && gamePreparationStep.value !== "wristband") ||
    hasRequiredPlayers.value ||
    busyAction.value ||
    wristbandRead.value
  ) {
    return;
  }
  const wristbandId = String(payload?.wristbandId || "").trim();
  if (!wristbandId) return;
  wristbandRead.value = {
    wristbandId,
  };
  clearTimeout(wristbandAdvanceTimer);
  const sessionId = preparation.value.sessionId;
  // The reader already emits one event per UID + Enter. Submit immediately so
  // the access result is visible without requiring a second UI interaction.
  void createWristbandPreparation(sessionId, wristbandId);
}

async function openQueuePanel() {
  if (!canCollectQueueEntry.value) return;
  queueUid.value = "";
  queueGameId.value = categorizedGames.value.some((game) => game.id === runtimeState.value.gameId)
    ? runtimeState.value.gameId : null;
  queuePanelOpen.value = true;
  errorMessage.value = "";
  await refreshCatalog();
}

function closeQueuePanel() {
  if (queueSubmitting.value) return;
  queuePanelOpen.value = false;
  queueUid.value = "";
}

async function submitQueueEntry() {
  if (!api?.enqueueGame || !canCollectQueueEntry.value || !/^\d{1,32}$/.test(queueUid.value)) {
    errorMessage.value = "Please scan a valid wristband UID first.";
    return;
  }
  if (!queueGameId.value) {
    errorMessage.value = "Select a game for the waiting player.";
    return;
  }
  queueSubmitting.value = true;
  errorMessage.value = "";
  try {
    const result = await api.enqueueGame({
      wristbandUid: queueUid.value,
      gameId: queueGameId.value,
      gameName: games.value.find((game) => game.id === queueGameId.value)?.name || runtimeState.value.gameName,
      userCount: 1,
      startLevelIndex: 0,
      launchMethod: "wristband",
      runtimeMode: runtimeState.value.runtimeMode,
      idempotencyKey: `${queueGameId.value}:${queueUid.value}`,
    });
    applyRuntimeState(result?.data ?? result);
    queuePanelOpen.value = false;
    queueUid.value = "";
  } catch (error) {
    errorMessage.value = localizedOperationError(error);
  } finally {
    queueSubmitting.value = false;
  }
}

async function cancelQueuedItem(itemId) {
  if (!api?.cancelQueuedGame || !itemId) return;
  const result = await runAction("queue-cancel", () => api.cancelQueuedGame(itemId), { refreshOnError: true });
  if (result) applyRuntimeState(result?.data ?? result);
}

async function createWristbandPreparation(sessionId, wristbandId) {
  if (
    !api?.createWristbandPreparation ||
    view.value !== "PREPARING" ||
    preparation.value?.sessionId !== sessionId ||
    hasRequiredPlayers.value
  ) return;
  const result = await runAction(
    "wristband",
    () => api.createWristbandPreparation(sessionId, wristbandId),
    { refreshOnError: true },
  );
  wristbandRead.value = null;
  if (result && isGamePresentation.value && view.value === 'PREPARING'
      && preparation.value?.sessionId === sessionId
      && gamePreparationStep.value === 'wristband' && hasRequiredPlayers.value) {
    showGameSelection();
  }
}

function localizedOperationError(error) {
  const messageKey = wristbandErrorMessageKey(error);
  return messageKey
    ? t(messageKey)
    : extractErrorMessage(error, t("common.operationFailed"));
}

function formatRemainingTime(value) {
  if (value === null || value === undefined) return "--:--";
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function formatAccessExpiry(value) {
  const expiry = new Date(String(value || ""));
  if (!Number.isFinite(expiry.getTime())) return "--";
  return new Intl.DateTimeFormat(locale.value, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(expiry);
}

function loadGames() {
  if (gamesLoadPromise) return gamesLoadPromise;
  gamesLoadPromise = fetchGames().finally(() => { gamesLoadPromise = null; });
  return gamesLoadPromise;
}

async function fetchGames() {
  if (!api?.listGames) return false;
  loadingGames.value = true;
  catalogRefreshError.value = false;
  errorMessage.value = "";
  gameInitializationWarning.value = "";
  try {
    const result = await loadSupportedGames(api);
    games.value = result.games;
    if (result.initializationError) {
      gameInitializationWarning.value = t("games.seedWarning", {
        message: extractErrorMessage(
          result.initializationError,
          t("games.seedFailed"),
        ),
      });
    }
    if (!games.value.length && result.initializationError) {
      errorMessage.value = gameInitializationWarning.value;
      gameInitializationWarning.value = "";
    }
    await loadCoverUrls(games.value);
    await loadCategories();
    const currentGameIndex = categoryGames.value.findIndex(
      (game) => game.id === selectedGameId.value,
    );
    gameCarouselIndex.value = currentGameIndex >= 0 ? currentGameIndex : 0;
    return true;
  } catch (error) {
    errorMessage.value = extractErrorMessage(error, t("touch.gamesLoadFailed"));
    catalogRefreshError.value = true;
    return false;
  } finally {
    loadingGames.value = false;
  }
}

async function loadCoverUrls(items) {
  if (!mediaApi?.getPreviewUrl) return;
  const entries = await Promise.all(
    items.map(async (game) => {
      if (!game.cover) return [game.id, ""];
      try {
        const result = await mediaApi.getPreviewUrl(game.cover);
        return [game.id, result?.url || result || ""];
      } catch (_error) {
        return [game.id, ""];
      }
    }),
  );
  coverUrls.value = Object.fromEntries(entries);
}

async function loadCategories() {
  if (!api?.listGameCategories) return;
  categoryError.value = '';
  try {
    const result = normalizeGameCategoryList(await api.listGameCategories());
    const covers = await Promise.all(result.map(async category => {
      try {
        const preview = category.cover && await mediaApi?.getPreviewUrl?.(category.cover);
        return [category.id, preview?.url || preview || ''];
      } catch { return [category.id, '']; }
    }));
    categories.value = result;
    categoryCoverUrls.value = Object.fromEntries(covers);
    if (!touchCategories.value.some(category => category.id === selectedCategoryId.value && category.gameIds.length)) {
      const current = categorizedGames.value.find(game => game.id === selectedGameId.value);
      selectedCategoryId.value = result.find(category => String(category.id) === current?.firstCatalog)?.id
        ?? touchCategories.value.find(category => category.gameIds.length)?.id ?? null;
    }
  } catch (error) {
    categoryError.value = extractErrorMessage(error, t('gameCategories.loadFailed'));
  }
}

function selectTouchCategory(category) {
  if (busyAction.value) return;
  selectedCategoryId.value = category.id;
  gameCarouselIndex.value = 0;
  gamePreparationStep.value = 'game';
}

async function chooseGame(game) {
  const sessionId = preparation.value?.sessionId;
  if (!sessionId || !game?.id) return;
  const result = await runAction(
    "select-game",
    () => api.selectPreparationGame(sessionId, game.id),
    { refreshOnError: true },
  );
  if (result) {
    draft.userCount =
      runtimeState.value.preparation?.options.userCount ??
      game.participants ??
      1;
  }
}

function resetGamePreparationWizard(sessionId) {
  stopGameCountdown();
  gameWizardSessionId = sessionId;
  gamePreparationStep.value = "players";
  gameDocument.value = null;
  rankPlayerColors.value = [];
  rankColorGameId = null;
  draft.userCount = normalizeTouchPlayerCount(
    preparation.value?.options?.userCount,
    1,
  );
  draft.startLevelIndex = Math.max(
    0,
    Math.floor(Number(preparation.value?.options?.startLevelIndex) || 0),
  );
  const currentGameIndex = categoryGames.value.findIndex(
    (game) => game.id === selectedGameId.value,
  );
  gameCarouselIndex.value = currentGameIndex >= 0 ? currentGameIndex : 0;
}

async function selectPlayerCount(count) {
  if (busyAction.value || !canChangePlayerCount.value) return;
  const sessionId = preparation.value?.sessionId;
  draft.userCount = normalizeTouchPlayerCount(count, draft.userCount);
  gameCarouselIndex.value = 0;
  if (!touchCategories.value.some(category => category.id === selectedCategoryId.value && category.gameIds.length)) {
    selectedCategoryId.value = touchCategories.value.find(category => category.gameIds.length)?.id ?? null;
  }
  const saved = await syncPlayerCount();
  if (isGamePresentation.value && view.value === 'PREPARING'
      && preparation.value?.sessionId === sessionId && gamePreparationStep.value === 'players') {
    if (isWristbandEntry.value && !saved) return;
    gamePreparationStep.value = isWristbandEntry.value && !hasRequiredPlayers.value ? 'wristband' : 'game';
  }
}

function openPlayerCountDialog() {
  customPlayerCount.value = Math.max(7, draft.userCount);
  playerCountDialog.value.showModal();
}

function confirmPlayerCount() {
  playerCountDialog.value.close();
  void selectPlayerCount(customPlayerCount.value);
}

async function syncPlayerCount(event) {
  if (
    !isWristbandEntry.value ||
    !canChangePlayerCount.value ||
    !preparation.value?.sessionId ||
    busyAction.value
  ) return;
  const sessionId = preparation.value.sessionId;
  const result = await runAction(
    "player-count",
    () => api.updatePreparation(sessionId, {
      userCount: normalizeTouchPlayerCount(draft.userCount, 1),
      launchMethod: "wristband",
      runtimeMode: runtimeState.value.runtimeMode,
    }),
    { refreshOnError: true },
  );
  event?.target?.blur?.();
  return result;
}

function blurNumericInput(event) {
  event?.target?.blur?.();
}

function showGameSelection() {
  if (
    normalizeTouchPlayerCount(draft.userCount) !== draft.userCount ||
    !hasRequiredPlayers.value
  ) return;
  gamePreparationStep.value = "game";
}

function moveGameCarousel(offset) {
  if (!categoryGames.value.length || busyAction.value) return;
  gameCarouselIndex.value = moveTouchCarousel(
    gameCarouselIndex.value,
    offset,
    categoryGames.value.length,
  );
}

function selectCarouselSlot(slot) {
  if (suppressCarouselClick || !slot) return;
  if (slot.offset === 0) { void showLevelSelection(); return; }
  moveGameCarousel(slot.offset);
}

function handleCarouselPointerDown(event) {
  if (busyAction.value || event.button !== 0) return;
  carouselGesture.pointerId = event.pointerId;
  carouselGesture.startX = event.clientX;
  carouselGesture.moved = false;
}

function handleCarouselPointerMove(event) {
  if (carouselGesture.pointerId !== event.pointerId) return;
  if (Math.abs(event.clientX - carouselGesture.startX) >= 12) {
    carouselGesture.moved = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
}

function handleCarouselPointerUp(event) {
  if (carouselGesture.pointerId !== event.pointerId) return;
  const distance = event.clientX - carouselGesture.startX;
  event.currentTarget.releasePointerCapture?.(event.pointerId);
  carouselGesture.pointerId = null;
  if (carouselGesture.moved && Math.abs(distance) >= 48) {
    moveGameCarousel(distance < 0 ? 1 : -1);
    suppressCarouselClick = true;
    window.requestAnimationFrame(() => {
      suppressCarouselClick = false;
    });
  }
  carouselGesture.moved = false;
}

async function showLevelSelection() {
  const game = carouselGame.value;
  const sessionId = preparation.value?.sessionId;
  if (!game || !sessionId || busyAction.value) return;
  const selectedPlayers = normalizeTouchPlayerCount(draft.userCount, 1);
  if (!supportsPlayerCount(game, selectedPlayers)) return;
  busyAction.value = "wizard-game";
  errorMessage.value = "";
  try {
    const selection = await api.selectPreparationGame(sessionId, game.id);
    applyRuntimeState(selection?.data ?? selection);
    draft.userCount = selectedPlayers;
    const detail = game.type === "rank"
      ? rankTouchDocument((await api.getRankGameEditor(game.id))?.data)
      : await api.getGameEditor(game.id);
    const normalized = normalizeTouchGameDocument(detail, game);
    if (!normalized.levels.length) {
      throw new Error(t("touch.noSelectableLevels"));
    }
    gameDocument.value = normalized;
    draft.startLevelIndex = Math.min(
          Math.max(0, Math.floor(Number(draft.startLevelIndex) || 0)),
          normalized.levels.length - 1,
        );
    if (game.type === 'rank') {
      if (rankColorGameId !== game.id || rankPlayerColors.value.length !== selectedPlayers) {
        const pool = [...new Set((normalized.palette || []).map(color => String(color).toUpperCase()))];
        rankPlayerColors.value = Array.from({length:selectedPlayers}, (_, index) => pool[index] || '');
        rankColorGameId = game.id;
      }
      gamePreparationStep.value = 'colors';
    } else {
      rankPlayerColors.value = [];
      rankColorGameId = null;
      gamePreparationStep.value = 'level';
    }
  } catch (error) {
    errorMessage.value = extractErrorMessage(
      error,
      t("touch.gameDetailsLoadFailed"),
    );
    await refreshState();
  } finally {
    busyAction.value = "";
  }
}

function rankTouchDocument(game) {
  return {
    id: game.id,
    name: game.displayName || game.name,
    description: game.description || "",
    commonConfig: game.commonConfig,
    globalTimeLimit: Boolean(game.globalTimeLimit),
    globalTimeLimitValue: game.globalTimeLimitValue,
    palette: game.palette,
    levels: (game.levels || []).map((level) => ({
      label: level.label,
      option: {
        playIntroVideo: level.playIntroVideo,
        timeLimit: true,
        timeLimitMode: "CYCLE_SECONDS",
        timeLimitValue: level.durationSeconds,
        lifeLimitMode: "UNLIMITED",
      },
    })),
  };
}

function selectWizardLevel(index) {
  const normalized = Math.floor(Number(index));
  if (normalized < 0 || normalized >= gameLevels.value.length) return;
  draft.startLevelIndex = normalized;
}

function returnToPreviousGameStep() {
  stopGameCountdown();
  if (gamePreparationStep.value === "countdown") {
    gamePreparationStep.value = "level";
  } else if (gamePreparationStep.value === "level") {
    gamePreparationStep.value = isRankPreparation.value ? 'colors' : 'game';
  } else if (gamePreparationStep.value === 'colors') {
    gamePreparationStep.value = "game";
  } else if (gamePreparationStep.value === "game") {
    if (isWristbandEntry.value && playerAccesses.value.length) {
      void restartPlayerSelection();
    } else {
      gamePreparationStep.value = 'players';
    }
  } else if (gamePreparationStep.value === 'wristband') {
    void restartPlayerSelection();
  }
}

async function restartPlayerSelection() {
  const sessionId = preparation.value?.sessionId;
  if (!sessionId) return;
  const canceled = await runAction('cancel', () => api.cancelPreparation(sessionId), {refreshOnError:true});
  if (canceled && view.value === 'IDLE') await wakeTouch();
}

function startGameCountdown() {
  const sessionId = preparation.value?.sessionId;
  if (
    !sessionId ||
    !selectedGameId.value ||
    !selectedWizardLevel.value ||
    !canConfirm.value ||
    busyAction.value
  ) {
    return;
  }
  if (isRankPreparation.value && !rankColorsValid.value) {
    gamePreparationStep.value = 'colors';
    return;
  }
  stopGameCountdown();
  gamePreparationStep.value = "countdown";
  cancelGameCountdown = createTouchCountdown({
    seconds: touchReadyCountdownSeconds.value,
    onTick: (remaining) => {
      countdownValue.value = remaining;
    },
    onComplete: () => {
      cancelGameCountdown = null;
      void finishGameCountdown(sessionId);
    },
  });
}

function stopGameCountdown() {
  cancelGameCountdown?.();
  cancelGameCountdown = null;
  countdownValue.value = touchReadyCountdownSeconds.value;
}

async function finishGameCountdown(sessionId) {
  if (
    view.value !== "PREPARING" ||
    preparation.value?.sessionId !== sessionId ||
    gamePreparationStep.value !== "countdown"
  ) {
    return;
  }
  countdownHandoffSession.value = sessionId;
  await confirmPreparation();
}

function levelTimeText(level) {
  const option = level?.option || {};
  if (gameDocument.value?.globalTimeLimit) {
    return t('touch.secondsCount', {value: gameDocument.value.globalTimeLimitValue || 0});
  }
  if (option.timeLimitMode === "CYCLE_COUNT") {
    return t("touch.cycleCount", { value: option.timeLimitValue || 0 });
  }
  if (option.timeLimitMode === "CYCLE_SECONDS") {
    return t("touch.secondsCount", { value: option.timeLimitValue || 0 });
  }
  return t("touch.unlimited");
}

function levelLifeText(level) {
  if (gameDocument.value?.globalLifeLimit) return String(gameDocument.value.globalLifeLimitValue || 0);
  const option = level?.option || {};
  return option.lifeLimitMode === "LIMITED"
    ? String(option.lifeLimitValue || 0)
    : t("touch.unlimited");
}

function preparationPatch() {
  return {
    userCount: Math.max(1, Math.floor(Number(draft.userCount) || 1)),
    startLevelIndex: Math.max(0, Math.floor(Number(draft.startLevelIndex) || 0)),
    stageFailurePolicy:
      draft.stageFailurePolicy === "RETRY" ? "RETRY" : "END_GAME",
    launchMethod: preparation.value?.options.launchMethod || "touch",
    runtimeMode: runtimeState.value.runtimeMode,
    ...(isRankPreparation.value && rankPlayerColors.value.length ? { playerColors: [...rankPlayerColors.value] } : {}),
  };
}

async function savePreparation() {
  const sessionId = preparation.value?.sessionId;
  if (!sessionId || !selectedGameId.value) return null;
  return runAction(
    "save-config",
    () => api.updatePreparation(sessionId, preparationPatch()),
    { refreshOnError: true },
  );
}

async function confirmPreparation() {
  const sessionId = preparation.value?.sessionId;
  if (!sessionId || !selectedGameId.value || busyAction.value) return;
  busyAction.value = "confirm";
  errorMessage.value = "";
  waitingForDevice.value = false;
  try {
    await confirmTouchPreparationTransaction({
      api,
      sessionId,
      patch: preparationPatch(),
      applyState: applyRuntimeState,
      recover: async (error) => {
        const hardwareFailure = /\b(?:ELC408_[A-Z0-9_]+|SEARCH_NO_CONTROLLERS|SDK_NOT_ENABLED)\b/i
          .test(String(error?.message || error));
        await refreshState();
        if (!isGamePresentation.value) {
          errorMessage.value = hardwareFailure ? t("touch.deviceNotConnected") : localizedOperationError(error);
          return;
        }
        if (hardwareFailure) {
          // A refresh may have replaced the session or already reached RUNNING.
          if (countdownHandoffSession.value !== sessionId) return;
          errorMessage.value = t("touch.deviceNotConnected");
          waitingForDevice.value = true;
          await showHardwareNotice();
          return;
        }
        errorMessage.value = t(wristbandErrorMessageKey(error) || "common.operationFailed");
        if (countdownHandoffSession.value === sessionId) {
          countdownHandoffSession.value = null;
          gamePreparationStep.value = "level";
        }
      },
    });
  } catch (_error) {
    // Recovery is part of the transaction helper so all failure points refresh
    // the authoritative state before the action becomes available again.
  } finally {
    busyAction.value = "";
  }
}

async function cancelPreparation() {
  const sessionId = preparation.value?.sessionId;
  if (!sessionId) return;
  await runAction("cancel", () => api.cancelPreparation(sessionId), {
    refreshOnError: true,
  });
}

async function returnToIdle() {
  await runAction("idle", () => api.startSystemIdle());
}

async function stopGame() {
  const targetGameId = runtimeState.value.gameId;
  const targetSessionId = runtimeState.value.sessionId;
  if (!await confirmAction(t("touch.stopConfirm"))) return;
  if (!isConfirmationCurrent() || runtimeState.value.gameId !== targetGameId || runtimeState.value.sessionId !== targetSessionId) return;
  await runAction("stop", () => api.stopTouchGame());
}

function openExitKeypad(event) {
  if (!isGamePresentation.value || exitKeypadOpen.value) return;
  if (event?.pointerType === "mouse" && event.button !== 0) return;
  exitCode.value = "";
  exitError.value = "";
  exitKeypadOpen.value = true;
}

function closeExitKeypad() {
  exitKeypadOpen.value = false;
  exitCode.value = "";
  exitError.value = "";
}

function appendExitDigit(digit) {
  if (exitCode.value.length >= 12) return;
  exitCode.value += String(digit);
  exitError.value = "";
}

function removeExitDigit() {
  exitCode.value = exitCode.value.slice(0, -1);
  exitError.value = "";
}

async function confirmExitFullScreen() {
  if (!api?.exitTouchFullScreen) {
    exitError.value = t("touch.exitApiUnavailable");
    return;
  }
  try {
    const result = await api.exitTouchFullScreen(exitCode.value);
    if (result?.success) {
      closeExitKeypad();
      return;
    }
    exitCode.value = "";
    exitError.value = t("touch.exitCodeIncorrect");
  } catch (error) {
    exitError.value = extractErrorMessage(error, t("common.operationFailed"));
  }
}

function handleReturnIdleEdgeTap(event) {
  if (returnIdleDialogOpen.value || returnIdleBusy.value) return;
  if (event?.pointerType === "mouse" && event.button !== 0) return;
  const edgeWidth = Math.min(64, Math.max(28, window.innerWidth * 0.04));
  if (!Number.isFinite(event?.clientX) || event.clientX < window.innerWidth - edgeWidth) {
    lastReturnIdleEdgeTapAt = 0;
    return;
  }
  const currentTapAt = Number(event?.timeStamp) || Date.now();
  const isDoubleTap =
    lastReturnIdleEdgeTapAt > 0 &&
    currentTapAt - lastReturnIdleEdgeTapAt <= 450;
  lastReturnIdleEdgeTapAt = isDoubleTap ? 0 : currentTapAt;
  if (!isDoubleTap) return;
  event?.preventDefault();
  closeExitKeypad();
  closeLanguagePanel();
  returnIdleError.value = "";
  returnIdleDialogOpen.value = true;
}

function closeReturnIdleDialog() {
  if (returnIdleBusy.value) return;
  returnIdleDialogOpen.value = false;
  returnIdleError.value = "";
  lastReturnIdleEdgeTapAt = 0;
}

async function confirmReturnToIdle() {
  if (returnIdleBusy.value || !api?.startSystemIdle) return;
  returnIdleBusy.value = true;
  returnIdleError.value = "";
  stopGameCountdown();
  try {
    await returnTouchRuntimeToIdle({
      api,
      engineState: view.value,
      preparationSessionId: preparation.value?.sessionId,
      applyState: applyRuntimeState,
    });
    countdownHandoffSession.value = null;
    waitingForDevice.value = false;
    errorMessage.value = "";
    closeHardwareNotice();
    returnIdleDialogOpen.value = false;
  } catch (error) {
    returnIdleError.value = extractErrorMessage(
      error,
      t("touch.returnIdleFailed"),
    );
  } finally {
    returnIdleBusy.value = false;
  }
}
</script>

<template>
  <main
    class="touch-shell"
    data-testid="game-touch"
    :class="{ 'touch-game-presentation': isGamePresentation }"
    :data-state="view"
    :data-preparation-step="gamePreparationStep"
    @pointerup.capture="handleReturnIdleEdgeTap($event)"
    @click.capture="handlePreparationActivity"
  >
    <TouchMatrixCanvas
      v-if="view !== 'PREPARING' && (view !== 'IDLE' || idleVideoFailed)"
      :mode="statusCanvasMode"
    />

    <div
      v-if="
        isGamePresentation &&
        ['STARTING', 'RUNNING', 'SETTLING', 'STOPPED'].includes(view)
      "
      class="touch-game-motion"
      aria-hidden="true"
    >
      <span></span>
      <span></span>
      <span></span>
    </div>

    <video
      v-if="showIdleVideo"
      ref="idleVideoElement"
      class="touch-idle-video"
      :src="idleVideoUrl"
      autoplay
      loop
      muted
      playsinline
      aria-hidden="true"
      @canplay="playIdleVideo"
      @error="idleVideoFailed = true"
    ></video>

    <section
      v-if="loadingState && !showGameWaiting"
      class="touch-center touch-status-panel"
      aria-live="polite"
    >
      <span class="touch-kicker">LED GAME TOUCH</span>
      <h1>{{ t("touch.connecting") }}</h1>
    </section>

    <div
      v-else-if="view === 'IDLE' && !showGameWaiting"
      class="touch-idle-action"
      data-testid="game-touch-idle"
      :aria-disabled="waitingForCoins ? undefined : !canWakeFromIdle"
      :role="waitingForCoins ? undefined : 'button'"
      :tabindex="waitingForCoins ? undefined : 0"
      @click="wakeTouch"
      @keydown="handleIdleKeydown"
    >
      <IdlePromptDisplay
        :text="idlePrompt"
        :font-size="touchIdlePromptFontSize"
        :fading="idlePromptFading"
        @animation-end="idlePromptFading = false"
      />
      <button
        class="touch-language-trigger"
        type="button"
        @click="openLanguagePanel"
      >
        {{ t("touch.languageSelection") }}
      </button>
    </div>

    <section
      v-else-if="view === 'PREPARING' && isGamePresentation && !showGameWaiting"
      class="touch-game-wizard touch-game-background"
      :style="gameBackgroundStyle"
    >
      <div
        v-if="preparationStepTimeoutVisible"
        class="touch-preparation-step-timeout"
        data-testid="game-preparation-step-timeout"
        :data-step="gamePreparationStep"
        aria-live="polite"
      >
        <strong>{{ preparationStepSecondsRemaining }}</strong>
        <small>{{ t("touch.preparationStepTimeoutUnit") }}</small>
      </div>
      <button
        v-if="gamePreparationStep !== 'countdown'"
        class="touch-wizard-cancel"
        type="button"
        :disabled="Boolean(busyAction)"
        @click="cancelPreparation"
      >
        {{ t("touch.returnIdle") }}
      </button>

      <div
        v-if="gamePreparationStep === 'players'"
        class="touch-wizard-screen touch-player-step"
      >
        <header class="touch-wizard-heading">
          <span>{{ t("touch.playerSetup") }}</span>
          <h1>{{ t("touch.selectPlayerCount") }}</h1>
          <i aria-hidden="true"></i>
        </header>

        <div class="touch-player-grid" :aria-label="t('touch.selectPlayerCount')">
          <button
            v-for="(count, index) in TOUCH_PLAYER_COUNTS"
            :key="count"
            :data-testid="`game-player-count-${count}`"
            class="touch-player-option"
            :class="{ selected: draft.userCount === count }"
            type="button"
            :aria-pressed="draft.userCount === count"
            :disabled="Boolean(busyAction) || !canChangePlayerCount"
            @click="selectPlayerCount(count)"
          >
            <img :src="TOUCH_PLAYER_ASSETS[index]" :alt="`${count}P`" />
            <strong>{{ count }}P</strong>
          </button>
          <button class="touch-player-option" type="button" data-testid="game-player-count-more"
            :class="{ selected: draft.userCount > 6 }" :aria-pressed="draft.userCount > 6"
            :disabled="Boolean(busyAction) || !canChangePlayerCount" @click="openPlayerCountDialog">
            <img :src="playerMore" alt="" />
            <strong>{{ t('touch.morePlayers') }}</strong>
          </button>
        </div>
        <dialog ref="playerCountDialog" class="touch-return-idle-dialog touch-player-count-dialog"
          :aria-label="t('touch.selectPlayerCount')" data-testid="game-player-count-dialog">
          <form @submit.prevent="confirmPlayerCount">
            <h2>{{ t('touch.selectPlayerCount') }}</h2>
            <div class="touch-count-stepper">
              <button type="button" :aria-label="t('touch.fewerPlayers')" :disabled="customPlayerCount <= 1"
                @click="customPlayerCount--">−</button>
              <output aria-live="polite">{{ customPlayerCount }}</output>
              <button type="button" :aria-label="t('touch.addPlayer')" :disabled="customPlayerCount >= MAX_PLAYER_COUNT"
                @click="customPlayerCount++">+</button>
            </div>
            <div class="touch-return-idle-actions">
              <button type="button" @click="playerCountDialog.close()">{{ t('common.cancel') }}</button>
              <button type="submit" class="confirm" autofocus>{{ t('common.confirm') }}</button>
            </div>
          </form>
        </dialog>

      </div>

      <div v-else-if="gamePreparationStep === 'wristband'" class="touch-wizard-screen touch-scan-step">
        <div class="touch-scan-frame" data-testid="game-wristband-prompt" aria-live="polite">
          <svg class="touch-scan-border" viewBox="0 0 1200 500" preserveAspectRatio="none" aria-hidden="true">
            <path d="M15 75 L60 18 300 50 340 83 860 83 900 50 1140 18 1185 75 1185 415 1140 480 900 450 865 417 335 417 300 450 60 480 15 415 Z" />
            <path d="M35 85 L70 40 290 70 330 103 870 103 910 70 1130 40 1165 85 1165 405 1130 460 910 430 875 397 325 397 290 430 70 460 35 405 Z" />
            <path d="M55 95 L82 62 282 88 322 120 878 120 918 88 1118 62 1145 95 1145 395 1118 440 918 412 883 379 317 379 282 412 82 440 55 395 Z" />
          </svg>
          <div class="touch-scan-core" aria-hidden="true"><i></i><i></i><i></i></div>
          <h1>{{ busyAction === 'wristband' ? t('touch.validatingWristband') : t('touch.waitForPlayerScan') }}</h1>
          <p v-if="requiredPlayerCount > 1">{{ playerAccesses.length }}/{{ requiredPlayerCount }}</p>
        </div>
        <div class="touch-scan-players" data-testid="game-player-access" :data-player-progress="`${playerAccesses.length}/${requiredPlayerCount}`" aria-live="polite">
          <div v-for="slot in visibleWristbandSlots" :key="slot" class="touch-scan-player"
            :class="{accepted:playerAccesses[slot-1]}" :data-testid="`game-player-slot-${slot}`">
            <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" /><circle cx="50" cy="32" r="18" /><path d="M21 87 V76 Q21 59 38 59 H62 Q79 59 79 76 V87" /></svg>
            <strong>{{ playerAccesses[slot-1]?.member.name || playerAccesses[slot-1]?.member.phone || '--' }}</strong>
            <small v-if="requiredPlayerCount > 1">{{ slot }}P</small>
          </div>
        </div>
        <button class="touch-scan-back" type="button" :disabled="Boolean(busyAction)" @click="returnToPreviousGameStep">{{ t('touch.previousStep') }}</button>
      </div>

      <div
        v-else-if="gamePreparationStep === 'game'"
        class="touch-wizard-screen touch-game-step touch-catalog-layout"
      >
        <TouchCategoryRail :categories="touchCategories" :cover-urls="categoryCoverUrls" :selected-id="selectedCategoryId" :disabled="Boolean(busyAction)" @select="selectTouchCategory" />
        <div class="touch-catalog-panel touch-game-panel">
        <header class="touch-wizard-heading"><h1>{{ carouselGame?.displayName || carouselGame?.name || t('touch.selectGameTitle') }}</h1></header>
        <p v-if="categoryError" class="touch-category-error" data-testid="game-category-error">{{ categoryError }} <button data-testid="game-category-retry" type="button" @click="loadCategories">{{ t('touch.reload') }}</button></p>

        <p
          v-if="gameInitializationWarning"
          class="touch-wizard-warning"
          role="status"
        >
          {{ gameInitializationWarning }}
        </p>
        <div v-if="loadingGames" class="touch-wizard-empty">
          {{ t("touch.loadingGames") }}...
        </div>
        <div v-else-if="!categoryGames.length" class="touch-wizard-empty">
          <strong>{{ t("touch.noGames") }}</strong>
          <button type="button" @click="loadGames">{{ t("touch.reload") }}</button>
        </div>
        <div v-else class="touch-carousel-shell">
          <button
            data-testid="game-carousel-previous"
            class="touch-carousel-arrow previous"
            type="button"
            :aria-label="t('touch.previousGame')"
            @click="moveGameCarousel(-1)"
          >
            ‹
          </button>
          <div
            data-testid="game-carousel"
            :data-selected-game-id="carouselGame?.id ?? ''"
            class="touch-game-carousel"
            tabindex="0"
            :aria-label="t('touch.selectGameTitle')"
            @pointerdown="handleCarouselPointerDown"
            @pointermove="handleCarouselPointerMove"
            @pointerup="handleCarouselPointerUp"
            @pointercancel="handleCarouselPointerUp"
            @keydown.left.prevent="moveGameCarousel(-1)"
            @keydown.right.prevent="moveGameCarousel(1)"
          >
            <button
              v-for="slot in carouselSlots"
              :key="slot.key"
              :data-testid="`game-carousel-${slot.item.id}`"
              :data-carousel-offset="slot.offset"
              class="touch-carousel-card"
              :class="{
                current: slot.offset === 0,
                previous: slot.offset < 0,
                next: slot.offset > 0,
              }"
              type="button"
              :disabled="Boolean(busyAction)"
              :aria-pressed="slot.offset === 0"
              @click="selectCarouselSlot(slot)"
            >
              <img
                v-if="coverUrls[slot.item.id]"
                :src="coverUrls[slot.item.id]"
                :alt="slot.item.displayName || slot.item.name"
                draggable="false"
              />
              <span v-else class="touch-carousel-fallback">
                {{ (slot.item.displayName || slot.item.name).slice(0, 1) }}
              </span>
              <strong>{{ slot.item.displayName || slot.item.name }}</strong>
            </button>
          </div>
          <button
            data-testid="game-carousel-next"
            class="touch-carousel-arrow next"
            type="button"
            :aria-label="t('touch.nextGame')"
            @click="moveGameCarousel(1)"
          >
            ›
          </button>
        </div>

        <div class="touch-wizard-actions">
          <button
            class="touch-wizard-back"
            type="button"
            :disabled="Boolean(busyAction)"
            @click="returnToPreviousGameStep"
          >
            {{ t("touch.previousStep") }}
          </button>
          <button
            class="touch-wizard-next"
            data-testid="game-game-next"
            type="button"
            :disabled="!carouselGame || Boolean(busyAction)"
            @click="showLevelSelection"
          >
            {{ busyAction === "wizard-game" ? t("touch.loadingGame") : t("touch.nextStep") }}
          </button>
        </div>
        </div>
      </div>

      <div v-else-if="gamePreparationStep === 'colors'" class="touch-wizard-screen touch-rank-color-step" data-testid="rank-color-step">
        <header class="touch-wizard-heading"><h1>{{ t('rank.playerColors') }}</h1></header>
        <div class="touch-rank-color-players" data-testid="rank-player-colors">
          <div v-for="(color,index) in rankPlayerColors" :key="index" class="touch-rank-color-player" :data-testid="`rank-color-player-${index+1}`">
            <strong>{{ index + 1 }}P <template v-if="isWristbandEntry">{{ playerAccesses[index]?.member.id }}（{{ playerAccesses[index]?.member.name }}）</template></strong>
            <span class="touch-rank-color-preview" :style="{backgroundColor:color || 'transparent'}" :aria-label="`${index+1}P ${color}`"></span>
            <div class="touch-rank-color-options">
              <button v-for="choice in rankColorOptions" :key="choice" type="button" :style="{backgroundColor:choice}"
                :aria-label="`${index+1}P ${choice}`" :aria-pressed="color===choice" :title="choice"
                :disabled="Boolean(busyAction) || rankColorUnavailable(index,choice)" @click="selectRankPlayerColor(index,choice)"></button>
            </div>
          </div>
        </div>
        <div class="touch-wizard-actions">
          <button class="touch-wizard-back" type="button" :disabled="Boolean(busyAction)" @click="returnToPreviousGameStep">{{ t('touch.previousStep') }}</button>
          <button class="touch-wizard-next" data-testid="rank-colors-next" type="button" :disabled="!rankColorsValid || Boolean(busyAction)" @click="confirmRankPlayerColors">{{ t('touch.nextStep') }}</button>
        </div>
      </div>

      <div
        v-else-if="gamePreparationStep === 'level'"
        class="touch-wizard-screen touch-level-step touch-catalog-layout"
      >
        <TouchCategoryRail :categories="touchCategories" :cover-urls="categoryCoverUrls" :selected-id="selectedCategoryId" :disabled="Boolean(busyAction)" @select="selectTouchCategory" />
        <div class="touch-catalog-panel touch-level-panel">
        <div class="touch-game-description">
          <strong>{{ t("touch.gameDescription") }} <span>{{ gameDocument?.name || selectedGame?.displayName || selectedGame?.name }}</span></strong>
          <p>{{ gameDocument?.description || t("touch.noGameDescription") }}</p>
          <button v-if="gameDocument?.playIntroVideo" type="button" class="touch-intro-button"
            :disabled="Boolean(busyAction)" data-testid="game-intro-open"
            @click="openIntroVideo(gameDocument.playIntroVideo)">{{ t('gameIntro.gameplayIntro') }}</button>
        </div>

        <div class="touch-level-summary">
          <div>
            <span>{{ t("touch.gameDuration") }}</span>
            <strong>{{ levelTimeText(selectedWizardLevel) }}</strong>
          </div>
          <div>
            <span>{{ t("touch.lifeValue") }}</span>
            <strong>{{ levelLifeText(selectedWizardLevel) }}</strong>
          </div>
        </div>

        <section class="touch-level-picker" :aria-label="t('touch.selectLevelTitle')">
          <h2>{{ t("touch.selectLevelTitle") }}</h2>
          <div class="touch-level-grid">
            <div v-for="level in gameLevels" :key="level.index" class="touch-level-choice">
            <button
              :data-testid="`game-level-${level.index}`"
              type="button"
              :class="{ selected: draft.startLevelIndex === level.index }"
              :aria-pressed="draft.startLevelIndex === level.index"
              @click="selectWizardLevel(level.index)"
            >
              {{ level.index + 1 }}. {{ level.label }}
            </button>
            <button v-if="level.option.playIntroVideo" type="button" class="touch-level-intro"
              :data-testid="`level-intro-${level.index}`" :aria-label="t('gameIntro.gameplayIntro') + ' ' + level.label"
              :title="t('gameIntro.gameplayIntro')" @click="openIntroVideo(level.option.playIntroVideo)">▶</button>
            </div>
          </div>
        </section>

        <div class="touch-wizard-actions">
          <button
            class="touch-wizard-back"
            type="button"
            :disabled="Boolean(busyAction)"
            @click="returnToPreviousGameStep"
          >
            {{ t("touch.previousStep") }}
          </button>
          <button
            class="touch-wizard-start"
            data-testid="game-start"
            type="button"
            :disabled="!selectedWizardLevel || !canConfirm || Boolean(busyAction)"
            @click="startGameCountdown"
          >
            {{ t("touch.startGameAction") }}
          </button>
        </div>
        </div>
      </div>

      <div v-else class="touch-wizard-screen touch-countdown-step" aria-live="assertive">
        <div class="touch-countdown-visual">
          <img :src="countdownBackground" alt="" aria-hidden="true" />
          <strong>{{ countdownValue }}</strong>
        </div>
        <p>{{ t("touch.countdownHint") }}</p>
      </div>
    </section>

    <section v-else-if="view === 'PREPARING' && !showGameWaiting" class="touch-preparing">
      <header class="touch-preparing-header">
        <div>
          <span class="touch-kicker">PREPARING</span>
          <h1>{{ t("touch.chooseGame") }}</h1>
          <div
            v-if="needsMoreWristbands"
            class="touch-wristband-scan-banner"
            data-testid="game-wristband-prompt"
            aria-live="polite"
          >
            <strong>{{ t("touch.scanWristband") }}</strong>
            <span>{{ t("touch.scanWristbandHint") }}</span>
          </div>
          <div
            v-if="isWristbandEntry"
            class="touch-player-access"
            data-testid="game-player-access"
            :data-player-progress="`${playerAccesses.length}/${requiredPlayerCount}`"
            aria-live="polite"
          >
            <span
              v-for="(participant, index) in playerAccesses"
              :key="participant.access.uid"
              :data-testid="`game-player-access-${index + 1}`"
            >
              <small>{{ index + 1 }}P · {{ participant.access.uid }}</small>
              <strong>{{ participant.member.name || participant.member.phone }}</strong>
            </span>
            <span v-if="needsMoreWristbands">
              <small>{{ t("touch.scanWristband") }}</small>
              <strong>{{ playerAccesses.length }}/{{ requiredPlayerCount }}</strong>
            </span>
          </div>
          <p v-if="showPlayerAccess" class="touch-access-note">
            {{ t("touch.activatedTimeContinues") }}
          </p>
        </div>
        <button
          class="touch-text-button"
          type="button"
          :disabled="Boolean(busyAction)"
          @click="cancelPreparation"
        >
          {{ t("touch.returnIdle") }}
        </button>
      </header>

      <div class="touch-preparing-body">
        <section class="touch-game-browser" :aria-label="t('touch.gameList')">
          <p
            v-if="gameInitializationWarning"
            class="touch-inline-warning"
            role="status"
          >
            {{ gameInitializationWarning }}
          </p>
          <div v-if="loadingGames" class="touch-empty">
            {{ t("touch.loadingGames") }}...
          </div>
          <div v-else-if="!categorizedGames.length" class="touch-empty">
            <strong>{{ t("touch.noGames") }}</strong>
            <button
              class="touch-secondary-button"
              type="button"
              @click="loadGames"
            >
              {{ t("touch.reload") }}
            </button>
          </div>
          <div v-else class="touch-game-grid">
            <button
              v-for="game in categorizedGames"
              :key="game.id"
              :data-testid="`game-option-${game.id}`"
              class="touch-game-card"
              :class="{ selected: game.id === selectedGameId }"
              type="button"
              :disabled="Boolean(busyAction)"
              @click="chooseGame(game)"
            >
              <img
                v-if="coverUrls[game.id]"
                :src="coverUrls[game.id]"
                :alt="game.name"
              />
              <span v-else class="touch-cover-fallback">{{
                game.name.slice(0, 1)
              }}</span>
              <span class="touch-game-copy">
                <strong>{{ game.name }}</strong>
                <small>{{ game.type || game.mode || "Game" }}</small>
                <em v-if="game.name === 'simple-demo'">{{
                  t("games.testOnly")
                }}</em>
              </span>
            </button>
          </div>
        </section>

        <aside class="touch-config" :aria-label="t('touch.sessionSettings')">
          <div class="touch-config-heading">
            <span class="touch-kicker">SESSION OPTIONS</span>
            <h2>{{ selectedGame?.name || t("touch.chooseGameFirst") }}</h2>
          </div>

          <label class="touch-field">
            <span>{{ t("touch.playerCount") }}</span>
            <input
              v-model.number="draft.userCount"
              data-testid="game-player-count-input"
              type="number"
              inputmode="numeric"
              min="1"
              :max="selectedGame?.type === 'rank' ? 6 : MAX_PLAYER_COUNT"
              step="1"
              :disabled="!selectedGameId || (isWristbandEntry && !canChangePlayerCount)"
              @change="syncPlayerCount($event)"
            />
          </label>

          <label class="touch-field">
            <span>{{ t("touch.startLevel") }}</span>
            <input
              v-model.number="draft.startLevelIndex"
              data-testid="game-start-level-input"
              type="number"
              inputmode="numeric"
              min="0"
              step="1"
              :disabled="!selectedGameId"
              @change="blurNumericInput"
            />
          </label>

          <fieldset class="touch-fieldset" :disabled="!selectedGameId">
            <legend>{{ t("touch.afterFailure") }}</legend>
            <div class="touch-segmented">
              <button
                type="button"
                :class="{ active: draft.stageFailurePolicy === 'END_GAME' }"
                @click="draft.stageFailurePolicy = 'END_GAME'"
              >
                {{ t("touch.endGame") }}
              </button>
              <button
                type="button"
                :class="{ active: draft.stageFailurePolicy === 'RETRY' }"
                @click="draft.stageFailurePolicy = 'RETRY'"
              >
                {{ t("touch.retryLevel") }}
              </button>
            </div>
          </fieldset>

          <div class="touch-config-actions">
            <button
              class="touch-secondary-button"
              type="button"
              :disabled="!canConfirm || Boolean(busyAction)"
              @click="savePreparation"
            >
              {{ t("touch.saveConfig") }}
            </button>
            <button
              class="touch-primary-button"
              data-testid="game-start"
              type="button"
              :disabled="!canConfirm || Boolean(busyAction)"
              @click="confirmPreparation"
            >
              {{
                t(
                  busyAction === "confirm"
                    ? "touch.starting"
                    : "touch.startGame",
                )
              }}
            </button>
          </div>
        </aside>
      </div>
    </section>

    <section
      v-else-if="showGameWaiting"
      class="touch-game-starting touch-game-background"
      data-testid="touch-game-waiting"
      :style="gameBackgroundStyle"
    >
      <div class="touch-game-wait-card">
        <img :src="startingGear" alt="" aria-hidden="true" />
        <h1>{{ t("touch.gameInProgressWait") }}</h1>
        <button v-if="canRetryWaitingGame" class="touch-secondary-button" type="button"
          data-testid="touch-retry-waiting-game" :disabled="Boolean(busyAction)" @click="confirmPreparation">
          {{ t("rank.retry") }}
        </button>
      </div>
      <div v-if="showPlayerAccess" class="touch-player-access touch-player-access--center" data-testid="game-player-access" :data-wristband-uid="playerAccess.access.uid" :data-status="playerAccess.access.status" aria-live="polite">
        <span><small>{{ t("touch.member") }}</small><strong>{{ playerAccess.member.name || playerAccess.member.phone }}</strong></span>
        <span><small>{{ t("touch.wristbandId") }}</small><strong>{{ playerAccess.access.uid }}</strong></span>
        <span><small>{{ t("touch.purchasedTime") }}</small><strong>{{ t("touch.minutesCount", { value: playerAccess.access.durationMinutes }) }}</strong></span>
        <span><small>{{ t("touch.expiryTime") }}</small><strong>{{ playerAccessExpiryLabel }}</strong></span>
        <span><small>{{ t("touch.wristbandBalance") }}</small><strong>{{ playerAccessRemainingLabel }}</strong></span>
      </div>
       <button v-if="canCollectQueueEntry" class="touch-secondary-button queue-entry-button" data-testid="game-queue-open" type="button" @click="openQueuePanel">{{ t("touch.queueNext") }}</button>
    </section>

    <section v-else-if="view === 'STARTING'" class="touch-center touch-status-panel">
      <span class="touch-kicker">STARTING</span>
      <h1>
        {{
          t("touch.gameStarting", {
            game: runtimeState.gameName || t("touch.gameFallback"),
          })
        }}
      </h1>
      <p>{{ t("touch.startingHint") }}</p>
      <div v-if="showPlayerAccess" class="touch-player-access touch-player-access--center" data-testid="game-player-access" :data-wristband-uid="playerAccess.access.uid" :data-status="playerAccess.access.status" aria-live="polite">
        <span><small>{{ t("touch.member") }}</small><strong>{{ playerAccess.member.name || playerAccess.member.phone }}</strong></span>
        <span><small>{{ t("touch.wristbandId") }}</small><strong>{{ playerAccess.access.uid }}</strong></span>
        <span><small>{{ t("touch.purchasedTime") }}</small><strong>{{ t("touch.minutesCount", { value: playerAccess.access.durationMinutes }) }}</strong></span>
        <span><small>{{ t("touch.expiryTime") }}</small><strong>{{ playerAccessExpiryLabel }}</strong></span>
        <span><small>{{ t("touch.wristbandBalance") }}</small><strong>{{ playerAccessRemainingLabel }}</strong></span>
      </div>
    </section>

    <section
      v-else-if="view === 'RUNNING'"
      class="touch-center touch-status-panel"
      :class="{ 'touch-rank-status-panel': !isGamePresentation && isRankGameplay }"
    >
      <span class="touch-kicker">RUNNING</span>
      <h1>
        {{
          isGamePresentation
            ? t("touch.gameModeRunning")
            : runtimeState.gameName || t("touch.gameRunning")
        }}
      </h1>
      <p v-if="isGamePresentation">{{ t("touch.gameModeRunningHint") }}</p>
      <div v-if="showPlayerAccess" class="touch-player-access touch-player-access--center" data-testid="game-player-access" :data-wristband-uid="playerAccess.access.uid" :data-status="playerAccess.access.status" aria-live="polite">
        <span><small>{{ t("touch.member") }}</small><strong>{{ playerAccess.member.name || playerAccess.member.phone }}</strong></span>
        <span><small>{{ t("touch.wristbandId") }}</small><strong>{{ playerAccess.access.uid }}</strong></span>
        <span><small>{{ t("touch.purchasedTime") }}</small><strong>{{ t("touch.minutesCount", { value: playerAccess.access.durationMinutes }) }}</strong></span>
        <span><small>{{ t("touch.expiryTime") }}</small><strong>{{ playerAccessExpiryLabel }}</strong></span>
        <span><small>{{ t("touch.wristbandBalance") }}</small><strong>{{ playerAccessRemainingLabel }}</strong></span>
      </div>
      <section
        v-if="!isGamePresentation && isRankGameplay"
        class="touch-rank-live-panel"
        data-testid="touch-rank-debug-hud"
      >
        <header class="touch-rank-live-header">
          <span>{{ t("rankSecondary.round", { value: gameplay.roundId ?? "--" }) }}</span>
          <span>
            {{ t("secondaryDisplay.gameRemaining") }}
            <strong>{{ rankRemainingTimeLabel }}</strong>
          </span>
        </header>
        <div class="touch-rank-player-grid">
          <article
            v-for="player in rankPlayers"
            :key="player.playerNumber"
            class="touch-rank-player-card"
            :style="{ '--touch-player-color': player.color || '#38a4d8' }"
          >
            <header>
              <span class="touch-rank-player-identity">
                <i class="touch-rank-player-dot" aria-hidden="true"></i>
                <strong>{{ player.playerNumber }}P</strong>
              </span>
              <span>
                {{ player.tied
                  ? t("rankSecondary.tiedRank", { value: player.rank ?? "--" })
                  : t("rankSecondary.rank", { value: player.rank ?? "--" }) }}
              </span>
            </header>
            <div>
              <span>{{ t("rankSecondary.stageScore") }}</span>
              <strong>{{ player.stageScore ?? 0 }}</strong>
            </div>
            <div>
              <span>{{ t("rankSecondary.totalScore") }}</span>
              <strong>{{ player.totalScore ?? 0 }}</strong>
            </div>
            <div>
              <span>{{ t("secondaryDisplay.memberPoints") }}</span>
              <strong>{{ player.memberPoints ?? 0 }}</strong>
            </div>
          </article>
        </div>
      </section>
      <div v-if="!isGamePresentation" class="touch-live-stats">
        <template v-if="!isRankGameplay">
          <span
            >{{ t("touch.score") }}
            <strong>{{ gameplay.score ?? 0 }}</strong></span
          >
          <span
            >{{ t("touch.life") }}
            <strong>{{ gameplay.life ?? "-" }}</strong></span
          >
        </template>
      </div>
       <button v-if="canCollectQueueEntry" class="touch-secondary-button queue-entry-button" data-testid="game-queue-open" type="button" @click="openQueuePanel">{{ t("touch.queueNext") }}</button>
      <button
        v-if="!isGamePresentation"
        class="touch-danger-button"
        type="button"
        :disabled="Boolean(busyAction)"
        @click="stopGame"
      >
        {{ t("touch.stopGame") }}
      </button>
    </section>

    <section
      v-else-if="view === 'SETTLING'"
      class="touch-center touch-status-panel"
    >
      <span class="touch-kicker">SETTLING</span>
      <h1>{{ t("touch.settling") }}</h1>
      <p>{{ t("touch.pleaseWait") }}</p>
    </section>

    <section
      v-else-if="view === 'STOPPED'"
      class="touch-center touch-status-panel"
    >
      <span class="touch-kicker">GAME OVER</span>
      <h1 v-if="isGamePresentation && terminated">
        {{ t("touch.gameModeEnded") }}
      </h1>
      <h1 v-else-if="terminated">
        {{ t(resultSucceeded ? "touch.challengeComplete" : "touch.gameEnded") }}
      </h1>
      <h1 v-else>{{ t("touch.readyForGame") }}</h1>
      <div v-if="terminated && !isGamePresentation" class="touch-result-score">
        {{ gameplay.score ?? 0 }}
      </div>
      <button
        class="touch-primary-button"
        data-testid="game-return-idle"
        type="button"
        :disabled="Boolean(busyAction)"
        @click="returnToIdle"
      >
        {{ t(busyAction === "idle" ? "touch.returning" : "touch.returnIdle") }}
      </button>
    </section>

    <section v-else class="touch-center touch-status-panel">
      <span class="touch-kicker">CONNECTION</span>
      <h1>{{ t("touch.waitingState") }}</h1>
      <button
        class="touch-secondary-button"
        type="button"
        @click="refreshState"
      >
        {{ t("touch.reconnect") }}
      </button>
    </section>

    <div v-if="errorMessage" class="touch-error" data-testid="game-error" role="alert">
      <span>{{ errorMessage }}</span>
      <button v-if="catalogRefreshError" type="button" :disabled="loadingGames" @click="refreshCatalog">
        {{ t("touch.reload") }}
      </button>
      <button type="button" @click="errorMessage = ''">
        {{ t("common.close") }}
      </button>
    </div>

    <div v-if="queuePanelOpen" class="touch-return-idle-backdrop">
      <section class="touch-return-idle-dialog" data-testid="game-queue-dialog" role="dialog" aria-modal="true">
        <span class="touch-kicker">{{ t("touch.queueNext") }}</span>
        <h2>{{ t("touch.queueScanTitle") }}</h2>
        <!-- waiting players are not activated -->
        <p>{{ t("touch.queueScanHint") }}</p>
        <input v-model="queueUid" class="queue-uid-input" data-testid="game-queue-uid" inputmode="numeric" pattern="[0-9]*" :placeholder="t('touch.queueUidPlaceholder')" />
        <select v-model.number="queueGameId" class="queue-game-select" data-testid="game-queue-game">
          <option :value="null" disabled>{{ t("touch.chooseGame") }}</option>
          <option v-for="game in categorizedGames" :key="game.id" :value="game.id">{{ game.name }}</option>
        </select>
        <p v-if="queueSummary.waiting.length" class="queue-summary-line">{{ queueSummary.waiting.length }} player(s) waiting</p>
        <div v-if="queueSummary.waiting.length" class="queue-waiting-list" data-testid="game-queue-waiting">
          <div v-for="(item, index) in queueSummary.waiting" :key="item.id" :data-testid="`game-queue-item-${item.wristbandUid}`">
            <span>{{ index + 1 }}. {{ item.wristbandUid }} / {{ item.gameName || item.gameId }}</span>
            <button type="button" :disabled="queueSubmitting" @click="cancelQueuedItem(item.id)">Cancel</button>
          </div>
        </div>
        <div class="touch-return-idle-actions">
          <button data-testid="game-queue-close" type="button" @click="closeQueuePanel">{{ t("common.cancel") }}</button>
          <button class="confirm" data-testid="game-queue-submit" type="button" :disabled="queueSubmitting" @click="submitQueueEntry">{{ queueSubmitting ? t("touch.queueSubmitting") : t("touch.queueConfirm") }}</button>
        </div>
        <div v-if="queueSummary.failed.length" class="queue-failed-list" data-testid="game-queue-failed">
          <div v-for="item in queueSummary.failed" :key="item.id">{{ item.wristbandUid }}: {{ item.reason }}</div>
        </div>
      </section>
    </div>

    <div v-if="returnIdleDialogOpen" class="touch-return-idle-backdrop">
      <section
        class="touch-return-idle-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="touch-return-idle-title"
      >
        <span class="touch-kicker">SYSTEM IDLE</span>
        <h2 id="touch-return-idle-title">
          {{ t("touch.returnIdleConfirmTitle") }}
        </h2>
        <p>{{ t("touch.returnIdleConfirmMessage") }}</p>
        <p v-if="returnIdleError" class="touch-return-idle-error" role="alert">
          {{ returnIdleError }}
        </p>
        <div class="touch-return-idle-actions">
          <button
            type="button"
            :disabled="returnIdleBusy"
            @click="closeReturnIdleDialog"
          >
            {{ t("common.cancel") }}
          </button>
          <button
            class="confirm"
            type="button"
            :disabled="returnIdleBusy"
            @click="confirmReturnToIdle"
          >
            {{
              returnIdleBusy
                ? t("touch.returningToIdle")
                : t("touch.returnIdleConfirmAction")
            }}
          </button>
        </div>
      </section>
    </div>

    <button
      v-if="isGamePresentation && !exitKeypadOpen"
      class="touch-exit-edge"
      type="button"
      :aria-label="t('touch.openExitKeypad')"
      @pointerup="openExitKeypad"
    ></button>

    <div v-if="exitKeypadOpen" class="touch-exit-backdrop">
      <section class="touch-exit-keypad" role="dialog" aria-modal="true">
        <span class="touch-kicker">OPERATOR EXIT</span>
        <h2>{{ t("touch.exitFullScreen") }}</h2>
        <div class="touch-exit-code" aria-live="polite">
          <span v-if="exitCode">{{ "•".repeat(exitCode.length) }}</span>
          <span v-else class="touch-exit-caret" aria-hidden="true"></span>
        </div>
        <div class="touch-exit-grid">
          <button
            v-for="digit in [1, 2, 3, 4, 5, 6, 7, 8, 9]"
            :key="digit"
            type="button"
            @click="appendExitDigit(digit)"
          >
            {{ digit }}
          </button>
          <button type="button" @click="exitCode = ''">
            {{ t("touch.clear") }}
          </button>
          <button type="button" @click="appendExitDigit(0)">0</button>
          <button type="button" @click="removeExitDigit">
            {{ t("touch.backspace") }}
          </button>
        </div>
        <p v-if="exitError" class="touch-exit-error" role="alert">
          {{ exitError }}
        </p>
        <div class="touch-exit-actions">
          <button type="button" @click="closeExitKeypad">
            {{ t("common.cancel") }}
          </button>
          <button type="button" class="confirm" @click="confirmExitFullScreen">
            {{ t("common.confirm") }}
          </button>
        </div>
      </section>
    </div>

    <div
      v-if="languagePanelOpen && view === 'IDLE'"
      class="touch-language-backdrop"
      role="presentation"
      @pointerdown.stop
      @click="closeLanguagePanel"
    >
      <section
        class="touch-language-dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="t('touch.languageSelection')"
        @click.stop
      >
        <button
          class="touch-language-close"
          type="button"
          @click="closeLanguagePanel"
        >
          {{ t("common.close") }}
        </button>
        <LanguageSelectionPanel
          compact
          :show-intro="false"
          @selected="closeLanguagePanel"
        />
      </section>
    </div>
    <GameplayIntroVideo v-if="runtimeState.introVideo" class="touch-auto-intro"
      :key="runtimeState.introVideo.id" :asset-reference="runtimeState.introVideo.assetReference"
      :playback-id="runtimeState.introVideo.id" :position-millis="runtimeState.introVideo.positionMillis"
      :paused="runtimeState.introVideo.paused" :aria-label="t('gameIntro.gameplayIntro')" />
    <div v-if="manualIntroVideo" class="touch-intro-backdrop" @click.self="closeIntroVideo" @keydown.esc.stop="closeIntroVideo">
      <section class="touch-intro-dialog" role="dialog" aria-modal="true" :aria-label="t('gameIntro.gameplayIntro')" data-testid="touch-intro-dialog">
        <button type="button" class="touch-intro-close" :aria-label="t('common.close')" @click="closeIntroVideo">×</button>
        <GameplayIntroVideo :asset-reference="manualIntroVideo" :aria-label="t('gameIntro.gameplayIntro')" @unavailable="closeIntroVideo" />
      </section>
    </div>
    <div v-if="hardwareNoticeOpen" class="touch-hardware-backdrop" @click.self="closeHardwareNotice">
      <section ref="hardwareNoticeDialog" class="touch-hardware-dialog" role="dialog" aria-modal="true" :aria-label="t('touch.deviceNotConnected')" data-testid="touch-hardware-notice" @keydown.esc.stop="closeHardwareNotice">
        <p>{{ t('touch.deviceNotConnected') }}</p>
        <button type="button" data-testid="touch-hardware-close" :aria-label="t('common.close')" @click="closeHardwareNotice">×</button>
      </section>
    </div>
  </main>
  <ConfirmationDialog v-if="confirmation" :key="confirmation.id" :request-id="confirmation.id" :message="confirmation.message"
    @accept="resolveConfirmation(true, $event)" @cancel="resolveConfirmation(false, $event)" />
</template>

<style scoped>
.touch-auto-intro { position: absolute; inset: 0; z-index: 20; pointer-events: none; }
.touch-intro-backdrop { position: fixed; inset: 0; z-index: 1050; display: grid; place-items: center; background: #000b; }
.touch-intro-dialog { position: relative; width: min(1280px, 92vw); height: min(720px, 86vh); background: #000; }
.touch-intro-close { position: absolute; top: 6px; right: 8px; z-index: 1; width: 44px; height: 44px; border: 1px solid #fff8; color: #fff; background: #000a; font-size: 30px; cursor: pointer; }
.touch-intro-button { border: 1px solid #75e6ff; color: #fff; background: #164f77; padding: 6px 18px; cursor: pointer; }
.touch-level-choice { display: flex; min-width: 0; }
.touch-level-choice > button:first-child { flex: 1; min-width: 0; }
.touch-level-panel .touch-level-grid .touch-level-intro { flex: none; padding: 4px 10px; }
.touch-hardware-backdrop{position:fixed;inset:0;z-index:1100;display:grid;place-items:center;background:#0008}
.touch-hardware-dialog{display:flex;align-items:center;gap:32px;padding:24px 28px;border:1px solid #ddd;border-radius:12px;background:#fff;color:#111;box-shadow:0 12px 48px #0008}
.touch-hardware-dialog p{margin:0;font-size:24px;font-weight:600}
.touch-hardware-dialog button{width:40px;height:40px;font-size:28px;color:#111;background:#f3f3f3;border:1px solid #bbb;border-radius:6px;cursor:pointer}
.touch-level-panel.touch-level-panel--rank{grid-template-rows:minmax(60px,.6fr) auto auto minmax(0,1fr) auto}
.touch-rank-preparation-colors{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:center}
.touch-rank-preparation-colors>div{display:flex;align-items:center;gap:10px;font-size:clamp(16px,1.4vw,26px)}
.touch-rank-preparation-colors svg{display:block;width:clamp(36px,4vw,64px);height:24px;border:1px solid #ffffff80}
.touch-shell {
  position: relative;
  width: 100vw;
  height: 100vh;
  min-width: 320px;
  min-height: 420px;
  overflow: hidden;
  color: #f6fbff;
  background: #071018;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}

.touch-shell :deep(*) {
  -webkit-user-select: none;
  user-select: none;
}

.touch-shell :deep(img) {
  -webkit-user-drag: none;
  user-drag: none;
}

.touch-center {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: min(760px, calc(100% - 48px));
  height: 100%;
  margin: 0 auto;
  text-align: center;
}

.touch-rank-status-panel {
  box-sizing: border-box;
  width: min(1100px, calc(100% - 48px));
  padding: clamp(24px, 4vh, 52px) 0;
  overflow: auto;
}

.touch-rank-live-panel {
  width: 100%;
  margin-top: 24px;
}

.touch-rank-live-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  padding: 12px 16px;
  border: 1px solid rgba(116, 237, 255, 0.62);
  border-radius: 7px;
  color: #a9f2ff;
  background: rgba(5, 39, 57, 0.82);
  font-size: clamp(15px, 1.4vw, 22px);
  font-weight: 750;
  text-align: left;
}

.touch-rank-live-header strong {
  margin-left: 8px;
  color: #fff29b;
  font-family: "Arial Black", Impact, sans-serif;
  font-size: clamp(24px, 2.3vw, 38px);
  letter-spacing: 0.04em;
  text-shadow: 0 0 10px rgba(255, 226, 105, 0.56);
}

.touch-rank-player-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  width: 100%;
  margin-top: 12px;
}

.touch-rank-player-card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid color-mix(in srgb, var(--touch-player-color) 62%, #294757);
  border-top: 4px solid var(--touch-player-color);
  border-radius: 7px;
  color: #d9f8ff;
  background: rgba(5, 30, 45, 0.84);
  box-shadow: 0 0 12px color-mix(in srgb, var(--touch-player-color) 18%, transparent);
  text-align: left;
}

.touch-rank-player-card header,
.touch-rank-player-card > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.touch-rank-player-card header {
  margin-bottom: 12px;
  color: var(--touch-player-color);
}

.touch-rank-player-card header > span:last-child {
  overflow: hidden;
  color: #a8c5d0;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-rank-player-identity {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.touch-rank-player-identity strong {
  font-size: 24px;
}

.touch-rank-player-dot {
  display: inline-block;
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  border: 2px solid rgba(255, 255, 255, 0.82);
  border-radius: 50%;
  background: var(--touch-player-color);
  box-shadow: 0 0 10px color-mix(in srgb, var(--touch-player-color) 72%, transparent);
}

.touch-rank-player-card > div {
  margin-top: 7px;
  color: #8eaeba;
  font-size: 13px;
}

.touch-rank-player-card > div strong {
  color: #f2fdff;
  font-size: 21px;
}

.touch-status-panel h1,
.touch-preparing h1,
.touch-config h2 {
  margin: 10px 0 0;
  color: #f8fcff;
  font-size: 42px;
  line-height: 1.12;
  letter-spacing: 0;
}

.touch-status-panel p {
  margin-top: 14px;
  color: #b8c7d2;
  font-size: 18px;
}

.touch-kicker {
  color: #78d8ff;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0;
}

.touch-idle-action {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border: 0;
  color: #f8fcff;
  background: rgba(7, 16, 24, 0.34);
  cursor: pointer;
}

.touch-idle-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #071018;
}

.touch-idle-prompt {
  position: relative;
  isolation: isolate;
  display: grid;
  width: min(90vw, 1280px);
  max-width: calc(100% - 40px);
  padding: 0.08em 0.2em 0.22em;
  color: #7ee8ff;
  font-family:
    "Arial Black", "Microsoft YaHei UI", "Microsoft YaHei", "Yu Gothic UI",
    "Malgun Gothic", Impact, sans-serif;
  font-size: min(var(--idle-prompt-font-size, 72px), 9vw, 13vh);
  font-stretch: expanded;
  font-weight: 1000;
  font-variation-settings:
    "wght" 1000,
    "wdth" 112;
  letter-spacing: 0;
  line-height: 0.96;
  text-align: center;
  white-space: nowrap;
  transform: skewX(-6deg);
  transform-origin: center;
}

.touch-idle-title-layer {
  grid-area: 1 / 1;
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transform: scaleX(1.1);
  transform-origin: center;
}

.touch-idle-title-depth {
  z-index: 0;
  color: #25156f;
  -webkit-text-stroke: clamp(5px, 0.52vw, 9px) #070d32;
  paint-order: stroke fill;
  text-shadow:
    1px 1px 0 #3a2891,
    2px 2px 0 #342486,
    3px 3px 0 #30207d,
    4px 4px 0 #291b70,
    5px 5px 0 #241765,
    6px 6px 0 #1d1359,
    7px 7px 0 #17104d,
    8px 8px 0 #11103f,
    11px 15px 18px rgba(2, 5, 27, 0.78);
  transform: scaleX(1.1);
}

.touch-idle-title-glow {
  z-index: 1;
  color: transparent;
  -webkit-text-fill-color: transparent;
  -webkit-text-stroke: clamp(29px, 0.96vw, 38px) #06183f;
  filter: drop-shadow(0 0 3px rgba(48, 235, 255, 0.98))
    drop-shadow(0 0 14px rgba(25, 196, 255, 0.78));
  opacity: 0.98;
}

.touch-idle-title-face {
  z-index: 2;
  color: #6ee8ff;
  background: linear-gradient(
    180deg,
    #f8ffff 0%,
    #d7fbff 15%,
    #87efff 31%,
    #3fd8f4 55%,
    #20addd 76%,
    #1375b7 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  -webkit-text-stroke: clamp(2px, 0.18vw, 3px) #0a234b;
  paint-order: stroke fill;
  text-shadow:
    0 -1px 0 rgba(255, 255, 255, 0.95),
    0 0 3px rgba(203, 255, 255, 0.9),
    0 0 12px rgba(43, 221, 255, 0.8),
    0 0 28px rgba(25, 196, 255, 0.66);
}

.touch-idle-title-highlight {
  z-index: 3;
  color: transparent;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 1) 0%,
    rgba(218, 255, 255, 0.96) 24%,
    rgba(116, 239, 255, 0.25) 48%,
    rgba(116, 239, 255, 0) 62%
  );
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  -webkit-text-stroke: 1px rgba(226, 255, 255, 0.34);
  clip-path: inset(0 0 54% 0);
  opacity: 0.92;
}

.touch-idle-prompt.fading {
  animation: touch-idle-prompt-fade 500ms ease-out both;
}

@keyframes touch-idle-prompt-fade {
  from {
    opacity: 1;
    filter: saturate(1);
  }
  to {
    opacity: 0;
    filter: saturate(0.7);
  }
}

.touch-language-trigger {
  position: absolute;
  right: 0;
  bottom: 28px;
  left: 0;
  z-index: 2;
  width: max-content;
  min-width: 180px;
  min-height: 52px;
  margin: 0 auto;
  padding: 10px 22px;
  border: 1px solid rgba(255, 255, 255, 0.62);
  border-radius: 999px;
  color: #fff;
  background: rgba(5, 25, 44, 0.56);
  cursor: pointer;
  font-size: 20px;
  font-weight: 800;
}

.touch-language-trigger:hover,
.touch-language-trigger:focus-visible {
  background: rgba(16, 68, 105, 0.82);
  outline: 2px solid #c4f3ff;
  outline-offset: 3px;
}

.touch-wristband-card {
  display: grid;
  gap: 8px;
  min-width: min(420px, calc(100vw - 48px));
  margin-top: 22px;
  padding: 18px 24px;
  border: 1px solid rgba(120, 216, 255, 0.5);
  border-radius: 8px;
  background: rgba(7, 16, 24, 0.82);
}

.touch-wristband-card b {
  color: #f8fcff;
  font-size: 28px;
  letter-spacing: 0;
}

.touch-language-backdrop {
  position: fixed;
  inset: 0;
  z-index: 8;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(1, 9, 17, 0.72);
}

.touch-language-dialog {
  position: relative;
  width: min(820px, 100%);
  max-height: min(820px, 100%);
  overflow: auto;
  padding: 44px 24px 24px;
  border: 1px solid rgba(150, 222, 255, 0.62);
  border-radius: 12px;
  background: #071b2b;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.5);
}

.touch-language-close {
  position: absolute;
  top: 14px;
  right: 14px;
  min-height: 38px;
  padding: 6px 14px;
  border: 1px solid #50708a;
  border-radius: 6px;
  color: #e7f8ff;
  background: #12354a;
  cursor: pointer;
  font-weight: 700;
}

.touch-language-dialog :deep(.language-selection-panel) {
  max-width: none;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.touch-language-dialog :deep(.language-option) {
  color: #e7f8ff;
  background: #102b3e;
  border-color: #315268;
}

.touch-language-dialog :deep(.language-option:has(input:checked)) {
  color: #fff;
  background: #1d4b66;
  border-color: #85dcff;
  box-shadow: inset 0 0 0 1px #85dcff;
}

.touch-game-background {
  background-color: #071426;
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
}

.touch-game-background::before {
  position: absolute;
  inset: 0;
  z-index: 0;
  background: rgba(3, 20, 44, 0.28);
  content: "";
  pointer-events: none;
}

.touch-game-wizard {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.touch-preparation-step-timeout {
  position: absolute;
  top: clamp(18px, 2.4vh, 34px);
  right: clamp(24px, 3vw, 54px);
  z-index: 5;
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-height: 44px;
  padding: 7px 14px;
  border: 1px solid rgba(255, 218, 102, 0.72);
  border-radius: 5px;
  color: #fff7ce;
  background: rgba(43, 31, 5, 0.84);
  box-shadow: 0 0 16px rgba(255, 213, 72, 0.18);
  pointer-events: none;
}

.touch-preparation-step-timeout small {
  font-size: 13px;
  font-weight: 800;
}

.touch-preparation-step-timeout strong {
  min-width: 2ch;
  color: #fff08a;
  font-size: 25px;
  line-height: 1;
  text-align: right;
}

.touch-wristband-scan-banner {
  display: grid;
  gap: 3px;
  width: fit-content;
  margin-top: 12px;
  padding: 10px 16px;
  border: 1px solid rgba(255, 197, 91, 0.72);
  border-radius: 7px;
  color: #fff4cf;
  background: rgba(49, 29, 4, 0.78);
}

.touch-wristband-scan-banner strong {
  font-size: 18px;
}

.touch-wristband-scan-banner span {
  color: #ffd88d;
  font-size: 12px;
}

.touch-game-wizard > .touch-wristband-scan-banner {
  position: absolute;
  top: clamp(18px, 2.4vh, 34px);
  left: 50%;
  z-index: 4;
  margin: 0;
  transform: translateX(-50%);
}

.touch-wizard-screen {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: 100%;
  height: 100%;
  padding: clamp(24px, 3vh, 48px) clamp(74px, 8vw, 154px)
    clamp(22px, 3vh, 42px) clamp(120px, 11vw, 220px);
}

.touch-wizard-cancel {
  position: absolute;
  top: clamp(18px, 2.4vh, 34px);
  right: clamp(174px, 14vw, 244px);
  z-index: 4;
  min-width: 116px;
  min-height: 44px;
  border: 1px solid rgba(137, 226, 255, 0.58);
  border-radius: 5px;
  color: #d9f8ff;
  background: rgba(5, 35, 65, 0.78);
  cursor: pointer;
  font-weight: 800;
}

.touch-wizard-heading {
  display: grid;
  justify-items: center;
  width: min(1150px, 88%);
  margin: 0 auto;
  text-align: center;
}

.touch-wizard-heading > span {
  color: #63e3ff;
  font-size: clamp(12px, 1vw, 17px);
  font-weight: 900;
  text-transform: uppercase;
}

.touch-wizard-heading h1 {
  margin: 4px 0 8px;
  color: #d9fbff;
  font-family: "Arial Black", "Microsoft YaHei UI", sans-serif;
  font-size: clamp(32px, 4.2vw, 74px);
  font-weight: 1000;
  line-height: 1;
  text-shadow:
    0 2px 0 #173d6d,
    0 0 18px rgba(75, 231, 255, 0.72);
  transform: skewX(-4deg);
}

.touch-wizard-heading i {
  width: min(720px, 76vw);
  height: 2px;
  background: #7beeff;
  box-shadow: 0 0 10px rgba(86, 229, 255, 0.92);
}

.touch-wizard-wristband {
  margin: 8px 0 0;
  color: #b9f4ff;
  font-size: 14px;
  font-style: normal;
}

.touch-player-grid {
  align-self: center;
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: clamp(8px, 1.4vh, 20px) clamp(22px, 4vw, 72px);
  width: min(1140px, 88%);
  margin: 8px auto;
  padding: clamp(10px, 1.5vh, 22px) clamp(18px, 3vw, 48px);
  border: 1px solid rgba(109, 236, 255, 0.76);
  background: rgba(0, 116, 156, 0.42);
  box-shadow:
    inset 0 0 34px rgba(21, 211, 238, 0.16),
    0 0 18px rgba(16, 203, 236, 0.16);
}

.touch-player-option:first-child { grid-column: 2 / span 2; }
.touch-player-option:nth-child(4) { grid-column: 1 / span 2; }

.touch-player-option {
  container-type: inline-size;
  grid-column: span 2;
  position: relative;
  justify-self: center;
  width: min(100%, 260px);
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  transition:
    filter 150ms ease,
    transform 150ms ease;
}

.touch-player-count-dialog { margin: auto; }
.touch-player-count-dialog::backdrop { background: rgb(0 10 28 / 75%); }
.touch-count-stepper { display: flex; justify-content: center; align-items: center; gap: 24px; margin: 24px 0; }
.touch-count-stepper output { min-width: 2ch; text-align: center; font-size: 36px; font-variant-numeric: tabular-nums; }
.touch-count-stepper button { width: 54px; height: 54px; color: #d9f8ff; background: #143347; border: 1px solid #5acbe0; border-radius: 6px; font-size: 30px; cursor: pointer; }
.touch-count-stepper button:disabled { opacity: .45; }

.touch-player-option img {
  display: block;
  width: 100%;
  height: auto;
  pointer-events: none;
  filter: saturate(0.9) brightness(0.84);
}

@font-face {
  font-family: "Touch Player Title";
  src: url("../assets/touch-game/player-title.ttf") format("truetype");
}

.touch-player-option strong {
  position: absolute;
  inset: 0 0 auto;
  text-align: center;
  font: normal 40.91cqw/1 "Touch Player Title", sans-serif;
  background: linear-gradient(180deg, white 30%, #99fefe 60%);
  background-clip: text;
  -webkit-text-fill-color: transparent;
  -webkit-text-stroke: .91cqw #37fcfc;
  filter: drop-shadow(0 6.82cqw .91cqw #7c3b8d);
  pointer-events: none;
}

.touch-player-option:hover,
.touch-player-option:focus-visible,
.touch-player-option.selected {
  filter: drop-shadow(0 0 12px rgba(91, 241, 255, 0.94));
  outline: none;
  transform: translateY(-4px) scale(1.04);
}

.touch-player-option.selected img {
  filter: saturate(1.2) brightness(1.12);
}

.touch-player-option.selected::after {
  position: absolute;
  inset: 4% 2% 7%;
  border: 4px solid #76f6ff;
  clip-path: polygon(50% 0, 96% 22%, 96% 70%, 50% 100%, 4% 70%, 4% 22%);
  content: "";
  filter: drop-shadow(0 0 8px #3fe7ff);
  pointer-events: none;
}

.touch-wizard-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 64px;
  padding-top: 10px;
}

.touch-wizard-actions-end {
  justify-content: flex-end;
}

.touch-wizard-next,
.touch-wizard-start,
.touch-wizard-back {
  min-width: clamp(150px, 14vw, 250px);
  min-height: clamp(50px, 6vh, 74px);
  padding: 0 34px;
  border: 0;
  color: #fff8c2;
  background: #d19427;
  clip-path: polygon(11% 0, 100% 0, 89% 100%, 0 100%);
  cursor: pointer;
  font-family: "Arial Black", "Microsoft YaHei UI", sans-serif;
  font-size: clamp(20px, 2vw, 34px);
  font-style: italic;
  font-weight: 1000;
  text-shadow: 2px 3px 0 #77500f;
  box-shadow: inset 0 0 0 3px rgba(255, 247, 169, 0.52);
}

.touch-wizard-start {
  min-width: clamp(190px, 18vw, 310px);
  color: #fffbd2;
  background: #c98923;
}

.touch-wizard-back {
  color: #c9f8ff;
  background: rgba(13, 85, 120, 0.84);
  clip-path: polygon(0 0, 89% 0, 100% 100%, 11% 100%);
  font-size: clamp(17px, 1.5vw, 25px);
  text-shadow: 2px 2px 0 #153b5d;
}

.touch-wizard-next:disabled,
.touch-wizard-start:disabled,
.touch-wizard-back:disabled {
  cursor: not-allowed;
  filter: grayscale(0.8) brightness(0.62);
}

.touch-game-step {
  grid-template-rows: auto minmax(0, 1fr) auto;
}

.touch-carousel-shell {
  align-self: center;
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 72px;
  align-items: center;
  width: min(1280px, 94%);
  margin: 0 auto;
}

.touch-game-carousel {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: clamp(18px, 3vw, 56px);
  min-width: 0;
  padding: 26px 12px;
  cursor: grab;
  outline: none;
  touch-action: pan-y;
  user-select: none;
}

.touch-game-carousel:active {
  cursor: grabbing;
}

.touch-carousel-card {
  position: relative;
  justify-self: center;
  width: min(100%, 250px, calc((1 / 2.2) * clamp(160px, 40vh, 360px)));
  aspect-ratio: 1 / 2.2;
  padding: 7px;
  overflow: hidden;
  border: 2px solid rgba(81, 234, 255, 0.72);
  border-radius: 8px;
  color: #eaffff;
  background: #071c34;
  cursor: pointer;
  opacity: 0.7;
  transform: scale(0.82) perspective(900px) rotateY(10deg);
  transition:
    opacity 180ms ease,
    transform 180ms ease,
    filter 180ms ease;
}

.touch-carousel-card.next {
  transform: scale(0.82) perspective(900px) rotateY(-10deg);
}

.touch-carousel-card.current {
  z-index: 2;
  border-color: #fc59e8;
  opacity: 1;
  filter: drop-shadow(0 0 18px rgba(66, 239, 255, 0.7));
  transform: scale(1.06);
}

.touch-carousel-card { min-height: 0; line-height: 0; }
.touch-carousel-card > img { position: absolute; inset: 0; width: 100%; height: 100%; }

.touch-carousel-card img,
.touch-carousel-fallback {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  border-radius: 5px;
  object-fit: fill;
  pointer-events: none;
}

.touch-carousel-fallback {
  color: #8cefff;
  background: #0b5071;
  font-size: 74px;
  font-weight: 900;
}

.touch-carousel-card strong {
  position: absolute;
  right: 7px;
  bottom: 7px;
  left: 7px;
  padding: 12px 8px;
  overflow: hidden;
  color: #eaffff;
  background: rgba(5, 18, 37, 0.84);
  font-size: clamp(16px, 1.7vw, 27px);
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}

.touch-carousel-arrow {
  width: 64px;
  height: 92px;
  border: 0;
  color: #fff48d;
  background: transparent;
  cursor: pointer;
  font-size: 88px;
  font-weight: 900;
  line-height: 1;
  text-shadow: 0 0 12px rgba(255, 220, 79, 0.82);
}

.touch-wizard-warning {
  position: absolute;
  top: 110px;
  right: 12vw;
  left: 14vw;
  margin: 0;
  color: #ffe79e;
  text-align: center;
}

.touch-wizard-empty {
  align-self: center;
  display: grid;
  place-items: center;
  gap: 18px;
  color: #d7f8ff;
  font-size: 20px;
}

.touch-wizard-empty button {
  min-height: 44px;
  padding: 0 22px;
  border: 1px solid #6de9ff;
  border-radius: 5px;
  color: #eaffff;
  background: #0d5778;
  cursor: pointer;
}

.touch-level-step {
  grid-template-rows: auto auto auto minmax(0, 1fr) auto;
  gap: clamp(10px, 1.5vh, 18px);
}

.touch-level-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 22px;
  border-bottom: 2px solid rgba(116, 237, 255, 0.7);
}

.touch-level-heading h1 {
  margin: 0 0 8px;
  overflow: hidden;
  color: #dffbff;
  font-size: clamp(24px, 2.6vw, 44px);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-level-help {
  padding: 7px 18px;
  border: 1px solid #75e6ff;
  color: #d8fbff;
  background: rgba(22, 97, 150, 0.68);
  font-size: clamp(18px, 1.6vw, 27px);
  font-weight: 900;
}

.touch-game-description {
  min-height: 92px;
  padding: 14px 22px;
  border-left: 7px solid #e04dde;
  color: #d8f8ff;
  background: rgba(10, 103, 143, 0.57);
}

.touch-game-description strong {
  display: block;
  color: #ffd2ff;
  font-size: clamp(18px, 1.5vw, 26px);
}

.touch-game-description p {
  display: -webkit-box;
  margin: 8px 0 0;
  overflow: hidden;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.touch-level-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 28px;
}

.touch-level-summary > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 56px;
  padding: 0 20px;
  color: #d6caff;
  background: rgba(4, 48, 77, 0.78);
  font-size: clamp(16px, 1.4vw, 23px);
}

.touch-level-summary strong {
  color: #87fbff;
  white-space: nowrap;
}

.touch-level-picker {
  min-height: 0;
  padding: 14px 20px;
  overflow: auto;
  border: 1px solid rgba(112, 232, 255, 0.72);
  background: rgba(4, 111, 146, 0.45);
}

.touch-level-picker h2 {
  margin: 0 0 12px;
  color: #cbefff;
  font-size: clamp(18px, 1.5vw, 25px);
}

.touch-level-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px 24px;
}

.touch-level-grid button {
  min-height: clamp(42px, 5vh, 58px);
  padding: 0 14px;
  overflow: hidden;
  border: 1px solid transparent;
  color: #8feeff;
  background: transparent;
  cursor: pointer;
  font-size: clamp(15px, 1.25vw, 21px);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-level-grid button:hover,
.touch-level-grid button:focus-visible,
.touch-level-grid button.selected {
  border-color: #bcffff;
  color: #07283f;
  background: #76f4f0;
  outline: none;
  box-shadow: 0 0 14px rgba(105, 244, 255, 0.55);
}

.touch-countdown-step {
  grid-template-rows: minmax(0, 1fr) auto;
  place-items: center;
  padding-top: 8vh;
  text-align: center;
}

.touch-countdown-visual {
  position: relative;
  display: grid;
  place-items: center;
  width: min(47vh, 42vw, 486px);
  aspect-ratio: 1;
}

.touch-countdown-visual img,
.touch-countdown-visual strong {
  grid-area: 1 / 1;
}

.touch-countdown-visual img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.touch-countdown-visual strong {
  color: #b9ffff;
  font-family: "Arial Black", Impact, sans-serif;
  font-size: clamp(72px, 10vw, 164px);
  font-style: italic;
  text-shadow:
    5px 7px 0 #23528d,
    0 0 24px rgba(70, 241, 255, 0.9);
}

.touch-countdown-step p {
  align-self: start;
  margin: 0 0 9vh;
  color: #fffbc6;
  font-size: clamp(22px, 3.2vw, 55px);
  font-weight: 900;
  text-shadow: 0 0 12px rgba(255, 232, 107, 0.7);
}

.touch-game-starting {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  text-align: center;
}

.touch-game-starting > * {
  position: relative;
  z-index: 1;
}

.touch-game-wait-card {
  display: grid;
  justify-items: center;
  gap: 2vh;
  width: min(78vw, 164vh);
  padding: 4vh 2vw;
  border: 1px solid rgba(174, 236, 255, 0.72);
  background: linear-gradient(110deg, rgba(6, 80, 108, 0.76), rgba(5, 38, 81, 0.81));
}

.touch-game-wait-card img {
  width: 100%;
  max-height: 44vh;
  object-fit: contain;
}

.touch-game-starting h1 {
  margin: clamp(8px, 2vh, 24px) 24px 0;
  color: #fff4a8;
  font-size: clamp(34px, 4.2vw, 72px);
  font-weight: 1000;
  text-shadow: 0 0 16px rgba(255, 221, 76, 0.72);
}

.touch-preparing {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  width: 100%;
  height: 100%;
  padding: 28px;
  background: #0a151e;
}

.touch-preparing-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding-bottom: 20px;
}

.touch-preparing-header h1 {
  font-size: 34px;
}

.touch-player-access {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
}

.touch-player-access > span {
  display: grid;
  min-width: 132px;
  padding: 9px 12px;
  border: 1px solid rgba(116, 214, 255, 0.34);
  border-radius: 6px;
  background: rgba(5, 24, 37, 0.72);
}

.touch-player-access small {
  color: #91b8cc;
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.touch-player-access strong {
  color: #f2fbff;
  font-size: 16px;
}

.touch-player-access--center {
  justify-content: center;
}

.touch-participant-progress {
  display: grid;
  gap: 10px;
  width: min(760px, 92vw);
  margin-top: 14px;
}

.touch-participant-progress > strong {
  color: #75e5ff;
  font-size: 24px;
  letter-spacing: 0.08em;
}

.touch-participant-slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.touch-participant-slot {
  display: grid;
  min-height: 54px;
  padding: 8px 10px;
  border: 1px dashed rgba(116, 214, 255, 0.4);
  border-radius: 7px;
  background: rgba(5, 24, 37, 0.55);
}

.touch-participant-slot.accepted {
  border-style: solid;
  border-color: rgba(102, 242, 173, 0.72);
  background: rgba(15, 72, 60, 0.62);
}

.touch-participant-slot span {
  overflow: hidden;
  color: #f2fbff;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-participant-slot small {
  color: #91b8cc;
}

.touch-access-note {
  margin: 8px 0 0;
  color: #ffc979;
  font-size: 12px;
}

.touch-preparing-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 34%);
  gap: 20px;
  min-height: 0;
}

.touch-game-browser {
  min-width: 0;
  overflow: auto;
}

.touch-game-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.touch-game-card {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  min-height: 104px;
  padding: 0;
  overflow: hidden;
  border: 1px solid #233745;
  border-radius: 8px;
  color: #eef8ff;
  text-align: left;
  background: #10212c;
  cursor: pointer;
}

.touch-game-card.selected {
  border-color: #55d1ff;
  box-shadow: inset 0 0 0 2px #55d1ff;
}

.touch-game-card img,
.touch-cover-fallback {
  width: 104px;
  height: auto;
  min-height: 104px;
  object-fit: contain;
  background: #162f3e;
}

.touch-cover-fallback {
  display: grid;
  place-items: center;
  color: #78d8ff;
  font-size: 34px;
  font-weight: 800;
}

.touch-game-copy {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  padding: 14px;
}

.touch-game-copy strong,
.touch-game-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-game-copy small {
  margin-top: 7px;
  color: #9fb3c0;
}

.touch-game-copy em {
  margin-top: 7px;
  color: #ffd166;
  font-size: 12px;
  font-style: normal;
}

.touch-inline-warning {
  margin: 0 0 14px;
  padding: 10px 12px;
  border: 1px solid #705822;
  border-radius: 6px;
  color: #ffe2a0;
  background: #2c2413;
  font-size: 13px;
}

.touch-config {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 22px;
  border: 1px solid #263a47;
  border-radius: 8px;
  background: #0d1b24;
}

.touch-config h2 {
  overflow: hidden;
  font-size: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-field,
.touch-fieldset {
  display: grid;
  gap: 8px;
  margin-top: 20px;
  color: #b8c8d2;
  font-size: 14px;
}

.touch-fieldset {
  padding: 0;
  border: 0;
}

.touch-field input {
  width: 100%;
  height: 44px;
  padding: 0 12px;
  border: 1px solid #304856;
  border-radius: 6px;
  color: #f6fbff;
  background: #071018;
  font-size: 16px;
}

.touch-segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border-radius: 7px;
  background: #071018;
}

.touch-segmented button {
  min-height: 42px;
  border: 0;
  border-radius: 5px;
  color: #91a7b5;
  background: transparent;
  cursor: pointer;
}

.touch-segmented button.active {
  color: #071018;
  background: #70d8ff;
}

.touch-config-actions {
  display: grid;
  grid-template-columns: 1fr 1.2fr;
  gap: 10px;
  margin-top: auto;
  padding-top: 22px;
}

.touch-primary-button,
.touch-secondary-button,
.touch-danger-button,
.touch-text-button {
  min-height: 46px;
  padding: 0 18px;
  border-radius: 7px;
  cursor: pointer;
  font-weight: 750;
}

.touch-primary-button {
  border: 0;
  color: #061119;
  background: #70d8ff;
}

.touch-secondary-button {
  border: 1px solid #35505f;
  color: #d9e8f0;
  background: #112630;
}

.touch-danger-button {
  margin-top: 34px;
  border: 1px solid #8e4552;
  color: #ffc3ca;
  background: #321820;
}

.touch-text-button {
  border: 0;
  color: #a8bbc7;
  background: transparent;
}

button:disabled,
input:disabled,
fieldset:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.touch-empty {
  display: grid;
  place-items: center;
  align-content: center;
  gap: 18px;
  min-height: 260px;
  color: #a8bac5;
}

.touch-live-stats {
  display: flex;
  gap: 12px;
  margin-top: 24px;
}

.touch-live-stats span {
  min-width: 130px;
  padding: 14px 18px;
  border: 1px solid rgba(154, 222, 247, 0.38);
  border-radius: 7px;
  background: rgba(7, 16, 24, 0.72);
}

.touch-live-stats strong {
  margin-left: 8px;
  font-size: 22px;
}

.touch-result-score {
  margin: 26px 0;
  font-size: 72px;
  font-weight: 800;
}

.touch-error {
  position: absolute;
  z-index: 3;
  right: 18px;
  bottom: 18px;
  left: 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 52px;
  padding: 10px 14px;
  border: 1px solid #a54a58;
  border-radius: 7px;
  color: #ffd4d9;
  background: #35151d;
}

.touch-error button {
  border: 0;
  color: #ffffff;
  background: transparent;
  cursor: pointer;
}

.touch-shell button {
  touch-action: manipulation;
}

.touch-game-motion {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.touch-game-motion span {
  position: absolute;
  left: -24vw;
  width: 22vw;
  height: 4px;
  background: #48b6df;
  opacity: 0.42;
  animation: touch-game-scan 4.2s linear infinite;
}

.touch-game-motion span:nth-child(1) {
  top: 24%;
}

.touch-game-motion span:nth-child(2) {
  top: 50%;
  animation-delay: 1.4s;
}

.touch-game-motion span:nth-child(3) {
  top: 76%;
  animation-delay: 2.8s;
}

@keyframes touch-game-scan {
  to {
    transform: translateX(148vw);
  }
}

.touch-exit-edge {
  position: absolute;
  inset: 0 auto 0 0;
  z-index: 12;
  width: 10%;
  border: 0;
  opacity: 0;
  background: transparent;
  cursor: default;
}

.touch-exit-backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(2, 8, 13, 0.86);
}

.touch-exit-keypad {
  width: min(480px, 92vw);
  display: grid;
  gap: 18px;
  padding: 28px;
  border: 1px solid #31556c;
  border-radius: 8px;
  background: #0b1b27;
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.46);
  text-align: center;
}

.touch-exit-keypad h2 {
  margin: 0;
  font-size: 30px;
}

.touch-exit-code {
  min-height: 58px;
  display: grid;
  place-items: center;
  border: 1px solid #29495e;
  border-radius: 6px;
  color: #dff6ff;
  background: #07131c;
  font-size: 34px;
  letter-spacing: 10px;
}
.touch-exit-caret { display:block; width:2px; height:32px; background:currentColor; animation:exit-caret-blink 1s steps(1) infinite; }
@keyframes exit-caret-blink { 50% { opacity:0; } }
@media (prefers-reduced-motion:reduce) { .touch-exit-caret { animation:none; } }

.touch-exit-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.touch-exit-grid button,
.touch-exit-actions button {
  min-height: 64px;
  border: 1px solid #34566b;
  border-radius: 7px;
  color: #eaf8ff;
  background: #112a3a;
  cursor: pointer;
  font-size: 21px;
  font-weight: 720;
}

.touch-exit-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.touch-exit-actions .confirm {
  border-color: #4387aa;
  background: #236783;
}

.touch-exit-error {
  margin: 0;
  color: #ffadb5;
}

.touch-return-idle-backdrop {
  position: absolute;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(2, 8, 18, 0.84);
}

.touch-return-idle-dialog {
  width: min(520px, 92vw);
  padding: 30px;
  border: 1px solid #4aa9cc;
  border-radius: 8px;
  color: #eafaff;
  background: #0a2030;
  box-shadow: 0 26px 80px rgba(0, 0, 0, 0.52);
  text-align: center;
}

.touch-return-idle-dialog h2 {
  margin: 10px 0 0;
  font-size: 30px;
}

.touch-return-idle-dialog > p {
  margin: 14px 0 0;
  color: #bad0dc;
  line-height: 1.55;
}

.touch-return-idle-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 26px;
}

.touch-return-idle-actions button {
  min-height: 54px;
  border: 1px solid #426276;
  border-radius: 6px;
  color: #e6f8ff;
  background: #143347;
  cursor: pointer;
  font-size: 17px;
  font-weight: 800;
}

.touch-return-idle-actions button.confirm {
  border-color: #55c9ed;
  color: #04141c;
  background: #6edcff;
}

.touch-return-idle-actions button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.queue-entry-button {
  margin-top: 22px;
}

.queue-uid-input,
.queue-game-select {
  min-height: 48px;
  padding: 0 12px;
  border: 1px solid #35586e;
  border-radius: 6px;
  color: #eafaff;
  background: #07131c;
  font-size: 18px;
}

.queue-summary-line {
  margin: 0;
  color: #9bdff4;
}

.queue-waiting-list,
.queue-failed-list {
  display: grid;
  gap: 6px;
  color: #b9d6e2;
  font-size: 13px;
  text-align: left;
}

.queue-waiting-list > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.queue-waiting-list button {
  border: 1px solid #526f7f;
  border-radius: 4px;
  color: #d9f6ff;
  background: #153244;
  cursor: pointer;
}

.touch-return-idle-dialog .touch-return-idle-error {
  color: #ffadb8;
}

@media (max-width: 760px) {
  .touch-wizard-screen {
    padding: 20px 24px 18px 82px;
  }

  .touch-wizard-cancel {
    top: 12px;
    right: 140px;
    min-width: 92px;
    min-height: 38px;
  }

  .touch-preparation-step-timeout {
    top: 12px;
    right: 14px;
    min-height: 38px;
    padding: 5px 10px;
  }

  .touch-wizard-heading {
    width: 100%;
  }

  .touch-wizard-heading h1 {
    max-width: calc(100% - 92px);
    font-size: 30px;
  }

  .touch-player-grid {
    column-gap: clamp(4px, 1.5vw, 12px);
    width: 100%;
    overflow: auto;
  }


  .touch-carousel-shell {
    grid-template-columns: 42px minmax(0, 1fr) 42px;
    width: 100%;
  }

  .touch-game-carousel {
    gap: 8px;
  }

  .touch-carousel-arrow {
    width: 40px;
    font-size: 56px;
  }

  .touch-carousel-card {
    padding: 3px;
  }

  .touch-level-summary,
  .touch-level-grid {
    grid-template-columns: 1fr;
  }

  .touch-level-step {
    overflow: auto;
  }

  .touch-level-picker {
    min-height: 240px;
  }

  .touch-preparing {
    padding: 18px;
  }

  .touch-preparing-body {
    grid-template-columns: 1fr;
    overflow: auto;
  }

  .touch-game-browser {
    overflow: visible;
  }

  .touch-game-grid {
    grid-template-columns: 1fr;
  }

  .touch-config {
    min-height: 420px;
  }

  .touch-status-panel h1,
  .touch-idle-prompt {
    font-size: 34px;
  }
}

@media (max-height: 760px) and (min-width: 761px) {
  .touch-wizard-screen {
    padding-top: 18px;
    padding-bottom: 16px;
  }

  .touch-wizard-heading h1 {
    font-size: clamp(30px, 3.5vw, 50px);
  }

  .touch-player-grid {
    gap: 4px 38px;
    padding-top: 4px;
    padding-bottom: 4px;
  }

  .touch-player-option {
    width: min(100%, 205px);
  }

  .touch-carousel-card {
    width: min(100%, 190px);
  }

  .touch-game-description {
    min-height: 72px;
    padding-top: 9px;
    padding-bottom: 9px;
  }

  .touch-level-step {
    gap: 7px;
  }

  .touch-level-grid button {
    min-height: 38px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .touch-idle-prompt.fading {
    animation: none;
  }
}
/* Only active UI surfaces are themed; idle video, prompt and game artwork keep their styles. */
.touch-shell:not([data-state="IDLE"]) {
  color-scheme: dark;
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-config, .touch-game-list, .touch-rank-live-header, .touch-rank-player-card),
.touch-return-idle-dialog,
.touch-exit-keypad {
  border-color: var(--ui-border);
  background: var(--ui-panel);
  box-shadow: var(--ui-shadow);
  border-radius: var(--ui-radius-card);
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-kicker, .touch-wizard-heading > span) {
  color: var(--ui-accent);
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-config input, .touch-config select),
.touch-return-idle-dialog :is(input, select),
.touch-exit-code {
  color: var(--ui-text);
  border-color: var(--ui-border);
  background: var(--ui-input);
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-primary-button, .touch-wizard-next, .touch-wizard-start) {
  color: var(--ui-deep);
  background: var(--ui-gradient);
  border-radius: var(--ui-radius-control);
  clip-path: none;
  box-shadow: var(--ui-glow);
  text-shadow: none;
  font-style: normal;
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-secondary-button, .touch-wizard-back, .touch-wizard-cancel) {
  color: var(--ui-accent);
  background: var(--ui-surface);
  border: 1px solid var(--ui-border-strong);
  border-radius: var(--ui-radius-control);
  clip-path: none;
  text-shadow: none;
  box-shadow: none;
  font-style: normal;
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-wizard-next, .touch-wizard-start, .touch-primary-button):disabled {
  opacity: .45;
  box-shadow: none;
}

.touch-shell:not([data-state="IDLE"]) :is(.touch-participant-slot, .touch-game-card) {
  border-color: var(--ui-border);
  background: var(--ui-panel);
}

.touch-shell:not([data-state="IDLE"]) .touch-game-card.selected {
  border-color: var(--ui-accent);
  box-shadow: var(--ui-selected-shadow);
}

.touch-shell:not([data-state="IDLE"]) .touch-participant-slot.accepted {
  border-color: var(--ui-success);
  background: var(--ui-success-bg);
}

.touch-shell:not([data-state="IDLE"]) :is(button, input, select):focus-visible {
  outline: 2px solid var(--ui-accent);
  outline-offset: 3px;
}
</style>
<style scoped>
.touch-rank-color-step{display:flex;flex-direction:column;gap:20px;min-height:0;padding:40px clamp(24px,6vw,100px)}
.touch-rank-color-players{display:grid;gap:12px;min-height:0;overflow:auto;width:min(100%,1100px);margin:auto}
.touch-rank-color-player{display:grid;grid-template-columns:minmax(140px,1fr) 80px minmax(260px,2fr);align-items:center;gap:20px;padding:12px 18px;border:1px solid var(--ui-border);border-radius:8px}
.touch-rank-color-player strong{overflow-wrap:anywhere;font-size:clamp(16px,1.5vw,24px)}
.touch-rank-color-preview{display:block;width:80px;height:36px;border:1px solid #fff;border-radius:4px}
.touch-rank-color-options{display:flex;flex-wrap:wrap;gap:10px}
.touch-rank-color-options button{width:48px;height:40px;border:2px solid transparent;border-radius:5px;cursor:pointer}
.touch-rank-color-options button[aria-pressed=true]{outline:2px solid #fff;outline-offset:3px}
.touch-rank-color-options button:disabled{opacity:.25;cursor:not-allowed}
.touch-rank-color-step .touch-wizard-actions{flex-shrink:0}
@media(max-width:800px){.touch-rank-color-step{padding:24px 16px}.touch-rank-color-player{grid-template-columns:minmax(100px,1fr) 60px;gap:12px}.touch-rank-color-preview{width:60px}.touch-rank-color-options{grid-column:1/-1}}
</style>

<style scoped>
/* Customer preparation screens share a full-height, framed layout. */
.touch-player-step{grid-template-rows:auto minmax(0,1fr);padding-top:clamp(76px,10vh,120px);}
.touch-player-step .touch-wizard-heading>span{display:none;}
.touch-catalog-layout{display:grid;grid-template-columns:minmax(0,30%) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:clamp(20px,2.4vw,48px);padding:clamp(74px,9vh,100px) clamp(22px,2.4vw,48px) 22px;}
.touch-catalog-layout:has(.touch-category-rail:empty){grid-template-columns:0 minmax(0,1fr);gap:0;}
.touch-catalog-panel{position:relative;display:grid;min-width:0;min-height:0;border:2px solid #b3eef6cc;background:linear-gradient(125deg,#00506bd4,#062944c7);box-shadow:inset 12px 12px 0 #10a2c512,0 0 0 12px #0092bd18;padding:clamp(18px,2vw,36px);}
.touch-catalog-panel:before{content:'';position:absolute;inset:10px;border-top:1px solid #3ce8fb55;pointer-events:none;}
.touch-game-panel{grid-template-rows:auto minmax(0,1fr) auto;gap:12px;}
.touch-game-panel .touch-wizard-heading{width:100%;}
.touch-game-panel .touch-wizard-heading h1{font-size:clamp(28px,3.2vw,62px);margin:0;line-height:1.1;color:#e1ffff;}
.touch-game-panel .touch-carousel-shell{width:100%;min-height:0;height:100%;grid-template-columns:40px minmax(0,1fr) 40px;}
.touch-game-panel .touch-game-carousel{position:relative;display:block;height:100%;min-height:0;padding:0;perspective:1100px;overflow:hidden;}
.touch-game-panel .touch-carousel-card{position:absolute;left:50%;top:50%;max-width:none;width:min(35%,calc((1 / 2.2) * min(49vh,400px)));height:auto;aspect-ratio:1 / 2.2;border-radius:6px;clip-path:none;border-color:#844fbc;padding:7px;opacity:1;filter:brightness(.68);z-index:1;transform:translate(-50%,-50%) rotateY(var(--card-angle,0deg)) scale(var(--card-scale,1));transition:left 360ms ease,transform 360ms ease,opacity 360ms ease,filter 360ms ease;}
.touch-game-panel .touch-carousel-card[data-carousel-offset="-1"]{left:28%;--card-angle:42deg;--card-scale:.86;z-index:3;filter:brightness(.88);}
.touch-game-panel .touch-carousel-card[data-carousel-offset="1"]{left:72%;--card-angle:-42deg;--card-scale:.86;z-index:3;filter:brightness(.88);}
.touch-game-panel .touch-carousel-card[data-carousel-offset="-2"]{left:16%;--card-angle:52deg;--card-scale:.72;z-index:2;filter:brightness(.76);}
.touch-game-panel .touch-carousel-card[data-carousel-offset="2"]{left:84%;--card-angle:-52deg;--card-scale:.72;z-index:2;filter:brightness(.76);}
.touch-game-panel .touch-carousel-card[data-carousel-offset="-3"]{left:7%;--card-angle:62deg;--card-scale:.60;z-index:1;}
.touch-game-panel .touch-carousel-card[data-carousel-offset="3"]{left:93%;--card-angle:-62deg;--card-scale:.60;z-index:1;}
.touch-game-panel .touch-carousel-card.current{z-index:4;opacity:1;--card-angle:0deg;--card-scale:1;filter:drop-shadow(0 0 14px #0af5ff66);border-color:#d866e5;background:#664c9f;animation:touch-current-card-glow 1.8s ease-in-out infinite;}
@keyframes touch-current-card-glow{0%,100%{border-color:#d866e5;box-shadow:0 0 8px #ee72f466,inset 0 0 8px #e76cf433;}50%{border-color:#b4fbff;box-shadow:0 0 24px #30e9ffcc,inset 0 0 16px #30e9ff66;}}
@media(prefers-reduced-motion:reduce){.touch-game-panel .touch-carousel-card{transition:none;}.touch-game-panel .touch-carousel-card.current{animation:none;}}
@media(max-width:1100px){
 .touch-game-panel .touch-carousel-card[data-carousel-offset="-3"],.touch-game-panel .touch-carousel-card[data-carousel-offset="3"]{display:none;}
 .touch-game-panel .touch-carousel-card[data-carousel-offset="-2"]{left:12%;}
 .touch-game-panel .touch-carousel-card[data-carousel-offset="2"]{left:88%;}
}
.touch-game-panel .touch-carousel-card strong{bottom:8px;font-size:clamp(16px,1.8vw,32px);background:linear-gradient(0deg,#051225ef,#06172950);padding:14px 4px;}
.touch-game-panel .touch-carousel-arrow{width:40px;height:70px;font-size:68px;color:#3285c9;text-shadow:none;}
.touch-catalog-panel .touch-wizard-actions{min-height:44px;padding-top:0;gap:16px;}
.touch-catalog-panel .touch-wizard-actions button{min-height:44px;font-size:clamp(16px,1.2vw,24px);min-width:132px;padding:0 24px;}
.touch-category-error{position:absolute;z-index:3;top:70px;left:24px;right:24px;margin:0;padding:10px;color:#ffdb9e;background:#18222eea;}
.touch-category-error button{margin-left:12px;padding:4px 10px;border:1px solid #87eaf7;color:#fff;background:#124b69;cursor:pointer;}
.touch-game-panel .touch-wizard-warning{top:80px;right:20px;left:20px;z-index:3;}
.touch-level-panel{grid-template-rows:minmax(70px,.6fr) auto minmax(0,1fr) auto;gap:clamp(12px,2vh,24px);}
.touch-level-panel .touch-game-description{padding:0;min-height:0;border:0;background:none;overflow:hidden;}
.touch-level-panel .touch-game-description strong{padding:12px 24px;background:linear-gradient(105deg,#d12bca,#733fbab0,#32629700);clip-path:polygon(1% 0,100% 0,99% 100%,0 100%);font-size:clamp(20px,1.7vw,34px);font-style:italic;}
.touch-level-panel .touch-game-description strong span{float:right;font-style:normal;font-size:.7em;opacity:.85;}
.touch-level-panel .touch-game-description p{padding:0 22px;font-size:clamp(14px,1.2vw,22px);line-height:1.5;-webkit-line-clamp:3;}
.touch-level-panel .touch-level-summary{gap:clamp(16px,3vw,52px);}
.touch-level-panel .touch-level-summary>div{min-height:clamp(46px,7vh,78px);font-size:clamp(20px,1.8vw,34px);color:#c979e0;background:#042338c4;clip-path:polygon(2% 0,100% 0,98% 100%,0 100%);}
.touch-level-panel .touch-level-picker{border:0;background:none;padding:0;display:flex;flex-direction:column;overflow:hidden;min-height:0;}
.touch-level-panel .touch-level-picker h2{color:#c779df;font-size:clamp(20px,1.8vw,34px);margin:0 0 10px;font-weight:500;}
.touch-level-panel .touch-level-grid{min-height:0;overflow:auto;background:#88b5d328;gap:0;scrollbar-width:thin;grid-template-columns:repeat(3,minmax(0,1fr));}
.touch-level-panel .touch-level-grid button{min-height:clamp(42px,6vh,70px);font-size:clamp(16px,1.45vw,28px);padding:6px 18px;}
.touch-level-panel .touch-level-grid button.selected{background:#5bc5d7db;color:#062f46;border-color:#b7f2fb;box-shadow:none;}
.touch-scan-step{margin:clamp(76px,9vh,110px) 4vw 3vh;width:92vw;height:calc(100% - clamp(76px,9vh,110px) - 3vh);padding:20px 3vw;grid-template-rows:minmax(0,1fr) auto;gap:12px;border:2px solid #b3f4ff;background:linear-gradient(130deg,#00627aaa,#06395b99);box-shadow:12px 12px 0 #0184ae24;}
.touch-scan-frame{position:relative;display:grid;place-content:center;min-height:0;text-align:center;}
.touch-scan-border{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:#19cfdb;stroke-width:9;opacity:.68;}
.touch-scan-border path:nth-child(2){stroke:#168fe0;stroke-width:3;}
.touch-scan-border path:nth-child(3){stroke:#d7cc9144;stroke-width:2;}
.touch-scan-core{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(30vw,35vh);aspect-ratio:1;background:radial-gradient(circle,#43f3ff77,transparent 70%);filter:drop-shadow(0 0 24px #27e4fe);}
.touch-scan-core i{position:absolute;inset:5%;border:7px solid #25bcf5;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);background:#058bd826;}
.touch-scan-core i:nth-child(2){inset:14%;border-color:#57ecff;background:#23baff22;}
.touch-scan-core i:nth-child(3){inset:28%;border:3px solid #fab8b766;background:transparent;border-radius:50%;clip-path:none;}
.touch-scan-frame h1{z-index:1;margin:0;color:#ffdc83;font-weight:950;font-style:italic;font-size:clamp(34px,5.5vw,100px);text-shadow:0 3px 0 #bd8745,0 0 20px #ffb766aa;}
.touch-scan-frame p{position:relative;z-index:1;margin:20px 0 0;font-size:clamp(18px,2vw,32px);color:#c2f8ff;}
.touch-scan-players{display:flex;justify-content:center;align-items:flex-end;gap:clamp(16px,3vw,50px);min-width:0;padding-bottom:10px;}
.touch-scan-player{display:grid;justify-items:center;gap:8px;min-width:0;width:min(15vw,180px);color:#d9edfc;}
.touch-scan-player svg{width:min(10vw,16vh,140px);aspect-ratio:1;fill:none;stroke:#fff;stroke-width:5;}
.touch-scan-player svg circle:first-child{stroke:#559cf5;}
.touch-scan-player.accepted svg circle:first-child{stroke:#5ef3cd;filter:drop-shadow(0 0 3px #52ffd4);}
.touch-scan-player strong{max-width:100%;font-size:clamp(16px,1.6vw,26px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.touch-scan-player small{font-size:14px;color:#64e6f9;}
.touch-scan-back{position:absolute;bottom:18px;left:20px;border:1px solid #7be0ea70;background:#05334cb8;color:#bdf5ff;padding:10px 20px;cursor:pointer;}
.touch-preparation-step-timeout{clip-path:polygon(25% 0,75% 0,100% 20%,100% 80%,75% 100%,25% 100%,0 80%,0 20%);min-width:64px;min-height:60px;justify-content:center;align-items:center;padding:10px;background:linear-gradient(130deg,#6bd3f5dd,#2f7bbedd);border:0;box-shadow:none;color:white;}
.touch-preparation-step-timeout strong{font-size:30px;color:#fff;text-align:center;}
.touch-preparation-step-timeout small{font-size:12px;}
@media(max-width:760px){
 .touch-catalog-layout{grid-template-columns:minmax(0,26%) minmax(0,1fr);gap:12px;padding:72px 12px 12px;}
 .touch-catalog-panel{padding:12px;}
 .touch-game-panel .touch-game-carousel{padding:0;}

 .touch-game-panel .touch-carousel-shell{grid-template-columns:26px minmax(0,1fr) 26px;}
 .touch-game-panel .touch-carousel-arrow{width:26px;font-size:48px;}
 .touch-game-panel .touch-wizard-heading h1{font-size:25px;max-width:none;}
 .touch-level-panel{grid-template-rows:minmax(65px,.4fr) auto minmax(0,1fr) auto;}
 .touch-level-panel .touch-level-summary{grid-template-columns:1fr;gap:5px;}
 .touch-level-panel .touch-level-grid{grid-template-columns:repeat(2,minmax(0,1fr));}
 .touch-catalog-panel .touch-wizard-actions button{min-width:0;padding:0 14px;}
 .touch-level-panel .touch-level-picker{min-height:0;}
 .touch-scan-back{bottom:8px;left:8px;padding:7px;}
}
</style>

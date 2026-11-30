import { unwrapBackendData } from "./gameFlowState.js";
import { normalizeLevelOption } from "./simpleLevelOptions.js";

export const TOUCH_PLAYER_COUNTS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const MAX_PLAYER_COUNT = 2147483647; // Java Integer used by the preparation API.
export const TOUCH_GAME_COUNTDOWN_SECONDS = 5;
export function normalizeTouchReadyCountdownSeconds(value) {
  return Number.isInteger(value) && value >= 1 && value <= 3600
    ? value
    : TOUCH_GAME_COUNTDOWN_SECONDS;
}
export const TOUCH_PREPARATION_STEP_TIMEOUT_SECONDS = 20;
export function normalizeTouchPreparationTimeoutSeconds(value) {
  const seconds = Number(value);
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600
    ? seconds
    : TOUCH_PREPARATION_STEP_TIMEOUT_SECONDS;
}
export const TOUCH_PREPARATION_TIMED_STEPS = Object.freeze([
  "players",
  "wristband",
  "game",
  "colors",
  "level",
]);

export function isTouchPreparationStepTimeoutActive({
  presentationMode,
  runtimeView,
  sessionId,
  step,
} = {}) {
  return Boolean(
    presentationMode === "game" &&
      runtimeView === "PREPARING" &&
      sessionId &&
      TOUCH_PREPARATION_TIMED_STEPS.includes(step),
  );
}

export function isTouchPreparationStepTimeoutCurrent(expected, current) {
  return Boolean(
    expected?.sessionId &&
      expected.sessionId === current?.sessionId &&
      expected.step === current?.step &&
      isTouchPreparationStepTimeoutActive(current),
  );
}

export function normalizeTouchPlayerCount(value, fallback = 1) {
  const number = Number(value);
  if (Number.isInteger(number) && number >= 1 && number <= MAX_PLAYER_COUNT) {
    return number;
  }
  const fallbackNumber = Number(fallback);
  return Number.isInteger(fallbackNumber) && fallbackNumber >= 1 && fallbackNumber <= MAX_PLAYER_COUNT
    ? fallbackNumber
    : 1;
}

export function hasRequiredWristbandParticipants(participants, userCount) {
  const required = normalizeTouchPlayerCount(userCount, 1);
  const accepted = Array.isArray(participants)
    ? participants.filter((participant) => participant?.access?.uid).length
    : 0;
  return accepted === required;
}

export function wrapTouchCarouselIndex(index, itemCount) {
  const count = Math.max(0, Math.floor(Number(itemCount) || 0));
  if (!count) return 0;
  const normalized = Math.floor(Number(index) || 0) % count;
  return normalized < 0 ? normalized + count : normalized;
}

export function moveTouchCarousel(index, offset, itemCount) {
  return wrapTouchCarouselIndex(
    Math.floor(Number(index) || 0) + Math.floor(Number(offset) || 0),
    itemCount,
  );
}

export function touchCarouselSlots(items, activeIndex) {
  const source = Array.isArray(items) ? items : [];
  if (!source.length) return [];
  const center = wrapTouchCarouselIndex(activeIndex, source.length);
  const left = Math.min(3, Math.floor((source.length - 1) / 2));
  const right = Math.min(3, Math.ceil((source.length - 1) / 2));
  return Array.from({ length: left + right + 1 }, (_, position) => position - left).map((offset) => {
    const index = moveTouchCarousel(center, offset, source.length);
    return {
      item: source[index],
      index,
      offset,
      key: String(source[index]?.id ?? index),
    };
  });
}

export function normalizeTouchGameDocument(value, fallback = {}) {
  const source = unwrapBackendData(value);
  const document = source && typeof source === "object" ? source : {};
  const levels = Array.isArray(document.levels)
    ? document.levels.map((level, index) => ({
        index,
        label: String(level?.label || `Level ${index + 1}`),
        option: normalizeLevelOption(level?.option),
      }))
    : [];
  return {
    id: finiteNumber(document.id ?? fallback.id),
    name: String(document.name || fallback.name || "Game"),
    description: String(document.description || "").trim(),
    playIntroVideo: String(document.commonConfig?.playIntroVideo || '').trim(),
    globalTimeLimit: Boolean(document.globalTimeLimit),
    globalTimeLimitValue: positiveInteger(document.globalTimeLimitValue),
    globalLifeLimit: Boolean(document.globalLifeLimit),
    globalLifeLimitValue: positiveInteger(document.globalLifeLimitValue),
    ...(Array.isArray(document.palette) ? { palette: document.palette.slice(0, 6) } : {}),
    levels,
  };
}

export function createTouchCountdown({
  seconds = TOUCH_GAME_COUNTDOWN_SECONDS,
  onTick,
  onComplete,
  schedule = (callback) => window.setTimeout(callback, 1000),
  cancelSchedule = (timer) => window.clearTimeout(timer),
} = {}) {
  let remaining = Math.max(1, Math.floor(Number(seconds) || TOUCH_GAME_COUNTDOWN_SECONDS));
  let timer = null;
  let cancelled = false;

  const advance = () => {
    if (cancelled) return;
    remaining -= 1;
    if (remaining <= 0) {
      onComplete?.();
      return;
    }
    onTick?.(remaining);
    timer = schedule(advance);
  };

  onTick?.(remaining);
  timer = schedule(advance);

  return () => {
    cancelled = true;
    if (timer !== null) {
      cancelSchedule(timer);
      timer = null;
    }
  };
}

export function createTouchPreparationStepTimeout({
  seconds = TOUCH_PREPARATION_STEP_TIMEOUT_SECONDS,
  onTick,
  onTimeout,
  schedule,
  cancelSchedule,
} = {}) {
  return createTouchCountdown({
    seconds: normalizeTouchPreparationTimeoutSeconds(seconds),
    onTick,
    onComplete: () => {
      onTick?.(0);
      onTimeout?.();
    },
    schedule,
    cancelSchedule,
  });
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

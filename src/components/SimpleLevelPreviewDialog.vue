<script setup>
import { gridLineWidth } from "../lib/simpleGridLines.js";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  advanceLevelPreviewState,
  createLevelPreviewState,
  drawLevelPreviewFrame,
  normalizePreviewRepeatTimes,
  SIMPLE_TICK_MS,
} from "../lib/simpleLevelPreview.js";

const props = defineProps({
  snapshot: {
    type: Object,
    required: true,
  },
});
const emit = defineEmits(["close"]);
const { t } = useI18n({ useScope: "global" });

const canvasRef = ref(null);
const stageRef = ref(null);
const playbackState = ref(createLevelPreviewState(props.snapshot.frames));
let timer = null;
let resizeObserver = null;

const frames = computed(() => props.snapshot.frames || []);
const currentFrame = computed(() => {
  if (!playbackState.value) {
    return null;
  }
  return frames.value[playbackState.value.frameIndex] || null;
});
const currentRepeatTotal = computed(() => normalizePreviewRepeatTimes(currentFrame.value?.repeatTimes));

onMounted(() => {
  resizeObserver = new ResizeObserver(drawCurrentFrame);
  if (stageRef.value) resizeObserver.observe(stageRef.value);
  restartPlayback();
});

onBeforeUnmount(() => {
  stopPlayback();
  resizeObserver?.disconnect();
});

watch(
  () => props.snapshot,
  () => restartPlayback(),
);

watch(
  () => playbackState.value?.frameIndex,
  () => void nextTick(drawCurrentFrame),
);

function restartPlayback() {
  stopPlayback();
  playbackState.value = createLevelPreviewState(frames.value);
  void nextTick(drawCurrentFrame);
  if (!playbackState.value) {
    return;
  }
  timer = window.setInterval(() => {
    playbackState.value = advanceLevelPreviewState(playbackState.value, frames.value);
  }, SIMPLE_TICK_MS);
}

function stopPlayback() {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

function drawCurrentFrame() {
  const canvas = canvasRef.value;
  const frame = currentFrame.value;
  if (!canvas || !frame) {
    return;
  }
  const width = props.snapshot.width;
  const height = props.snapshot.height;
  const stage = stageRef.value;
  if (!stage) return;
  const style = window.getComputedStyle(stage);
  const availableWidth = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const availableHeight = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const ratio = window.devicePixelRatio || 1;
  const cellSize = Math.max(2, Math.floor(Math.min(availableWidth / width, availableHeight / height) * ratio));
  const displayScale = Math.min(availableWidth / (width * cellSize), availableHeight / (height * cellSize), 1 / ratio);
  canvas.style.width = `${width * cellSize * displayScale}px`;
  canvas.style.height = `${height * cellSize * displayScale}px`;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    return;
  }
  drawLevelPreviewFrame(context, frame, props.snapshot, cellSize, gridLineWidth(ratio));
}

function close() {
  emit("close");
}
</script>

<template>
  <Teleport to="body">
    <div class="simple-level-preview-backdrop" @click.self="close">
      <section
        class="simple-level-preview-dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="t('simple.levelPreviewTitle')"
        @keydown.esc="close"
      >
        <header>
          <div>
            <h2>{{ t("simple.levelPreviewTitle") }}</h2>
            <p v-if="snapshot.label">{{ snapshot.label }}</p>
          </div>
          <button autofocus type="button" :aria-label="t('simple.closePreview')" @click="close">×</button>
        </header>

        <div v-if="playbackState" ref="stageRef" class="simple-level-preview-stage">
          <canvas
            ref="canvasRef"
            class="simple-level-preview-canvas"
            :aria-label="t('simple.levelPreviewCanvas')"
          ></canvas>
        </div>
        <p v-else class="simple-level-preview-empty">{{ t("simple.levelPreviewEmpty") }}</p>

        <footer v-if="playbackState" aria-live="off">
          <strong>{{ t("simple.levelPreviewFrameProgress", {
            current: playbackState.frameIndex + 1,
            total: frames.length,
          }) }}</strong>
          <span>{{ t("simple.levelPreviewRepeatProgress", {
            current: playbackState.repeatIndex + 1,
            total: currentRepeatTotal,
          }) }}</span>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.simple-level-preview-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--ui-overlay);
}

.simple-level-preview-dialog {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: min(1140px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  padding: 18px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-dialog);
  background: var(--ui-elevated);
  box-shadow: var(--ui-shadow);
}

.simple-level-preview-dialog header,
.simple-level-preview-dialog footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.simple-level-preview-dialog h2,
.simple-level-preview-dialog p {
  margin: 0;
}

.simple-level-preview-dialog h2 {
  color: var(--ui-text);
  font-size: 1rem;
}

.simple-level-preview-dialog header p {
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 0.78rem;
}

.simple-level-preview-dialog header button {
  width: 34px;
  height: 34px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-text-secondary);
  background: var(--ui-elevated);
  cursor: pointer;
  font-size: 1.25rem;
}

.simple-level-preview-stage {
  flex: 0 1 auto;
  height: min(93vh, 930px);
  max-height: calc(100vh - 150px);
  min-height: 0;
  display: grid;
  place-items: center;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  background: var(--ui-surface);
  overflow: hidden;
  pointer-events: none;
  user-select: none;
}

.simple-level-preview-canvas {
  display: block;
  max-width: 100%;
  max-height: 100%;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  pointer-events: none;
}

.simple-level-preview-dialog footer {
  color: var(--ui-text-secondary);
  font-size: 0.84rem;
}

.simple-level-preview-dialog footer strong {
  color: var(--ui-text);
}

.simple-level-preview-empty {
  display: grid;
  min-height: min(360px, 55vh);
  place-items: center;
  color: var(--ui-muted);
}
</style>

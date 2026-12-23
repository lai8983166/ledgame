<script setup>
import { GAME_FIELD_DIMENSION_MAX, gameFieldDimensionsValid } from '../lib/gameFieldDimensions.js';
import { MAX_PLAYER_COUNT } from '../lib/touchGamePreparation.js';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { isComposingEvent } from "../lib/dialogInput.js";
import MediaPickerDialog from "./MediaPickerDialog.vue";
import MediaResourceButton from './MediaResourceButton.vue';
import EditorSaveDialog from './EditorSaveDialog.vue';
import { requiredGlobalConfigFields, requiredEditorFields } from '../lib/editorRequiredFields.js';

const props = defineProps({
  config: { type: Object, required: true },
  categories: { type: Array, default: () => [] },
  saving: { type: Boolean, default: false },
  error: { type: String, default: "" },
  rank: { type: Boolean, default: false },
  embedded: { type: Boolean, default: false },
});
const emit = defineEmits(["cancel", "save"]);
const { t } = useI18n();

const dialogRef = ref(null);
const draft = ref({});
let savedDraft = "";
function getDraft() { return JSON.parse(JSON.stringify(draft.value)); }
function markSaved() { savedDraft = JSON.stringify(draft.value); }
function hasChanges() { return savedDraft !== JSON.stringify(draft.value); }
defineExpose({ getDraft, hasChanges, markSaved });
const saveError = ref('');
const picker = ref(null); // { path, accept, title } when a media picker is open
const audioPlayer = ref(null); // { name, url } when the audio player modal is open

const sections = computed(() => {
  const result = [
  {
    title: t("globalConfig.basicInfo"),
    columns: 1,
    fields: [
      { label: t("globalConfig.cover"), path: "cover", kind: "media", accept: "image", marked: true },
      { label: t("globalConfig.type"), path: "type", kind: "game-type" },
      { label: t("globalConfig.name"), path: "name", kind: "text" },
      { label: t("simple.description"), path: "description", kind: "text" },
      { label: t("simple.remark"), path: "remark", kind: "text" },
      { label: t("simple.width"), path: "siteSizeWidth", kind: "number", min: 1, max: GAME_FIELD_DIMENSION_MAX, step: 1, marked: true },
      { label: t("simple.height"), path: "siteSizeHeight", kind: "number", min: 1, max: GAME_FIELD_DIMENSION_MAX, step: 1, marked: true },
      { label: t('rank.minPlayers'), path: props.rank ? 'minPlayers' : 'commonConfig.minPlayers', kind: 'number', min: 1, max: props.rank ? 6 : MAX_PLAYER_COUNT, step: 1, optional: true },
      { label: t('rank.maxPlayers'), path: props.rank ? 'maxPlayers' : 'commonConfig.maxPlayers', kind: 'number', min: 1, max: props.rank ? 6 : MAX_PLAYER_COUNT, step: 1, optional: true },
      { label: t("globalConfig.firstCatalog"), path: "firstCatalog", kind: "category", marked: true },
      { label: t("management.childModeVisible"), path: "childModeVisible", kind: "checkbox" },
    ],
  },
  {
    title: t("globalConfig.timeLimit"),
    fields: [
      { label: t("globalConfig.enableTimeLimit"), path: "globalTimeLimit", kind: "checkbox", marked: true },
      { label: t("globalConfig.timeLimitSeconds"), path: "globalTimeLimitValue", kind: "number", marked: true },
    ],
  },
  {
    title: t("globalConfig.lifeMode"),
    hideTitle: true,
    fields: [
      { label: t("globalConfig.lifeMode"), path: "globalLifeLimit", kind: "life-mode" },
      ...(draft.value.globalLifeLimit ? [{ label: t("globalConfig.totalLife"), path: "globalLifeLimitValue", kind: "number", min: 1 }] : []),
    ],
  },
  {
    title: t("globalConfig.soundEffects"),
    fields: [
      { label: t("globalConfig.idleBgm"), path: "audio.globalBackgroundSound", kind: "media", accept: "audio" },
      { label: t("globalConfig.scoreSound"), path: "audio.scoreSound", kind: "media", accept: "audio", marked: true },
      { label: t("globalConfig.injurySound"), path: "audio.injurySound", kind: "media", accept: "audio", marked: true },
      ...(!props.rank ? [{ label: t("globalConfig.doubleSound"), path: "audio.purpleSound", kind: "media", accept: "audio", marked: true }] : []),
    ],
  },
  {
    title: t("globalConfig.voice"),
    fields: [
      { label: t('gameIntro.gameplayIntro'), path: 'commonConfig.playIntroVideo', kind: 'media', accept: 'video' },
      { label: t("globalConfig.gameStartVoice"), path: "commonConfig.gameStartAudio", kind: "media", accept: "audio", marked: true },
      { label: t("globalConfig.gameSuccessVoice"), path: "commonConfig.gameEndSuccessAudio", kind: "media", accept: "audio", marked: true },
      { label: t("globalConfig.gameFailureVoice"), path: "commonConfig.gameEndFailAudio", kind: "media", accept: "audio", marked: true },
      { label: t("globalConfig.levelPassVoice"), path: "commonConfig.levelPassAudio", kind: "media", accept: "audio", marked: true },
      { label: t("globalConfig.levelRestartVoice"), path: "commonConfig.levelRestartAudio", kind: "media", accept: "audio", marked: true },
    ],
  },
  {
    title: t("globalConfig.animations"),
    columns: 3,
    fields: [
      { label: t("globalConfig.idleAnimation"), path: "gif.standby", kind: "media", accept: "image", marked: true },
      { label: t("globalConfig.levelSettlementAnimation"), path: "gif.levelSettlement", kind: "media", accept: "image" },
      { label: t("globalConfig.levelFailureAnimation"), path: "gif.levelFailure", kind: "media", accept: "image" },
      { label: t("globalConfig.gameFailureAnimation"), path: "gif.gameFailure", kind: "media", accept: "image", marked: true },
      { label: t("globalConfig.gameCompleteAnimation"), path: "gif.gameOver", kind: "media", accept: "image", marked: true },
    ],
  },
  ];
  if (!props.rank) return result;
  const shared = result.filter(section => section.title !== t('globalConfig.lifeMode'));
  for (const section of shared) {
    section.fields = section.fields.filter(field => field.path !== 'remark').map(field => ({ ...field, marked: ['name','siteSizeWidth','siteSizeHeight'].includes(field.path) }));
  }
  shared.push({ title:t('rank.playerColors'), columns:3, fields: (draft.value.palette || []).map((_,index) => ({ label:`${index+1}P`, path:`palette.${index}`, kind:'color' })) });
  return shared;
});

function gridStyle(section) {
  const columns = Number(section?.columns) > 0 ? section.columns : 2;
  return { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` };
}

function getPath(path) {
  return path.split(".").reduce((acc, key) => (acc == null ? acc : acc[key]), draft.value);
}
function setPath(path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const target = keys.reduce((acc, key) => {
    if (acc[key] == null || typeof acc[key] !== "object") {
      acc[key] = {};
    }
    return acc[key];
  }, draft.value);
  target[last] = value;
}

function resetDraft() {
  const source = props.config || {};
  draft.value = {
    cover: source.cover ?? "",
    type: source.type ?? "",
    mode: source.mode ?? "",
    name: source.name ?? "",
    description: source.description ?? '',
    remark: source.remark ?? '',
    siteSizeWidth: source.siteSizeWidth ?? '',
    siteSizeHeight: source.siteSizeHeight ?? '',
    firstCatalog: source.firstCatalog ?? "",
    childModeVisible: source.childModeVisible !== false,
    globalTimeLimit: Boolean(source.globalTimeLimit),
    globalTimeLimitValue: source.globalTimeLimitValue ?? 0,
    globalLifeLimit: Boolean(source.globalLifeLimit),
    globalLifeLimitValue: source.globalLifeLimitValue ?? 20,
    audio: { ...(source.audio || {}) },
    gif: { ...(source.gif || {}) },
    commonConfig: { ...(source.commonConfig || {}) },
    ...(props.rank ? { minPlayers: source.minPlayers ?? null, maxPlayers:source.maxPlayers ?? null, palette:[...(source.palette || [])] } : {}),
  };
  draft.value = getDraft();
  markSaved();
}

function openPicker(field) {
  if (props.saving) {
    return;
  }
  picker.value = { path: field.path, accept: field.accept, title: field.label };
}

function applyPickerValue(relativePath) {
  if (picker.value) {
    setPath(picker.value.path, relativePath);
  }
  picker.value = null;
}

function clearMedia(field) {
  setPath(field.path, "");
}

function buildMediaPreviewUrl(relativePath) {
  if (!relativePath) {
    return "";
  }
  return `led-media://preview/${relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

function openAudioPlayer(field) {
  const value = getPath(field.path);
  if (!value || props.saving) {
    return;
  }
  audioPlayer.value = { name: value.split("/").pop(), label: field.label, url: buildMediaPreviewUrl(value) };
}

function handleSave() {
  if (!canSave.value) return;
  const missing = props.rank ? requiredEditorFields(draft.value, true) : requiredGlobalConfigFields(draft.value);
  if (missing.length) {
    saveError.value = t('editorSave.required') + '\n' + missing.map(field => t(field.label)).join('\n');
    return;
  }
  if (!gameFieldDimensionsValid(draft.value)) {
    saveError.value = t('editorSave.invalid') + '\n' + t('editorSave.fieldDimensions');
    return;
  }
  if (lifeError.value || (draft.value.globalTimeLimit && (!Number.isInteger(draft.value.globalTimeLimitValue) || draft.value.globalTimeLimitValue <= 0))) {
    saveError.value = t('editorSave.invalid') + '\n' + t('simple.levelLimitPositive');
    return;
  }
  emit("save", JSON.parse(JSON.stringify(draft.value)));
}

const lifeError = computed(() => draft.value.globalLifeLimit &&
  (!Number.isInteger(draft.value.globalLifeLimitValue) || draft.value.globalLifeLimitValue <= 0));
const canSave = computed(() => !props.saving);

function handleKeydown(event) {
  if (isComposingEvent(event)) return;
  if (props.embedded) return;
  if (picker.value) {
    return;
  }
  if (saveError.value) return;
  if (event.key === "Escape") {
    if (audioPlayer.value) {
      audioPlayer.value = null;
      return;
    }
    if (!props.saving) {
      emit("cancel");
    }
    return;
  }
  if (event.key !== "Tab") {
    return;
  }
  const focusable = [...(dialogRef.value?.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled)") || [])];
  if (!focusable.length) {
    event.preventDefault();
    dialogRef.value?.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

watch(() => props.config, resetDraft, { immediate: true });

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
  if (!props.embedded) nextTick(() => dialogRef.value?.focus());
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <div :class="embedded ? 'global-config-page' : 'global-config-backdrop'" @mousedown.self="!embedded && !saving && !picker && emit('cancel')">
    <section
      ref="dialogRef"
      class="global-config-dialog"
      :role="embedded ? 'region' : 'dialog'"
      :aria-modal="embedded ? undefined : true"
      aria-labelledby="global-config-title"
      tabindex="-1"
    >
      <header class="global-config-header">
        <div>
          <h2 id="global-config-title">{{ t("globalConfig.title") }}</h2>
        </div>
        <button v-if="!embedded" class="inline-symbol-button" type="button" :title="t('common.close')" :disabled="saving" @click="emit('cancel')">×</button>
      </header>

      <div class="global-config-body">
        <section v-for="section in sections" :key="section.title" class="global-config-section">
          <h3 v-if="!section.hideTitle">{{ section.title }}</h3>
          <div class="global-config-fields" :style="gridStyle(section)">
            <component :is="field.path === 'commonConfig.playIntroVideo' ? 'div' : 'label'"
              v-for="field in section.fields"
              :key="field.path"
              class="global-config-field"
            >
              <span class="global-config-label" :class="{ 'editor-required-label': field.marked }">{{ field.label }}</span>

              <input v-if="field.kind === 'game-type'" class="global-config-game-type" type="text" disabled :value="t(draft.type === 'rank' ? 'gameCreation.ranked' : 'gameCreation.entertainment')" />
              <input v-else-if="field.kind === 'color'" type="color" :value="getPath(field.path)" :disabled="saving" @input="setPath(field.path, $event.target.value)" />
              <input
                v-else-if="field.kind === 'text'"
                type="text"
                :value="getPath(field.path)"
                :disabled="saving"
                @input="setPath(field.path, $event.target.value)"
              />

              <select
                v-else-if="field.kind === 'category'"
                :value="props.categories.some((category) => String(category.id) === String(getPath(field.path))) ? String(getPath(field.path)) : ''"
                :disabled="saving"
                @change="setPath(field.path, $event.target.value)"
              >
                <option value="">{{ t("gameCategories.unassigned") }}</option>
                <option v-for="category in props.categories" :key="category.id" :value="String(category.id)">
                  {{ category.name }}
                </option>
              </select>

              <input
                v-else-if="field.kind === 'number'"
                type="number"
                :min="field.min ?? 0"
                :max="field.max"
                :step="field.step ?? 1"
                :value="getPath(field.path)"
                :disabled="saving"
                @input="setPath(field.path, $event.target.value === '' ? (field.optional ? null : '') : Number($event.target.value))"
              />

              <select v-else-if="field.kind === 'life-mode'" :value="String(Boolean(draft.globalLifeLimit))" :disabled="saving" @change="draft.globalLifeLimit = $event.target.value === 'true'">
                <option value="false">{{ t('globalConfig.entertainment') }}</option>
                <option value="true">{{ t('globalConfig.challenge') }}</option>
              </select>

              <label v-else-if="field.kind === 'checkbox'" class="global-config-checkbox">
                <input
                  type="checkbox"
                  :checked="Boolean(getPath(field.path))"
                  :disabled="saving"
                  @change="setPath(field.path, $event.target.checked)"
                />
                <span>{{ t(getPath(field.path) ? "globalConfig.enabled" : "globalConfig.disabled") }}</span>
              </label>

              <MediaResourceButton v-else-if="field.path === 'commonConfig.playIntroVideo'" id="global-gameplay-intro"
                :value="getPath(field.path) || ''" :label="field.label" accept="video" :context-key="config" :disabled="saving"
                @select="openPicker(field)" @clear="clearMedia(field)" />
              <template v-else-if="field.kind === 'media'">
                <div class="global-config-media">
                  <input
                    type="text"
                    class="global-config-media-value"
                    :value="getPath(field.path) || ''"
                    :placeholder="t('globalConfig.notSelected')"
                    readonly
                    :disabled="saving"
                  />
                  <button class="soft-button compact-button" type="button" :disabled="saving" @click="openPicker(field)">{{ t("globalConfig.choose") }}</button>
                  <button
                    v-if="field.accept === 'audio' || field.accept === 'video'"
                    class="soft-button compact-button"
                    type="button"
                    :disabled="saving || !getPath(field.path)"
                    :title="t('globalConfig.clear')"
                    @click="clearMedia(field)"
                  >{{ t("globalConfig.clear") }}</button>
                  <button
                    v-if="field.accept === 'audio'"
                    class="soft-button compact-button"
                    type="button"
                    :title="t('globalConfig.previewAudio')"
                    :disabled="saving || !getPath(field.path)"
                    @click="openAudioPlayer(field)"
                  >▶ {{ t("globalConfig.previewAudio") }}</button>
                </div>
                <div v-if="field.accept === 'image' && field.path === 'cover'" class="global-config-cover-preview">
                  <img v-if="getPath(field.path)" :src="buildMediaPreviewUrl(getPath(field.path))" :alt="getPath(field.path)" />
                  <span v-else class="global-config-inline-preview-placeholder">{{ t("globalConfig.notSelected") }}</span>
                </div>
                <div v-else-if="field.accept === 'image'" class="global-config-inline-preview">
                  <img v-if="getPath(field.path)" :src="buildMediaPreviewUrl(getPath(field.path))" :alt="getPath(field.path)" />
                  <span v-else class="global-config-inline-preview-placeholder">{{ t("globalConfig.notSelected") }}</span>
                </div>
                <video v-else-if="field.accept === 'video' && getPath(field.path)" class="global-config-video-preview" :key="getPath(field.path)" :src="buildMediaPreviewUrl(getPath(field.path))" :aria-label="field.label" preload="none" controls playsinline />
              </template>
              <small v-if="field.path === 'globalLifeLimitValue' && lifeError" class="global-config-error">{{ t('globalConfig.lifePositive') }}</small>
            </component>
          </div>
        </section>
      </div>

      <p v-if="error" class="global-config-error">{{ error }}</p>

      <footer v-if="!embedded" class="global-config-actions">
        <button class="soft-button" type="button" :disabled="saving" @click="emit('cancel')">{{ t("common.cancel") }}</button>
        <button class="action-button primary" type="button" :disabled="!canSave" @click="handleSave">
          {{ t(saving ? "globalConfig.saving" : "common.save") }}
        </button>
      </footer>
    </section>

    <EditorSaveDialog v-if="saveError" :message="saveError" failed @close="saveError = ''" />
    <MediaPickerDialog
      v-if="picker"
      :accept="picker.accept"
      :current-value="getPath(picker.path) || ''"
      :title="picker.title"
      @cancel="picker = null"
      @select="applyPickerValue"
    />

    <div v-if="audioPlayer" class="audio-player-backdrop" @mousedown.self="audioPlayer = null">
      <section class="audio-player-dialog" role="dialog" aria-modal="true" :aria-label="audioPlayer.label">
        <header class="audio-player-header">
          <div>
            <h3>{{ audioPlayer.label }}</h3>
            <p>{{ audioPlayer.name }}</p>
          </div>
          <button class="inline-symbol-button" type="button" :title="t('common.close')" @click="audioPlayer = null">×</button>
        </header>
        <audio :src="audioPlayer.url" controls autoplay></audio>
      </section>
    </div>
  </div>
</template>

<style scoped>
.global-config-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--ui-overlay);
}

.global-config-dialog {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 16px;
  width: min(1080px, 100%);
  height: min(900px, 94vh);
  padding: 22px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-dialog);
  background: var(--ui-elevated);
  box-shadow: var(--ui-shadow);
  outline: none;
}

.global-config-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.global-config-header h2 {
  margin: 0;
  color: var(--ui-text);
  font-size: var(--config-title-size);
  font-weight: 680;
}

.global-config-header p {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: var(--config-body-size);
}

.global-config-body {
  display: grid;
  gap: 18px;
  min-height: 0;
  padding-right: 4px;
  overflow: auto;
}

.global-config-section {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface);
}

.global-config-section h3 {
  margin: 0 0 10px;
  color: var(--ui-text);
  font-size: var(--config-section-size);
  font-weight: 680;
}

.global-config-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.global-config-field {
  display: grid;
  gap: 6px;
  color: var(--ui-text-secondary);
  font-size: var(--config-body-size);
  font-weight: 650;
}

.global-config-field input[type="text"],
.global-config-field input[type="number"],
.global-config-field select {
  width: 240px;
  max-width: 100%;
  min-height: 38px;
  padding: 0 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-input);
  box-shadow: var(--ui-inset);
  color: var(--ui-text-secondary);
  font-size: var(--config-body-size);
}

.global-config-field input[type="number"] {
  width: 140px;
}

.global-config-media {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  gap: 6px;
  align-items: center;
}

.global-config-media-value {
  min-height: 38px;
  padding: 0 10px;
  border-radius: 12px;
  background: var(--ui-surface);
  color: var(--ui-text-secondary);
  font-size: var(--config-body-size);
  box-shadow: var(--ui-shadow);
}

.global-config-media input.global-config-media-value {
  width: 100%;
  min-width: 0;
}

.global-config-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-text-secondary);
  font-size: var(--config-body-size);
  font-weight: 600;
}

.global-config-error {
  margin: 0;
  color: var(--ui-error);
  font-size: var(--config-body-size);
}

.global-config-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}

.global-config-video-preview { display:block; width:100%; max-height:180px; object-fit:contain; background:#000; }
.global-config-inline-preview {
  width: 150px;
  height: 150px;
  display: grid;
  place-items: center;
  justify-self: center;
  background: var(--ui-surface);
  border-radius: 8px;
  overflow: hidden;
}

.global-config-inline-preview img {
  width: 150px;
  height: 150px;
  object-fit: contain;
  image-rendering: pixelated;
}

.global-config-inline-preview-placeholder {
  color: var(--ui-text-secondary);
  font-size: var(--config-body-size);
}

.global-config-cover-preview {
  display: grid;
  place-items: center;
  height: 240px;
  min-height: 0;
}

.global-config-cover-preview img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  min-height: 0;
  object-fit: contain;
  margin: 0 auto;
  border-radius: 8px;
}

.audio-player-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1150;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--ui-overlay);
}

.audio-player-dialog {
  display: grid;
  gap: 16px;
  width: min(420px, 100%);
  padding: 18px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-dialog);
  background: var(--ui-elevated);
  box-shadow: var(--ui-shadow);
}

.audio-player-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.audio-player-header h3 {
  margin: 0;
  color: var(--ui-text);
  font-size: 15px;
  font-weight: 680;
}

.audio-player-header p {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.audio-player-dialog audio {
  width: 100%;
}
.global-config-page { height:100%; min-height:0; min-width:0; }
.global-config-field input.global-config-game-type:disabled { background:#151a22; color:#8b95a5; cursor:not-allowed; opacity:1; }
.global-config-page > .global-config-dialog { width:100%; height:100%; max-height:none; box-sizing:border-box; grid-template-rows:auto minmax(0,1fr); box-shadow:none; }
</style>

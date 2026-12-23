<script setup>
import { DEFAULT_NAVIGATION_TITLE } from "../lib/applicationBranding.js";
import { computed, onMounted, onUnmounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { SUPPORTED_LOCALES } from "../i18n/index.js";
import { createApplicationSettingsPatch } from "../lib/applicationSettingsPatch.js";
import { applicationSettingsValidation } from "../lib/applicationSettingsValidation.js";
import { normalizeTouchReadyCountdownSeconds, TOUCH_GAME_COUNTDOWN_SECONDS } from "../lib/touchGamePreparation.js";

const { t, locale } = useI18n({ useScope: "global" });
const api = window.appSettings;
const defaultIdlePrompt = () => t("applicationSettings.defaultIdlePrompt");
const defaultPromptTexts = () => Object.fromEntries(
  SUPPORTED_LOCALES.map((item) => [item, item === locale.value ? defaultIdlePrompt() : ""]),
);
const loading = ref(true);
const saving = ref(false);
const errorMessage = ref("");
const savedMessage = ref("");
const connectionTestStatus = ref("");
const saved = ref({
  entryMethod: "touch",
  memberPlatformHost: "127.0.0.1",
  memberPlatformPort: 8090,
  touchIdlePromptTexts: defaultPromptTexts(),
  touchIdlePromptFontSize: 72,
  touchPreparationTimeoutSeconds: 20,
  touchReadyCountdownSeconds: TOUCH_GAME_COUNTDOWN_SECONDS,
  openSecondaryOnStartup: false,
  secondaryIdlePromptText: "LED FLOOR GAME",
  secondaryIdlePromptFontSize: 72,
  secondaryIdleSubtitleFontSize: 72,
  navigationTitle: DEFAULT_NAVIGATION_TITLE,
  applicationIconPath: "",
  secondaryDisplayBackgroundPath: "",
  secondaryIdleMediaPath: "",
  touchExitPassword: "",
});
const draft = reactive({
  entryMethod: "touch",
  memberPlatformHost: "127.0.0.1",
  memberPlatformPort: 8090,
  touchIdlePromptTexts: defaultPromptTexts(),
  touchIdlePromptFontSize: 72,
  touchPreparationTimeoutSeconds: 20,
  touchReadyCountdownSeconds: TOUCH_GAME_COUNTDOWN_SECONDS,
  openSecondaryOnStartup: false,
  secondaryIdlePromptText: "LED FLOOR GAME",
  secondaryIdlePromptFontSize: 72,
  secondaryIdleSubtitleFontSize: 72,
  navigationTitle: DEFAULT_NAVIGATION_TITLE,
  applicationIconPath: "",
  secondaryDisplayBackgroundPath: "",
  secondaryIdleMediaPath: "",
  touchExitPassword: "",
});
let removeSettingsListener = null;

const currentIdlePromptText = computed({
  get: () => draft.touchIdlePromptTexts[locale.value] ?? defaultIdlePrompt(),
  set: (value) => {
    draft.touchIdlePromptTexts = {
      ...draft.touchIdlePromptTexts,
      [locale.value]: value,
    };
  },
});

// A corrected IP can be explicitly saved even if it matches the previous value.
const hostEdited = ref(false);
function editHost() {
  hostEdited.value = true;
  savedMessage.value = "";
  errorMessage.value = "";
  connectionTestStatus.value = "";
}

const dirty = computed(
    () => hostEdited.value || draft.entryMethod !== saved.value.entryMethod
    || draft.coinCount !== saved.value.coinCount
    || draft.secondaryIdleSubtitleText !== saved.value.secondaryIdleSubtitleText
    || draft.memberPlatformHost !== saved.value.memberPlatformHost
    || Number(draft.memberPlatformPort) !== Number(saved.value.memberPlatformPort)
    || JSON.stringify(draft.touchIdlePromptTexts) !== JSON.stringify(saved.value.touchIdlePromptTexts)
    || draft.touchIdlePromptFontSize !== saved.value.touchIdlePromptFontSize
    || draft.touchPreparationTimeoutSeconds !== saved.value.touchPreparationTimeoutSeconds
    || draft.touchReadyCountdownSeconds !== saved.value.touchReadyCountdownSeconds
    || draft.openSecondaryOnStartup !== saved.value.openSecondaryOnStartup
    || draft.secondaryIdlePromptText !== saved.value.secondaryIdlePromptText
    || draft.secondaryIdlePromptFontSize !== saved.value.secondaryIdlePromptFontSize
    || draft.secondaryIdleSubtitleFontSize !== saved.value.secondaryIdleSubtitleFontSize
    || draft.navigationTitle !== saved.value.navigationTitle
    || draft.applicationIconPath !== saved.value.applicationIconPath
    || draft.secondaryDisplayBackgroundPath !== saved.value.secondaryDisplayBackgroundPath
    || draft.secondaryIdleMediaPath !== saved.value.secondaryIdleMediaPath
    || Boolean(draft.touchExitPassword && draft.touchExitPassword !== saved.value.touchExitPassword),
);
const validationErrors = computed(() => {
  const errors = applicationSettingsValidation(draft);
  const promptLength = Array.from(currentIdlePromptText.value.trim()).length;
  if (promptLength < 1 || promptLength > 48) errors.touchIdlePromptText = ['applicationSettings.validation.text', { min: 1, max: 48 }];
  return errors;
});
const valid = computed(() => Object.keys(validationErrors.value).length === 0);
const fieldError = field => validationErrors.value[field] ? t(...validationErrors.value[field]) : '';
const resourceName = value => value?.split(/[\\/]/).pop();
const applicationIconLabel = computed(() => resourceName(draft.applicationIconPath) || t("management.defaultIcon"));
const secondaryBackgroundLabel = computed(() => resourceName(draft.secondaryDisplayBackgroundPath) || t("management.defaultBackground"));
const secondaryIdleMediaLabel = computed(() => resourceName(draft.secondaryIdleMediaPath) || t("applicationSettings.defaultSecondaryIdleMedia"));

onMounted(async () => {
  removeSettingsListener = api?.onChanged?.((settings) => applySettings(settings)) || null;
  if (!api?.get) {
    loading.value = false;
    errorMessage.value = t("applicationSettings.apiUnavailable");
    return;
  }
  try {
    applySettings(await api.get(), false);
  } catch (error) {
    errorMessage.value = error?.message || t("applicationSettings.loadFailed");
  } finally {
    loading.value = false;
  }
});

onUnmounted(() => {
  removeSettingsListener?.();
});

function applySettings(settings, preserveDraft = true) {
  const source = settings?.touchIdlePromptTexts && typeof settings.touchIdlePromptTexts === "object"
    ? settings.touchIdlePromptTexts
    : typeof settings?.touchIdlePromptText === "string"
      ? { [locale.value]: settings.touchIdlePromptText }
      : {};
  const promptTexts = Object.fromEntries(
    SUPPORTED_LOCALES.map((item) => [
      item,
      typeof source[item] === "string" && source[item].trim()
        ? source[item].trim()
        : item === locale.value ? defaultIdlePrompt() : "",
    ]),
  );
  const promptFontSize = Number(settings?.touchIdlePromptFontSize);
  const secondaryPromptFontSize = Number(settings?.secondaryIdlePromptFontSize);
  const subtitleFontSize = Number(settings?.secondaryIdleSubtitleFontSize ?? settings?.secondaryIdlePromptFontSize);
  const normalized = {
    coinCount: Number.isInteger(settings?.coinCount) && settings.coinCount >= 1 && settings.coinCount <= 999 ? settings.coinCount : 1,
    secondaryIdleSubtitleText: typeof settings?.secondaryIdleSubtitleText === 'string' ? settings.secondaryIdleSubtitleText : '',
    entryMethod: ["touch", "coin", "wristband"].includes(settings?.entryMethod)
      ? settings.entryMethod
      : "touch",
    memberPlatformHost: typeof settings?.memberPlatformHost === "string" && settings.memberPlatformHost.trim()
      ? settings.memberPlatformHost.trim()
      : "127.0.0.1",
    memberPlatformPort: Number.isInteger(Number(settings?.memberPlatformPort))
      && Number(settings.memberPlatformPort) >= 1 && Number(settings.memberPlatformPort) <= 65535
      ? Number(settings.memberPlatformPort)
      : 8090,
    touchIdlePromptTexts: promptTexts,
    touchIdlePromptFontSize: Number.isInteger(promptFontSize) && promptFontSize >= 32 && promptFontSize <= 200
      ? promptFontSize
      : 72,
    touchPreparationTimeoutSeconds: Number.isInteger(settings?.touchPreparationTimeoutSeconds)
      && settings.touchPreparationTimeoutSeconds >= 1 && settings.touchPreparationTimeoutSeconds <= 3600
      ? settings.touchPreparationTimeoutSeconds : 20,
    touchReadyCountdownSeconds: normalizeTouchReadyCountdownSeconds(settings?.touchReadyCountdownSeconds),
    openSecondaryOnStartup: settings?.openSecondaryOnStartup === true,
    secondaryIdlePromptText: typeof settings?.secondaryIdlePromptText === "string"
      && settings.secondaryIdlePromptText.trim()
      ? settings.secondaryIdlePromptText.trim()
      : "LED FLOOR GAME",
    secondaryIdlePromptFontSize: Number.isInteger(secondaryPromptFontSize)
      && secondaryPromptFontSize >= 32 && secondaryPromptFontSize <= 200
      ? secondaryPromptFontSize
      : 72,
    secondaryIdleSubtitleFontSize: Number.isInteger(subtitleFontSize) && subtitleFontSize >= 32 && subtitleFontSize <= 200
      ? subtitleFontSize : Number.isInteger(secondaryPromptFontSize) && secondaryPromptFontSize >= 32 && secondaryPromptFontSize <= 200 ? secondaryPromptFontSize : 72,
    navigationTitle: typeof settings?.navigationTitle === "string" && settings.navigationTitle.trim()
      ? settings.navigationTitle.trim() : DEFAULT_NAVIGATION_TITLE,
    applicationIconPath: typeof settings?.applicationIconPath === "string" ? settings.applicationIconPath : "",
    secondaryDisplayBackgroundPath: typeof settings?.secondaryDisplayBackgroundPath === "string"
      ? settings.secondaryDisplayBackgroundPath : "",
    secondaryIdleMediaPath: typeof settings?.secondaryIdleMediaPath === "string"
      ? settings.secondaryIdleMediaPath : "",
    touchExitPassword: typeof settings?.touchExitPassword === 'string' ? settings.touchExitPassword : saved.value.touchExitPassword || '',
  };
  // Resource pickers also broadcast saved settings; keep fields edited locally.
  for (const [key, value] of Object.entries(normalized)) {
    if (!preserveDraft || JSON.stringify(draft[key]) === JSON.stringify(saved.value[key])) {
      draft[key] = value;
    }
  }
  saved.value = normalized;
  for (const key of ['applicationIconPath', 'secondaryDisplayBackgroundPath', 'secondaryIdleMediaPath']) {
    if (Object.hasOwn(settings?.resourcePreview || {}, key)) {
      draft[key] = settings.resourcePreview[key] || '';
    }
  }
}

async function chooseApplicationIcon() {
  if (!api?.chooseIcon) return;
  errorMessage.value = "";
  try {
    const result = await api.chooseIcon();
    if (!result?.canceled && result?.settings) applySettings(result.settings);
  } catch (error) { errorMessage.value = error?.message || t("common.operationFailed"); }
}

async function chooseSecondaryBackground() {
  if (!api?.chooseSecondaryBackground) return;
  errorMessage.value = "";
  try {
    const result = await api.chooseSecondaryBackground();
    if (!result?.canceled && result?.settings) applySettings(result.settings);
  } catch (error) {
    errorMessage.value = error?.message || t("management.backgroundChooseFailed");
  }
}

async function clearSecondaryBackground() {
  if (!api?.clearSecondaryBackground || !draft.secondaryDisplayBackgroundPath) return;
  errorMessage.value = "";
  try {
    applySettings(await api.clearSecondaryBackground());
  } catch (error) {
    errorMessage.value = error?.message || t("management.backgroundClearFailed");
  }
}

async function chooseSecondaryIdleMedia() {
  if (!api?.chooseSecondaryIdleMedia) return;
  errorMessage.value = "";
  try {
    const result = await api.chooseSecondaryIdleMedia();
    if (!result?.canceled && result?.settings) applySettings(result.settings);
  } catch (error) {
    errorMessage.value = error?.message || t("applicationSettings.idleMediaChooseFailed");
  }
}

async function clearSecondaryIdleMedia() {
  if (!api?.clearSecondaryIdleMedia || !draft.secondaryIdleMediaPath) return;
  errorMessage.value = "";
  try {
    applySettings(await api.clearSecondaryIdleMedia());
  } catch (error) {
    errorMessage.value = error?.message || t("applicationSettings.idleMediaClearFailed");
  }
}

async function saveSettings() {
  if (!api?.update || saving.value || !dirty.value || !valid.value) return;
  saving.value = true;
  errorMessage.value = "";
  savedMessage.value = "";
  try {
    applySettings(
      await api.update(createApplicationSettingsPatch(draft)), false,
    );
    hostEdited.value = false;
    savedMessage.value = t("applicationSettings.saved");
  } catch (error) {
    errorMessage.value = error?.message || t("applicationSettings.saveFailed");
  } finally {
    saving.value = false;
  }
}

async function testMemberPlatform() {
  if (!api?.testMemberPlatform) {
    connectionTestStatus.value = "unavailable";
    return;
  }
  if (validationErrors.value.memberPlatformHost || validationErrors.value.memberPlatformPort) return;
  connectionTestStatus.value = "testing";
  try {
    const result = await api.testMemberPlatform({
      memberPlatformHost: draft.memberPlatformHost,
      memberPlatformPort: Number(draft.memberPlatformPort),
    });
    connectionTestStatus.value = result?.reachable ? "success" : "failed";
  } catch (_error) {
    connectionTestStatus.value = "failed";
  }
}
</script>

<template>
  <section class="workspace application-settings-view">
    <header class="page-heading">
      <div>
        <h1>{{ t("applicationSettings.title") }}</h1>
      </div>
    </header>

    <div class="application-settings-panel" :aria-busy="loading || saving">

      <div v-if="loading" class="application-settings-status">
        {{ t("common.loading") }}
      </div>

      <template v-else>
        <section class="application-settings-connection">
          <label class="application-settings-field"><span>{{ t('management.navigationTitle') }} <b class="required-mark">*</b></span><input v-model.trim="draft.navigationTitle" type="text" maxlength="64" required :aria-invalid="Boolean(fieldError('navigationTitle'))" /><small v-if="fieldError('navigationTitle')" class="application-settings-error">{{ fieldError('navigationTitle') }}</small></label>
          <label class="application-settings-field"><span>{{ t('management.exitPassword') }}</span><input v-model="draft.touchExitPassword" type="text" inputmode="numeric" maxlength="12" autocomplete="off" :aria-invalid="Boolean(fieldError('touchExitPassword'))" /><small v-if="fieldError('touchExitPassword')" class="application-settings-error">{{ fieldError('touchExitPassword') }}</small></label>
          <div class="application-settings-actions"><button class="application-settings-secondary" type="button" @click="chooseApplicationIcon">{{ t('management.chooseIcon') }}</button><span>{{ applicationIconLabel }}</span></div>
          <label class="application-settings-field">
            <span>{{ t('applicationSettings.openSecondaryOnStartup') }}</span>
            <input v-model="draft.openSecondaryOnStartup" type="checkbox" :disabled="saving" />
          </label>
          <div class="application-settings-actions application-settings-background-actions">
            <button class="application-settings-secondary" type="button" @click="chooseSecondaryBackground">{{ t('management.chooseSecondaryBackground') }}</button>
            <span>{{ secondaryBackgroundLabel }}</span>
          </div>
          <div class="application-settings-actions application-settings-idle-media-actions">
            <button class="application-settings-secondary" type="button" @click="chooseSecondaryIdleMedia">
              {{ t("applicationSettings.chooseSecondaryIdleMedia") }}
            </button>
            <span>{{ secondaryIdleMediaLabel }}</span>
          </div>
        </section>
        <label class="application-settings-field">
          <span>{{ t("applicationSettings.entryMethod") }} <b class="required-mark">*</b></span>
          <select v-model="draft.entryMethod">
            <option value="touch">{{ t("applicationSettings.entryMethods.touch") }}</option>
            <option value="coin">{{ t("applicationSettings.entryMethods.coin") }}</option>
            <option value="wristband">{{ t("applicationSettings.entryMethods.wristband") }}</option>
          </select>
        </label>

        <label v-if="draft.entryMethod === 'coin'" class="application-settings-field">
          <span>{{ t('applicationSettings.coinCount') }} <b class="required-mark">*</b></span>
          <input v-model.number="draft.coinCount" type="number" min="1" max="999" step="1" required :aria-invalid="Boolean(fieldError('coinCount'))" /><small v-if="fieldError('coinCount')" class="application-settings-error">{{ fieldError('coinCount') }}</small>
        </label>

        <label class="application-settings-field">
          <span>{{ t('applicationSettings.preparationTimeoutSeconds') }} <b class="required-mark">*</b></span>
          <input v-model.number="draft.touchPreparationTimeoutSeconds" type="number" min="1" max="3600" step="1" required :aria-invalid="Boolean(fieldError('touchPreparationTimeoutSeconds'))" />
          <small v-if="fieldError('touchPreparationTimeoutSeconds')" class="application-settings-error">{{ fieldError('touchPreparationTimeoutSeconds') }}</small>
        </label>

        <label class="application-settings-field">
          <span>{{ t('applicationSettings.touchReadyCountdownSeconds') }} <b class="required-mark">*</b></span>
          <input
            v-model.number="draft.touchReadyCountdownSeconds"
            type="number"
            min="1"
            max="3600"
            step="1"
            required
            :aria-invalid="Boolean(fieldError('touchReadyCountdownSeconds'))"
          />
          <small v-if="fieldError('touchReadyCountdownSeconds')" class="application-settings-error">{{ fieldError('touchReadyCountdownSeconds') }}</small>
        </label>

        <label class="application-settings-field">
          <span>{{ t("applicationSettings.idlePromptText") }} <b class="required-mark">*</b></span>
          <input
            v-model="currentIdlePromptText"
            required :aria-invalid="Boolean(fieldError('touchIdlePromptText'))"
            type="text"
            maxlength="48"
            autocomplete="off"
          />
          <small v-if="fieldError('touchIdlePromptText')" class="application-settings-error">{{ fieldError('touchIdlePromptText') }}</small>
        </label>

        <label class="application-settings-field">
          <span>{{ t("applicationSettings.idlePromptFontSize") }} <b class="required-mark">*</b></span>
          <span class="application-settings-input-row">
            <input
              v-model.number="draft.touchIdlePromptFontSize"
              required :aria-invalid="Boolean(fieldError('touchIdlePromptFontSize'))"
              type="number"
              min="32"
              max="200"
              step="1"
              inputmode="numeric"
            />
          </span>
          <small v-if="fieldError('touchIdlePromptFontSize')" class="application-settings-error">{{ fieldError('touchIdlePromptFontSize') }}</small>
        </label>

        <section class="application-settings-connection">
          <label class="application-settings-field">
            <span>{{ t("applicationSettings.secondaryIdleTopTitle") }} <b class="required-mark">*</b></span>
            <input
              v-model.trim="draft.secondaryIdlePromptText"
              required :aria-invalid="Boolean(fieldError('secondaryIdlePromptText'))"
              type="text"
              maxlength="64"
              autocomplete="off"
            />
            <small v-if="fieldError('secondaryIdlePromptText')" class="application-settings-error">{{ fieldError('secondaryIdlePromptText') }}</small>
          </label>
          <label class="application-settings-field">
            <span>{{ t('applicationSettings.secondaryIdleBottomTitle') }}</span>
            <input v-model.trim="draft.secondaryIdleSubtitleText" type="text" maxlength="64" autocomplete="off" />
          </label>
          <label class="application-settings-field">
            <span>{{ t("applicationSettings.secondaryIdleTopTitleFontSize") }} <b class="required-mark">*</b></span>
            <span class="application-settings-input-row">
              <input
                v-model.number="draft.secondaryIdlePromptFontSize"
                required :aria-invalid="Boolean(fieldError('secondaryIdlePromptFontSize'))"
                type="number"
                min="32"
                max="200"
                step="1"
                inputmode="numeric"
              />
            </span>
            <small v-if="fieldError('secondaryIdlePromptFontSize')" class="application-settings-error">{{ fieldError('secondaryIdlePromptFontSize') }}</small>
          </label>
          <label class="application-settings-field">
            <span>{{ t("applicationSettings.secondaryIdleSubtitleFontSize") }} <b class="required-mark">*</b></span>
            <input v-model.number="draft.secondaryIdleSubtitleFontSize" type="number" min="32" max="200" step="1" required :aria-invalid="Boolean(fieldError('secondaryIdleSubtitleFontSize'))" />
            <small v-if="fieldError('secondaryIdleSubtitleFontSize')" class="application-settings-error">{{ fieldError('secondaryIdleSubtitleFontSize') }}</small>
          </label>
        </section>

        <section class="application-settings-connection">
          <label class="application-settings-field">
            <span>{{ t("applicationSettings.memberPlatform.host") }} <b class="required-mark">*</b></span>
            <input v-model.trim="draft.memberPlatformHost" @input="editHost" :disabled="saving || connectionTestStatus === 'testing'" type="text" autocomplete="off" required :aria-invalid="Boolean(fieldError('memberPlatformHost'))" /><small v-if="fieldError('memberPlatformHost')" class="application-settings-error">{{ fieldError('memberPlatformHost') }}</small>
          </label>
          <div class="application-settings-actions">
            <button class="application-settings-secondary" type="button" :disabled="saving || connectionTestStatus === 'testing' || Boolean(validationErrors.memberPlatformHost || validationErrors.memberPlatformPort)" @click="testMemberPlatform">
              {{ connectionTestStatus === 'testing' ? t("applicationSettings.memberPlatform.testing") : t("applicationSettings.memberPlatform.test") }}
            </button>
            <span v-if="connectionTestStatus === 'success'" class="application-settings-success">{{ t("applicationSettings.memberPlatform.testSuccess") }}</span>
            <span v-else-if="connectionTestStatus === 'failed'" class="application-settings-error">{{ t("applicationSettings.memberPlatform.testFailed") }}</span>
          </div>
        </section>

        <div class="application-settings-actions">
          <button
            class="application-settings-save"
            type="button"
            :disabled="saving || !dirty || !valid"
            @click="saveSettings"
          >
            {{ saving ? t("applicationSettings.saving") : t("common.save") }}
          </button>
          <span v-if="savedMessage" class="application-settings-success" role="status">
            {{ savedMessage }}
          </span>
        </div>
      </template>

      <p v-if="errorMessage" class="application-settings-error" role="alert">
        {{ errorMessage }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.application-settings-view {
  width: 92%;
  max-width: 920px;
  margin-inline: auto;
}

.application-settings-panel {
  display: grid;
  gap: 16px;
  padding: 22px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow);
}

.application-settings-panel > p {
  margin: 0;
  color: var(--ui-muted);
}

.application-settings-field {
  display: grid;
  grid-template-columns: minmax(150px, 200px) minmax(0, 420px);
  align-items: center;
  gap: 6px 16px;
  min-width: 0;
}

.application-settings-field > span:first-child {
  color: var(--ui-text-secondary);
  font-weight: 720;
}

.application-settings-field select {
  min-height: 40px;
  padding: 0 13px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-text-secondary);
  background: var(--ui-input);
  font: inherit;
}

.application-settings-field input {
  min-height: 40px;
  padding: 0 13px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-text-secondary);
  background: var(--ui-input);
  font: inherit;
}

.application-settings-field input[type="checkbox"] {
  width: 20px;
  height: 20px;
  min-height: 0;
  margin: 0;
  padding: 0;
  cursor: pointer;
}

.application-settings-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.application-settings-input-row input {
  flex: 1;
  min-width: 0;
}

.application-settings-range-hint {
  flex: none;
  padding: 5px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 5px;
  color: var(--ui-muted);
  background: var(--ui-surface);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.required-mark { color: var(--ui-error); }
.application-settings-field [aria-invalid="true"] { border-color: var(--ui-error); }
.application-settings-field > small {
  grid-column: 2;
  color: var(--ui-muted);
}

.application-settings-connection {
  display: grid;
  gap: 14px;
  min-width: 0;
  padding: 0;
  border: 0;
}

.application-settings-connection > p {
  margin: 0;
  color: var(--ui-muted);
}

.application-settings-actions {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.application-settings-background-actions {
  flex-wrap: wrap;
}

.application-settings-background-actions > span {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.application-settings-save {
  min-width: 120px;
  min-height: 44px;
  border: 0;
  border-radius: 6px;
  color: var(--ui-deep);
  background: var(--ui-gradient);
  cursor: pointer;
  font-weight: 700;
}

.application-settings-save:disabled {
  color: var(--ui-text-disabled);
  background: var(--ui-surface);
  cursor: not-allowed;
}

.application-settings-secondary {
  min-height: 42px;
  padding: 0 16px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-accent);
  background: var(--ui-surface);
  cursor: pointer;
  font-weight: 700;
}

.application-settings-secondary:disabled {
  color: var(--ui-text-disabled);
  cursor: not-allowed;
}

.application-settings-success {
  color: var(--ui-success);
  font-weight: 650;
}

.application-settings-error {
  color: var(--ui-error) !important;
}
@media (max-width: 720px) {
  .application-settings-view { width: 96%; }
  .application-settings-panel { padding: 18px; }
  .application-settings-field { grid-template-columns: minmax(0, 1fr); }
  .application-settings-field > small { grid-column: 1; }
}
.application-settings-field > input, .application-settings-field > select { min-width: 0; width: 100%; }
.application-settings-actions > span { overflow-wrap: anywhere; min-width: 0; }
</style>

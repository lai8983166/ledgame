<script setup>
defineProps({
  text: { type: String, required: true },
  fontSize: { type: Number, default: 72 },
  fading: Boolean,
});
</script>

<template>
  <span class="secondary-subtitle" :class="{ fading }"
    :style="{ '--subtitle-size': fontSize + 'px' }">
    {{ text }}
  </span>
</template>

<style scoped>
.secondary-subtitle {
  display: block;
  width: fit-content;
  max-width: 90%;
  min-width: 0;
  margin-inline: auto;
  font: 400 min(var(--subtitle-size), 9vw, 13vh) / 1.3 Arial, "Microsoft YaHei", sans-serif;
  color: #fff;
  text-align: center;
  overflow-wrap: anywhere;
}

@media (prefers-reduced-motion: no-preference) {
  .secondary-subtitle.fading { animation: subtitle-fade 500ms ease-out both; }
}
@keyframes subtitle-fade { to { opacity: 0; } }
</style>

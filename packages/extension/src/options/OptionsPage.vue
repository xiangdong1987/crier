<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { browser } from 'wxt/browser'
import type { StoredTask } from '@crier/protocol'
import { t } from '../i18n'
import { send } from '../sidepanel/api'
import SetupGuide from '../sidepanel/SetupGuide.vue'

const state = ref('')
const agents = ref<string[]>([])

const needsSetup = computed(() => state.value === 'unpaired' || state.value === 'bad_key')
const dotClass = computed(() =>
  state.value === 'connected' ? 'dot-connected' : state.value === 'bad_key' ? 'dot-bad' : 'dot-offline')
const stateLine = computed(() => {
  if (!state.value) return ''
  if (state.value === 'connected' && agents.value.length) return t('connectedFrom', { agents: agents.value.join(', ') })
  return t(`state.${state.value}`)
})

async function loadState() {
  const r = (await send({ type: 'conn:state' })) as { state?: string } | undefined
  state.value = r?.state ?? ''
  const s = (await send({ type: 'tasks:get' })) as { tasks?: StoredTask[] } | undefined
  agents.value = [...new Set((s?.tasks ?? []).map((x) => x.agent).filter(Boolean))]
}

async function unpair() {
  await send({ type: 'conn:unpair' })
  await loadState()
}

const onChanged = (changes: Record<string, unknown>) => {
  if ('connState' in changes || 'snapshot' in changes) void loadState()
}

onMounted(async () => {
  browser.storage.session.onChanged.addListener(onChanged)
  await loadState()
})
onUnmounted(() => browser.storage.session.onChanged.removeListener(onChanged))
</script>

<template>
  <div class="page">
    <header class="page-head">
      <span class="brand">Crier</span>
      <span class="muted">{{ t('settingsTitle') }}</span>
    </header>

    <section class="card status-card">
      <div class="status-label muted small">{{ t('connectionTitle') }}</div>
      <div class="status-row">
        <span class="dot" data-testid="dot" :class="dotClass" />
        <span class="status-text" data-testid="state">{{ stateLine }}</span>
        <span class="spacer" />
        <button v-if="state && !needsSetup" type="button" class="btn btn-secondary" data-testid="unpair" @click="unpair">{{ t('unpair') }}</button>
      </div>
    </section>

    <SetupGuide v-if="needsSetup" :bad-key="state === 'bad_key'" @paired="loadState" />
  </div>
</template>

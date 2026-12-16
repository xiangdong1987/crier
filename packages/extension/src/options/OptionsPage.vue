<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { browser } from 'wxt/browser'
import type { Msg } from '../background/messages'
import { t } from '../i18n'

const state = ref('')
const code = ref('')
const message = ref('')
const busy = ref(false)

const send = (msg: Msg): Promise<unknown> => browser.runtime.sendMessage(msg)

async function loadState() {
  const r = (await send({ type: 'conn:state' })) as { state?: string } | undefined
  state.value = r?.state ?? ''
}

async function pair() {
  message.value = ''
  busy.value = true
  try {
    const r = (await send({ type: 'conn:pair', code: code.value.trim() })) as { ok?: boolean; error?: string } | undefined
    if (r?.ok) code.value = ''
    else if (r?.error === 'bad_code' || r?.error === 'offline') message.value = t(`pair.${r.error}`)
    else message.value = t('pair.failed', { msg: r?.error ?? '' })
  } finally {
    busy.value = false
    await loadState()
  }
}

async function unpair() {
  await send({ type: 'conn:unpair' })
  await loadState()
}

const onChanged = (changes: Record<string, unknown>) => {
  if ('connState' in changes) void loadState()
}

onMounted(async () => {
  browser.storage.session.onChanged.addListener(onChanged)
  await loadState()
})
onUnmounted(() => browser.storage.session.onChanged.removeListener(onChanged))
</script>

<template>
  <div class="opts">
    <h2>{{ t('settingsTitle') }}</h2>
    <p data-testid="state">{{ state ? t(`state.${state}`) : '' }}</p>
    <form v-if="state !== 'connected'" @submit.prevent="pair">
      <label>{{ t('pairingCode') }}
        <input v-model="code" data-testid="code" inputmode="numeric" maxlength="6" placeholder="123456" />
      </label>
      <p class="hint">{{ t('pairingHint') }}</p>
      <button data-testid="pair" :disabled="busy || !/^\d{6}$/.test(code.trim())">{{ t('pair') }}</button>
    </form>
    <button v-if="state !== 'unpaired'" type="button" data-testid="unpair" @click="unpair">{{ t('unpair') }}</button>
    <p v-if="message" class="err">{{ message }}</p>
  </div>
</template>

<style>
.opts { max-width: 420px; margin: 24px auto; font: 14px system-ui, sans-serif; display: flex; flex-direction: column; gap: 10px; }
.opts form, .opts label { display: flex; flex-direction: column; gap: 4px; }
.hint { color: #666; margin: 0; }
.err { color: #b91c1c; }
</style>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { browser } from 'wxt/browser'
import { loadSettings, normalizeSettings, originPattern, saveSettings, validateSettings } from '../core/settings'
import { t } from '../i18n'

const apiBaseUrl = ref('')
const dashboardUrl = ref('')
const product = ref('')
const pollMinutes = ref<string | number>('')
const errors = ref<string[]>([])
const message = ref('')

onMounted(async () => {
  const s = await loadSettings()
  if (!s) return
  apiBaseUrl.value = s.apiBaseUrl
  dashboardUrl.value = s.dashboardUrl === s.apiBaseUrl ? '' : s.dashboardUrl
  product.value = s.product
  pollMinutes.value = s.pollMinutes
})

async function save() {
  message.value = ''
  const raw = String(pollMinutes.value ?? '').trim()
  const s = normalizeSettings({
    apiBaseUrl: apiBaseUrl.value,
    dashboardUrl: dashboardUrl.value,
    product: product.value,
    pollMinutes: raw === '' ? undefined : Number(raw),
  })
  errors.value = validateSettings(s)
  if (errors.value.length) return
  // Must be called directly in the click handler (user gesture), before any other await.
  const granted = await browser.permissions.request({
    origins: [...new Set([originPattern(s.apiBaseUrl), originPattern(s.dashboardUrl)])],
  })
  if (!granted) {
    message.value = t('permissionDenied')
    return
  }
  await saveSettings(s)
  message.value = t('saved')
}
</script>

<template>
  <form class="opts" @submit.prevent="save">
    <h2>{{ t('settingsTitle') }}</h2>
    <label>{{ t('fieldApiBaseUrl') }}
      <input v-model="apiBaseUrl" data-testid="api" placeholder="https://your-backend.example.com" />
    </label>
    <label>{{ t('fieldDashboardUrl') }}
      <input v-model="dashboardUrl" data-testid="dashboard" :placeholder="t('dashboardUrlHint')" />
    </label>
    <label>{{ t('fieldProduct') }}
      <input v-model="product" data-testid="product" />
    </label>
    <label>{{ t('fieldPollMinutes') }}
      <input v-model="pollMinutes" data-testid="poll" type="number" min="1" max="60" placeholder="5" />
    </label>
    <ul v-if="errors.length" class="err">
      <li v-for="e in errors" :key="e">{{ t(e) }}</li>
    </ul>
    <button type="button" data-testid="save" @click="save">{{ t('save') }}</button>
    <p v-if="message">{{ message }}</p>
  </form>
</template>

<style>
.opts { max-width: 420px; margin: 24px auto; font: 14px system-ui, sans-serif; display: flex; flex-direction: column; gap: 10px; }
.opts label { display: flex; flex-direction: column; gap: 4px; }
.err { color: #b91c1c; }
</style>

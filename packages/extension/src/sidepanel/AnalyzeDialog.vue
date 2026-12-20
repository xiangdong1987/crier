<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { statusIdOf, type AnalyzeResult } from '../background/analyzer'
import { t } from '../i18n'
import { send } from './api'

const emit = defineEmits<{ close: [] }>()

const root = ref<HTMLElement | null>(null)
const link = ref('')
const busy = ref(false)
const error = ref('')
/** Notes saved while the dialog is open, newest first. */
const saved = ref<string[]>([])

onMounted(() => root.value?.querySelector('input')?.focus())

function explain(e: string): string {
  if (e === 'bad_link') return t('analyzeBadLink')
  if (e === 'not_found') return t('analyzeNotFound')
  if (e === 'update') return t('composeUpdate')
  return t('analyzeFailed', { msg: e })
}

async function analyze() {
  const url = link.value.trim()
  error.value = ''
  if (!statusIdOf(url)) { error.value = t('analyzeBadLink'); return }
  busy.value = true
  try {
    const r = (await send({ type: 'analyze:link', url })) as AnalyzeResult
    if (r.ok || r.note) saved.value = [r.note!, ...saved.value]
    if (r.ok) link.value = ''
    else error.value = explain(r.error)
  } catch (e) {
    error.value = explain(String(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="dialog-backdrop">
    <div
      ref="root" class="dialog" data-testid="analyze-dialog" role="dialog" aria-modal="true" tabindex="-1"
      :aria-label="t('analyzeOpenDialog')" @keydown.esc="emit('close')"
    >
      <div class="dialog-head">
        <span class="dialog-title">{{ t('analyzeOpenDialog') }}</span>
        <button class="icon-btn" data-testid="close" aria-label="×" @click="emit('close')">×</button>
      </div>

      <div class="dialog-body">
        <p class="muted">{{ t('analyzeIntro') }}</p>
        <input
          v-model="link" class="input" data-testid="link" type="url" :placeholder="t('analyzeLinkPlaceholder')"
          @keydown.enter="!busy && analyze()"
        >
        <div class="dialog-actions">
          <button class="btn btn-primary" data-testid="analyze" :disabled="busy" @click="analyze">
            <span v-if="busy" class="spinner" />
            {{ busy ? t('analyzing') : t('analyzeStart') }}
          </button>
        </div>

        <div v-if="error" class="alert alert-bad">{{ error }}</div>
        <ul v-if="saved.length" class="saved" data-testid="done">
          <li v-for="n in saved" :key="n">{{ t('analyzeSaved', { note: n }) }}</li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.saved { margin: 0; padding-left: 18px; font-size: 12px; }
.saved li { margin: 2px 0; word-break: break-all; }
</style>

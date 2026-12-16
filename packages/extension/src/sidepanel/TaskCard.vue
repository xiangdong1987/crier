<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Task } from '../core/task'
import { t } from '../i18n'
import { send } from './api'

const props = defineProps<{ task: Task; mode: 'pending' | 'awaiting' }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const editing = ref(false)
const rejecting = ref(false)
const linking = ref(false)
const bodyDraft = ref('')
const titleDraft = ref('')
const reason = ref('')
const link = ref('')
const error = ref('')

const kindLabel = computed(() => t(props.task.kind === 'reply' ? 'kindReply' : 'kindOriginal'))
const expiry = computed(() => {
  const ms = new Date(props.task.expiresAt).getTime() - Date.now()
  if (ms <= 0) return t('expired')
  return ms >= 3600_000 ? t('expiresInHours', { n: Math.floor(ms / 3600_000) }) : t('expiresInMinutes', { n: Math.max(1, Math.floor(ms / 60_000)) })
})
const clickedAgo = computed(() => {
  const at = props.task.openedAt ? new Date(props.task.openedAt).getTime() : Date.now()
  return t('clickedAgo', { n: Math.max(0, Math.floor((Date.now() - at) / 60_000)) })
})

async function run(msg: Parameters<typeof send>[0]): Promise<boolean> {
  error.value = ''
  try {
    const r = (await send(msg)) as { ok?: boolean; error?: string } | undefined
    if (r && r.ok === false) {
      error.value = t('actionFailed', { msg: r.error ?? '' })
      return false
    }
  } catch (e) {
    error.value = t('actionFailed', { msg: e instanceof Error ? e.message : String(e) })
    return false
  }
  emit('changed')
  return true
}

function go(reopen: boolean) {
  // Must start the copy synchronously inside the click handler (user gesture), before any await.
  try {
    void navigator.clipboard.writeText(props.task.body).catch(() => {})
  } catch {
    // ignore clipboard failure
  }
  void run({ type: 'task:open', taskId: props.task.id, reopen })
}

function startEdit() {
  bodyDraft.value = props.task.body
  titleDraft.value = props.task.title ?? ''
  editing.value = true
}

async function saveEdit() {
  const msg: Parameters<typeof send>[0] = { type: 'task:edit', taskId: props.task.id, body: bodyDraft.value }
  if (props.task.kind === 'original') msg.title = titleDraft.value.trim() || null
  if (await run(msg)) editing.value = false
}

async function confirmReject() {
  const r = reason.value.trim()
  if (await run({ type: 'task:reject', taskId: props.task.id, reason: r || undefined })) rejecting.value = false
}

async function submitLink() {
  const u = link.value.trim()
  let ok = false
  try {
    ok = /^https?:$/.test(new URL(u).protocol)
  } catch {
    ok = false
  }
  if (!ok) {
    error.value = t('linkInvalid')
    return
  }
  if (await run({ type: 'task:link', taskId: props.task.id, url: u })) linking.value = false
}
</script>

<template>
  <div class="card" data-testid="card">
    <div class="tag">{{ task.channel }} · {{ kindLabel }}<span v-if="task.community"> · {{ task.community }}</span></div>
    <div v-if="task.sourceSummary" class="source">{{ task.sourceSummary }}</div>

    <template v-if="editing">
      <input v-if="task.kind === 'original'" v-model="titleDraft" data-testid="title-input" :placeholder="t('titleLabel')" />
      <textarea v-model="bodyDraft" data-testid="body-input" rows="5" />
      <div class="row">
        <button data-testid="save" @click="saveEdit">{{ t('save') }}</button>
        <button @click="editing = false">{{ t('cancel') }}</button>
      </div>
    </template>
    <template v-else>
      <div v-if="task.title" class="title">{{ t('titleLabel') }}: {{ task.title }}</div>
      <div class="body">{{ t('draft') }}: {{ task.body }}</div>
    </template>

    <div v-if="mode === 'pending'" class="meta">{{ expiry }}</div>
    <div v-else class="meta">{{ clickedAgo }}</div>

    <div v-if="mode === 'pending' && !editing" class="row">
      <button data-testid="go" :disabled="!task.channelEnabled" @click="go(false)">{{ t('go') }}</button>
      <button data-testid="edit" @click="startEdit">{{ t('edit') }}</button>
      <button data-testid="reject" @click="rejecting = true">{{ t('reject') }}</button>
    </div>
    <div v-if="mode === 'pending' && !task.channelEnabled" class="warn">{{ t('channelDisabled') }}</div>
    <div v-if="rejecting" class="row">
      <input v-model="reason" data-testid="reason-input" :placeholder="t('rejectReason')" />
      <button data-testid="reject-confirm" @click="confirmReject">{{ t('confirmReject') }}</button>
      <button @click="rejecting = false">{{ t('cancel') }}</button>
    </div>

    <div v-if="mode === 'awaiting'" class="row">
      <button data-testid="reopen" :disabled="!task.channelEnabled" @click="go(true)">{{ t('reopen') }}</button>
      <button data-testid="manual" @click="linking = true">{{ t('manualLink') }}</button>
    </div>
    <div v-if="linking" class="row">
      <input v-model="link" data-testid="link-input" :placeholder="t('linkPlaceholder')" />
      <button data-testid="link-submit" @click="submitLink">{{ t('submit') }}</button>
    </div>

    <div v-if="error" class="warn">{{ error }}</div>
    <a v-if="task.dashboardUrl" :href="task.dashboardUrl" target="_blank" rel="noreferrer">{{ t('openInDashboard') }}</a>
  </div>
</template>

<style scoped>
.card { border: 1px solid #ddd; border-radius: 6px; padding: 8px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 4px; }
.tag { font-weight: 600; font-size: 12px; }
.source, .meta { color: #666; font-size: 12px; }
.body { white-space: pre-wrap; word-break: break-word; }
.row { display: flex; gap: 6px; flex-wrap: wrap; }
.warn { color: #b45309; font-size: 12px; }
textarea, input { width: 100%; box-sizing: border-box; }
</style>

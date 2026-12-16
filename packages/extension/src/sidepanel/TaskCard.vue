<script setup lang="ts">
import { computed, ref } from 'vue'
import type { StoredTask } from '@crier/protocol'
import { t } from '../i18n'
import { send } from './api'
import { platformIcon } from './icons'

const props = defineProps<{ task: StoredTask; mode: 'pending' | 'awaiting'; now: number }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const editing = ref(false)
const rejecting = ref(false)
const linking = ref(false)
const expanded = ref(false)
const bodyDraft = ref('')
const titleDraft = ref('')
const reason = ref('')
const link = ref('')
const error = ref('')

const label = computed(() => `${t(`channel.${props.task.channel}`)} · ${t(props.task.kind === 'reply' ? 'kindReply' : 'kindOriginal')}`)
const community = computed(() => {
  const c = props.task.channel === 'reddit' ? props.task.community?.replace(/^\/?r\//, '') : ''
  return c ? `r/${c}` : ''
})
const timeLeft = computed(() => {
  const ms = new Date(props.task.expiresAt).getTime() - props.now
  if (ms <= 0) return t('expired')
  const h = Math.floor(ms / 3600_000)
  if (h >= 48) return t('daysLeft', { n: Math.floor(h / 24) })
  return h >= 1 ? t('hoursLeft', { n: h }) : t('minutesLeft', { n: Math.max(1, Math.floor(ms / 60_000)) })
})
const openedFor = computed(() => {
  const min = Math.max(0, Math.floor((props.now - new Date(props.task.updatedAt).getTime()) / 60_000))
  return min >= 60 ? t('clickedAgoHours', { n: Math.floor(min / 60) }) : t('clickedAgo', { n: min })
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
  rejecting.value = linking.value = false
  editing.value = true
}

async function saveEdit() {
  const msg: Parameters<typeof send>[0] = { type: 'task:edit', taskId: props.task.id, body: bodyDraft.value }
  if (props.task.kind === 'original') msg.title = titleDraft.value.trim() || null
  if (await run(msg)) editing.value = false
}

function toggle(which: 'reject' | 'link') {
  const open = which === 'reject' ? !rejecting.value : !linking.value
  rejecting.value = which === 'reject' && open
  linking.value = which === 'link' && open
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
  <article class="card" data-testid="card">
    <header class="card-head">
      <span class="badge">
        <span class="pi" v-html="platformIcon(task.channel)" />
        <span>{{ label }}</span>
      </span>
      <span v-if="community" class="community">{{ community }}</span>
      <span class="card-meta">
        <span class="agent">{{ t('fromAgent', { agent: task.agent }) }}</span>
        <span class="sep">·</span>
        <span>{{ mode === 'pending' ? timeLeft : openedFor }}</span>
      </span>
    </header>

    <template v-if="editing">
      <input v-if="task.kind === 'original'" v-model="titleDraft" class="input" data-testid="title-input" :placeholder="t('titleLabel')" />
      <textarea v-model="bodyDraft" class="input textarea" data-testid="body-input" rows="6" />
      <div class="actions">
        <button class="btn btn-primary" data-testid="save" @click="saveEdit">{{ t('save') }}</button>
        <button class="btn btn-ghost" @click="editing = false">{{ t('cancel') }}</button>
      </div>
    </template>
    <template v-else>
      <a v-if="task.kind === 'reply' && task.sourceSummary" class="source" :href="task.sourceUrl ?? undefined" target="_blank" rel="noreferrer">{{ task.sourceSummary }}</a>
      <div v-if="task.title" class="title" data-testid="title">{{ task.title }}</div>
      <div
        class="body" data-testid="body" :class="{ clamped: !expanded }" :title="expanded ? undefined : t('showMore')"
        @click="expanded = !expanded"
      >{{ task.body }}</div>
      <div v-if="task.reason" class="reason" data-testid="reason">{{ t('reasonLine', { text: task.reason }) }}</div>

      <div class="actions">
        <template v-if="mode === 'pending'">
          <button class="btn btn-primary" data-testid="go" @click="go(false)">{{ t('go') }}</button>
          <button class="btn btn-secondary" data-testid="edit" @click="startEdit">{{ t('edit') }}</button>
        </template>
        <template v-else>
          <button class="btn btn-primary" data-testid="reopen" @click="go(true)">{{ t('reopen') }}</button>
          <button class="btn btn-secondary" data-testid="manual" @click="toggle('link')">{{ t('manualLink') }}</button>
        </template>
        <button class="btn btn-ghost" data-testid="reject" @click="toggle('reject')">{{ t('reject') }}</button>
      </div>
    </template>

    <div v-if="rejecting" class="inline-form">
      <input v-model="reason" class="input" data-testid="reason-input" :placeholder="t('rejectReason')" @keydown.enter="confirmReject" />
      <button class="btn btn-secondary" data-testid="reject-confirm" @click="confirmReject">{{ t('confirmReject') }}</button>
    </div>
    <div v-if="linking" class="inline-form">
      <input v-model="link" class="input" data-testid="link-input" :placeholder="t('linkPlaceholder')" @keydown.enter="submitLink" />
      <button class="btn btn-secondary" data-testid="link-submit" @click="submitLink">{{ t('submit') }}</button>
    </div>

    <p v-if="error" class="error-text">{{ error }}</p>
  </article>
</template>

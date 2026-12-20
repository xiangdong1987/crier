<script setup lang="ts">
import { computed, ref } from 'vue'
import type { StoredTask } from '@crier/protocol'
import { t } from '../i18n'
import { send } from './api'
import { platformIcon } from './icons'

const props = defineProps<{ task: StoredTask; mode: 'pending' | 'awaiting'; now: number }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const editing = ref(false)
const linking = ref(false)
const expanded = ref(false)
const bodyDraft = ref('')
const titleDraft = ref('')
const link = ref('')
const error = ref('')
const points = ref('')
const polishing = ref(false)
/** Points of the AI polishes behind the current draft, sent with Save for the notes folder. */
const usedPoints = ref<string[]>([])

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
      error.value = r.error === 'update' ? t('composeUpdate') : t('actionFailed', { msg: r.error ?? '' })
      return false
    }
  } catch (e) {
    error.value = t('actionFailed', { msg: e instanceof Error ? e.message : String(e) })
    return false
  }
  emit('changed')
  return true
}

function go() {
  // Must start the copy synchronously inside the click handler (user gesture), before any await.
  try {
    void navigator.clipboard.writeText(props.task.body).catch(() => {})
  } catch {
    // ignore clipboard failure
  }
  void run({ type: 'task:open', taskId: props.task.id })
}

function startEdit() {
  bodyDraft.value = props.task.body
  titleDraft.value = props.task.title ?? ''
  points.value = ''
  usedPoints.value = []
  linking.value = false
  editing.value = true
}

/** The draft and the owner's points, as notes for the local AI's post writer (X only). */
function polishNotes(): string {
  const parts = ["Rewrite this draft for X with the changes below. Keep the draft's language unless the changes ask otherwise."]
  if (props.task.kind === 'reply' && props.task.sourceSummary) parts.push(`It replies to this post: ${props.task.sourceSummary}`)
  parts.push(`Current draft:\n${bodyDraft.value}`, `Changes:\n${points.value.trim()}`)
  return parts.join('\n\n')
}

async function polish() {
  if (polishing.value || !points.value.trim()) return
  error.value = ''
  polishing.value = true
  try {
    const r = (await send({ type: 'compose:draft', notes: polishNotes(), images: [] })) as
      { ok: true; body: string } | { ok: false; error?: string } | undefined
    if (r?.ok) {
      bodyDraft.value = r.body
      usedPoints.value.push(points.value.trim())
    }
    else if (r?.error === 'update') error.value = t('composeUpdate')
    else error.value = t('composeFailed', { msg: r?.error ?? 'no answer' })
  } catch (e) {
    error.value = t('composeFailed', { msg: e instanceof Error ? e.message : String(e) })
  } finally {
    polishing.value = false
  }
}

async function saveEdit() {
  const msg: Parameters<typeof send>[0] = { type: 'task:edit', taskId: props.task.id, body: bodyDraft.value }
  if (props.task.kind === 'original') msg.title = titleDraft.value.trim() || null
  if (usedPoints.value.length && msg.type === 'task:edit') msg.points = usedPoints.value.join('; ')
  if (await run(msg)) editing.value = false
}

function markDone() {
  void run({ type: 'task:done', taskId: props.task.id })
}

function skip() {
  void run({ type: 'task:reject', taskId: props.task.id })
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
      <textarea v-model="bodyDraft" class="input textarea" data-testid="body-input" rows="6" :disabled="polishing" />
      <div v-if="task.channel === 'x'" class="inline-form">
        <input
          v-model="points" class="input" data-testid="points-input" :placeholder="t('polishPointsPlaceholder')"
          :disabled="polishing" @keydown.enter="polish"
        />
        <button class="btn btn-secondary" data-testid="polish" :disabled="polishing || !points.trim()" @click="polish">
          {{ polishing ? t('polishing') : t('composePolish') }}
        </button>
      </div>
      <div class="actions">
        <button class="btn btn-primary" data-testid="save" :disabled="polishing" @click="saveEdit">{{ t('save') }}</button>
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
          <button class="btn btn-primary" data-testid="go" @click="go()">{{ t('go') }}</button>
          <button class="btn btn-secondary" data-testid="edit" @click="startEdit">{{ t('edit') }}</button>
        </template>
        <template v-else>
          <button class="btn btn-primary" data-testid="reopen" @click="go()">{{ t('reopen') }}</button>
          <button class="btn btn-secondary" data-testid="done" @click="markDone">{{ t('markDone') }}</button>
          <button class="btn btn-secondary" data-testid="edit" @click="startEdit">{{ t('edit') }}</button>
          <button class="btn btn-secondary" data-testid="manual" @click="linking = !linking">{{ t('manualLink') }}</button>
        </template>
        <button class="btn btn-ghost" data-testid="reject" @click="skip">{{ t('reject') }}</button>
      </div>
    </template>

    <div v-if="linking" class="inline-form">
      <input v-model="link" class="input" data-testid="link-input" :placeholder="t('linkPlaceholder')" @keydown.enter="submitLink" />
      <button class="btn btn-secondary" data-testid="link-submit" @click="submitLink">{{ t('submit') }}</button>
    </div>

    <p v-if="error" class="error-text">{{ error }}</p>
  </article>
</template>

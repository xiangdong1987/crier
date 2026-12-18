<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { encodeForAi } from '../core/imageEncode'
import { t } from '../i18n'
import { send } from './api'
import { copyText, fileToBase64 } from './files'

const props = defineProps<{ state?: string; lastError?: string | null }>()
const emit = defineEmits<{ close: [] }>()

const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ALLOWED = ['image/png', 'image/jpeg', 'image/webp']

type Draft = { ok: true; body: string } | { ok: false; error: string }
type Open = { ok: true; result: 'filled' | 'copied' | 'opened' } | { ok: false; error: string }

const root = ref<HTMLElement | null>(null)
const picker = ref<HTMLInputElement | null>(null)
const images = ref<{ file: File; url: string }[]>([])
const notes = ref('')
const result = ref<string | null>(null)
const busy = ref(false)
const posting = ref(false)
const error = ref('')
const info = ref('')
const dragging = ref(false)
let closeTimer: ReturnType<typeof setTimeout> | undefined

onMounted(() => root.value?.focus())
function releaseImages() {
  images.value.forEach((i) => URL.revokeObjectURL(i.url))
  images.value = []
}

function close() {
  releaseImages()
  emit('close')
}

onUnmounted(() => {
  clearTimeout(closeTimer)
  releaseImages()
})

function clearMessages() {
  error.value = ''
  info.value = ''
}

function addFiles(files: File[]) {
  if (!files.length) return
  clearMessages()
  const ok = files.filter((f) => ALLOWED.includes(f.type))
  if (ok.length < files.length) error.value = t('composeImageType')
  const small = ok.filter((f) => f.size <= MAX_IMAGE_BYTES)
  if (small.length < ok.length) error.value = t('composeImageTooBig')
  let dropped = false
  for (const file of small) {
    if (images.value.length >= MAX_IMAGES) { dropped = true; break }
    images.value.push({ file, url: URL.createObjectURL(file) })
  }
  if (dropped) error.value = t('composeTooMany')
}

function onPaste(e: ClipboardEvent) {
  const files = Array.from(e.clipboardData?.files ?? [])
  if (!files.length) return // plain text paste goes to the textarea
  e.preventDefault()
  addFiles(files)
}

function onDrop(e: DragEvent) {
  dragging.value = false
  addFiles(Array.from(e.dataTransfer?.files ?? []))
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  addFiles(Array.from(input.files ?? []))
  input.value = ''
}

function removeImage(i: number) {
  const [gone] = images.value.splice(i, 1)
  if (gone) URL.revokeObjectURL(gone.url)
}

async function polish() {
  if (busy.value || posting.value) return
  clearMessages()
  busy.value = true
  try {
    const encoded = await Promise.all(images.value.map((i) => encodeForAi(i.file)))
    const copies = encoded.filter((x): x is string => !!x)
    const skipped = encoded.length - copies.length
    const r = (await send({ type: 'compose:draft', notes: notes.value, images: copies })) as Draft | undefined
    const skippedNote = skipped ? t('composeSkipped', { n: skipped }) : ''
    if (r?.ok) {
      result.value = r.body
      if (skipped) info.value = skippedNote.trim()
    } else if (r?.error === 'empty') {
      error.value = skipped ? skippedNote.trim() : t('composeEmpty')
    } else if (r?.error === 'update') error.value = t('composeUpdate')
    else if (r?.error === 'offline' || (props.state === 'offline' && props.lastError === 'version_mismatch')) {
      error.value = props.lastError === 'version_mismatch' ? t('versionMismatch') : t('offline')
    }
    else error.value = t('composeFailed', { msg: r?.error ?? 'no answer' })
  } catch (e) {
    error.value = t('composeFailed', { msg: e instanceof Error ? e.message : String(e) })
  } finally {
    busy.value = false
  }
}

async function copyResult() {
  if (result.value !== null) await copyText(result.value)
}

async function postOnX() {
  if (busy.value || posting.value || result.value === null) return
  clearMessages()
  posting.value = true
  try {
    const files = await Promise.all(images.value.map(async ({ file }) => ({
      name: file.name, type: file.type, data: await fileToBase64(file),
    })))
    const r = (await send({ type: 'compose:open', text: result.value, images: files })) as Open | undefined
    if (r?.ok && r.result === 'filled') {
      info.value = t('composeOpenedX')
      closeTimer = setTimeout(close, 1500)
    } else {
      // Not filled: keep the text and copy it from the panel, which has the user's focus.
      const copied = await copyText(result.value)
      if (r?.ok) info.value = copied ? t('composeCopiedX') : t('composePressCopy')
      else error.value = t('composeFailed', { msg: r?.error ?? 'no answer' })
    }
  } catch (e) {
    error.value = t('composeFailed', { msg: e instanceof Error ? e.message : String(e) })
  } finally {
    posting.value = false
  }
}
</script>

<template>
  <div class="dialog-backdrop" @dragover.prevent @drop.prevent="onDrop">
    <div
      ref="root" class="dialog" data-testid="compose-dialog" role="dialog" aria-modal="true" tabindex="-1"
      :aria-label="t('composeTitle')" @paste="onPaste" @keydown.esc="close()"
    >
      <div class="dialog-head">
        <span class="dialog-title">{{ t('composeTitle') }}</span>
        <button class="icon-btn" data-testid="close" aria-label="×" @click="close()">×</button>
      </div>

      <div class="dialog-body">
        <div
          class="drop" :class="{ 'drop-over': dragging }"
          @dragover.prevent="dragging = true" @dragleave="dragging = false"
        >
          <div v-for="(im, i) in images" :key="im.url" class="thumb" data-testid="thumb">
            <img :src="im.url" :alt="im.file.name">
            <button class="thumb-x" data-testid="thumb-remove" aria-label="×" @click="removeImage(i)">×</button>
          </div>
          <button v-if="images.length < MAX_IMAGES" class="thumb thumb-add" :title="t('composeAddImages')" @click="picker?.click()">+</button>
          <span v-if="!images.length" class="muted drop-hint">{{ t('composeAddImages') }}</span>
          <input ref="picker" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden @change="onPick">
        </div>

        <textarea v-model="notes" class="input textarea" data-testid="notes" rows="4" :placeholder="t('composeNotesPlaceholder')" />

        <div class="dialog-actions">
          <button class="btn btn-primary" data-testid="polish" :disabled="busy || posting" @click="polish">
            <span v-if="busy" class="spinner" data-testid="spinner" />
            {{ t('composePolish') }}
          </button>
        </div>

        <div v-if="error" class="alert alert-bad">{{ error }}</div>
        <div v-else-if="info" class="alert">{{ info }}</div>

        <template v-if="result !== null">
          <label class="field-label" for="compose-result">{{ t('composeResult') }}</label>
          <textarea id="compose-result" v-model="result" class="input textarea" data-testid="result" rows="7" />
          <div class="dialog-actions">
            <button class="btn btn-secondary" data-testid="rewrite" :disabled="busy || posting" @click="polish">{{ t('composeRewrite') }}</button>
            <button class="btn btn-secondary" data-testid="copy" @click="copyResult">{{ t('copy') }}</button>
            <button class="btn btn-primary" data-testid="post" :disabled="busy || posting" @click="postOnX">{{ t('composePostOnX') }}</button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { StoredTask } from '@crier/protocol'
import { splitTasks, todayPostedCount } from '../core/task'
import { t } from '../i18n'
import { openSettings, send, watchSnapshot } from './api'
import AnalyzeDialog from './AnalyzeDialog.vue'
import ComposeDialog from './ComposeDialog.vue'
import { gearIcon, learnIcon, platformIcon } from './icons'
import RecentList from './RecentList.vue'
import SetupGuide from './SetupGuide.vue'
import TaskCard from './TaskCard.vue'

const loaded = ref(false)
const tasks = ref<StoredTask[]>([])
const state = ref('')
const lastError = ref<string | null>(null)
const now = ref(Date.now())
const composing = ref(false)
const analyzing = ref(false)

const groups = computed(() => splitTasks(tasks.value, now.value))
const postedToday = computed(() => todayPostedCount(tasks.value, now.value))
const needsSetup = computed(() => state.value === 'unpaired' || state.value === 'bad_key')
const dotClass = computed(() =>
  state.value === 'connected' ? 'dot-connected' : state.value === 'bad_key' ? 'dot-bad' : 'dot-offline')

async function load() {
  const r = (await send({ type: 'tasks:get' })) as { tasks?: StoredTask[]; state?: string; lastError?: string | null } | undefined
  tasks.value = r?.tasks ?? []
  state.value = r?.state ?? ''
  lastError.value = r?.lastError ?? null
  now.value = Date.now()
  loaded.value = true
}

async function refresh() {
  await send({ type: 'tasks:refresh' })
  await load()
}

let unwatch: (() => void) | null = null
let tick: ReturnType<typeof setInterval> | undefined

onMounted(async () => {
  unwatch = watchSnapshot(() => void load())
  tick = setInterval(() => (now.value = Date.now()), 30_000)
  await load()
  await refresh()
})

onUnmounted(() => {
  unwatch?.()
  clearInterval(tick)
})
</script>

<template>
  <div class="panel">
    <header class="topbar">
      <span class="brand">Crier</span>
      <span class="dot" data-testid="dot" :class="dotClass" :title="state ? t(`state.${state}`) : ''" />
      <span v-if="loaded && !needsSetup" class="stats" data-testid="stats">
        {{ t('stats', { n: groups.pending.length, m: postedToday }) }}
      </span>
      <span class="spacer" />
      <button
        v-if="loaded && !needsSetup" class="icon-btn" data-testid="open-compose"
        :title="t('composeOpenDialog')" :aria-label="t('composeOpenDialog')" @click="composing = true"
      >
        <span class="ico" v-html="platformIcon('x')" />
      </button>
      <button
        v-if="loaded && !needsSetup" class="icon-btn" data-testid="open-analyze"
        :title="t('analyzeOpenDialog')" :aria-label="t('analyzeOpenDialog')" @click="analyzing = true"
      >
        <span class="ico" v-html="learnIcon" />
      </button>
      <button class="icon-btn" :title="t('settingsLink')" :aria-label="t('settingsLink')" @click="openSettings()">
        <span class="ico" v-html="gearIcon" />
      </button>
    </header>

    <main v-if="loaded" class="content">
      <SetupGuide v-if="needsSetup" :bad-key="state === 'bad_key'" @paired="load" />
      <template v-else>
        <div v-if="state === 'offline'" class="alert" data-testid="offline">
          {{ lastError === 'version_mismatch' ? t('versionMismatch') : t('offline') }}
        </div>

        <section class="section" data-testid="pending">
          <div class="section-head">
            <span class="section-title">{{ t('sectionPending') }}</span>
            <span class="count">{{ groups.pending.length }}</span>
          </div>
          <TaskCard v-for="x in groups.pending" :key="x.id" :task="x" mode="pending" :now="now" @changed="load" />
          <p v-if="!groups.pending.length" class="empty">{{ t('emptyPending') }}</p>
        </section>

        <section v-if="groups.opened.length" class="section" data-testid="awaiting">
          <div class="section-head">
            <span class="section-title">{{ t('sectionOpened') }}</span>
            <span class="count">{{ groups.opened.length }}</span>
          </div>
          <TaskCard v-for="x in groups.opened" :key="x.id" :task="x" mode="awaiting" :now="now" @changed="load" />
        </section>

        <RecentList v-if="groups.recent.length" :tasks="groups.recent" />
      </template>
    </main>

    <ComposeDialog v-if="composing" :state="state" :last-error="lastError" @close="composing = false" />
    <AnalyzeDialog v-if="analyzing" @close="analyzing = false" />
  </div>
</template>

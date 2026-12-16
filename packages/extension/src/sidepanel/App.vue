<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Settings } from '../core/settings'
import { splitTasks, type Task } from '../core/task'
import { t } from '../i18n'
import { getSettings, openSettings, send, watchSnapshot } from './api'
import TaskCard from './TaskCard.vue'

const settings = ref<Settings | null>(null)
const loaded = ref(false)
const tasks = ref<Task[]>([])
const authError = ref(false)
const lastError = ref('')

const groups = computed(() => splitTasks(tasks.value))

async function load() {
  const r = (await send({ type: 'tasks:get' })) as { tasks?: Task[]; authError?: boolean; lastError?: string } | undefined
  tasks.value = r?.tasks ?? []
  authError.value = !!r?.authError
  lastError.value = r?.lastError ?? ''
}

async function refresh() {
  await send({ type: 'tasks:refresh' })
  await load()
}

let unwatch: (() => void) | null = null

onMounted(async () => {
  settings.value = await getSettings()
  loaded.value = true
  if (!settings.value) return
  unwatch = watchSnapshot(() => void load())
  await load()
  await refresh()
})

onUnmounted(() => unwatch?.())
</script>

<template>
  <div class="panel">
    <header>
      <strong>Crier<span v-if="settings"> · {{ settings.product }}</span></strong>
      <span class="spacer" />
      <button data-testid="refresh" :title="t('refresh')" @click="refresh">⟳</button>
      <button :title="t('settingsLink')" @click="openSettings()">⚙</button>
    </header>

    <div v-if="loaded && !settings" class="notice">
      {{ t('notConfigured') }} <button @click="openSettings()">{{ t('openSettings') }}</button>
    </div>
    <template v-else-if="settings">
      <div v-if="authError" class="notice">
        {{ t('authError') }}
        <a data-testid="dashboard-link" :href="settings.dashboardUrl" target="_blank" rel="noreferrer">{{ t('openDashboard') }}</a>
      </div>
      <template v-else>
        <div v-if="lastError" class="notice">{{ t('lastError', { msg: lastError }) }}</div>
        <div class="counts">
          <span>{{ t('pendingCount', { n: groups.pending.length }) }}</span>
          <span>{{ t('awaitingCount', { n: groups.awaitingLink.length }) }}</span>
        </div>
        <section data-testid="pending">
          <TaskCard v-for="x in groups.pending" :key="x.id" :task="x" mode="pending" @changed="load" />
        </section>
        <div v-if="!tasks.length" class="meta">{{ t('emptyList') }}</div>
        <h4 v-if="groups.awaitingLink.length">{{ t('awaitingHeading') }}</h4>
        <section data-testid="awaiting">
          <TaskCard v-for="x in groups.awaitingLink" :key="x.id" :task="x" mode="awaiting" @changed="load" />
        </section>
      </template>
    </template>
  </div>
</template>

<style>
body { margin: 0; font: 13px system-ui, sans-serif; }
.panel { padding: 8px; }
header { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; }
.spacer { flex: 1; }
.counts { display: flex; gap: 12px; margin-bottom: 8px; font-weight: 600; }
.notice { background: #fef3c7; padding: 8px; border-radius: 6px; margin-bottom: 8px; }
.meta { color: #666; }
</style>

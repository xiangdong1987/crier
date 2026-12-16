<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { StoredTask } from '@crier/protocol'
import { splitTasks } from '../core/task'
import { t } from '../i18n'
import { openSettings, send, watchSnapshot } from './api'
import TaskCard from './TaskCard.vue'

const loaded = ref(false)
const tasks = ref<StoredTask[]>([])
const state = ref('')

const groups = computed(() => splitTasks(tasks.value, Date.now()))

async function load() {
  const r = (await send({ type: 'tasks:get' })) as { tasks?: StoredTask[]; state?: string } | undefined
  tasks.value = r?.tasks ?? []
  state.value = r?.state ?? ''
  loaded.value = true
}

async function refresh() {
  await send({ type: 'tasks:refresh' })
  await load()
}

let unwatch: (() => void) | null = null

onMounted(async () => {
  unwatch = watchSnapshot(() => void load())
  await load()
  await refresh()
})

onUnmounted(() => unwatch?.())
</script>

<template>
  <div class="panel">
    <header>
      <strong>Crier</strong>
      <span class="spacer" />
      <button data-testid="refresh" :title="t('refresh')" @click="refresh">⟳</button>
      <button :title="t('settingsLink')" @click="openSettings()">⚙</button>
    </header>

    <div v-if="loaded && state === 'unpaired'" class="notice">
      {{ t('notConfigured') }} <button @click="openSettings()">{{ t('openSettings') }}</button>
    </div>
    <template v-else-if="loaded">
      <div v-if="state === 'offline'" class="notice" data-testid="offline">{{ t('offline') }}</div>
      <div class="counts">
        <span>{{ t('pendingCount', { n: groups.pending.length }) }}</span>
        <span>{{ t('awaitingCount', { n: groups.opened.length }) }}</span>
      </div>
      <section data-testid="pending">
        <TaskCard v-for="x in groups.pending" :key="x.id" :task="x" mode="pending" @changed="load" />
      </section>
      <div v-if="!tasks.length" class="meta">{{ t('emptyList') }}</div>
      <h4 v-if="groups.opened.length">{{ t('awaitingHeading') }}</h4>
      <section data-testid="awaiting">
        <TaskCard v-for="x in groups.opened" :key="x.id" :task="x" mode="awaiting" @changed="load" />
      </section>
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

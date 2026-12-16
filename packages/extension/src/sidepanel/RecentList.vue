<script setup lang="ts">
import { ref } from 'vue'
import type { StoredTask } from '@crier/protocol'
import { t } from '../i18n'
import { chevronIcon, platformIcon, statusIcon } from './icons'

defineProps<{ tasks: StoredTask[] }>()
const open = ref(false)

const summary = (x: StoredTask) => x.finalTitle ?? x.title ?? (x.finalBody ?? x.body).split('\n')[0]
</script>

<template>
  <section class="section recent" data-testid="recent">
    <button class="section-head section-toggle" data-testid="recent-toggle" :aria-expanded="open" @click="open = !open">
      <span class="chev ico" :class="{ open }" v-html="chevronIcon" />
      <span class="section-title">{{ t('sectionRecent') }}</span>
      <span class="count">{{ tasks.length }}</span>
    </button>
    <ul v-if="open" class="recent-list">
      <li v-for="x in tasks" :key="x.id" class="recent-item" data-testid="recent-item">
        <span class="ico status" :class="`status-${x.status}`" :title="t(`status.${x.status}`)" v-html="statusIcon(x.status)" />
        <span class="pi" v-html="platformIcon(x.channel)" />
        <span class="recent-text">{{ summary(x) }}</span>
        <a v-if="x.status === 'posted' && x.postedUrl" class="link" :href="x.postedUrl" target="_blank" rel="noreferrer">{{ t('viewPost') }}</a>
        <span v-else class="muted small">{{ t(`status.${x.status}`) }}</span>
      </li>
    </ul>
  </section>
</template>

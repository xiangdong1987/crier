<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { t } from '../i18n'
import { send } from './api'
import { checkIcon, copyIcon } from './icons'

defineProps<{ badKey?: boolean }>()
const emit = defineEmits<{ (e: 'paired'): void }>()

/** One command does everything: install, register with the AI clients, start at login, check. */
const SETUP_COMMAND = 'npx -y crier-mcp setup'
// Manual fallbacks (under "Manual setup").
const PAIR_COMMAND = 'npx -y crier-mcp pair'
const CLIENTS = [
  { id: 'claude', label: 'Claude Code', file: '', snippet: 'claude mcp add crier -s user -- npx -y crier-mcp' },
  { id: 'codex', label: 'Codex', file: '~/.codex/config.toml', snippet: '[mcp_servers.crier]\ncommand = "npx"\nargs = ["-y", "crier-mcp"]' },
  {
    id: 'cursor', label: 'Cursor', file: '~/.cursor/mcp.json',
    snippet: JSON.stringify({ mcpServers: { crier: { command: 'npx', args: ['-y', 'crier-mcp'] } } }, null, 2),
  },
] as const

const client = ref<(typeof CLIENTS)[number]['id']>('claude')
const current = computed(() => CLIENTS.find((c) => c.id === client.value)!)
const copied = ref('')
const code = ref('')
const busy = ref(false)
const message = ref('')
const codeOk = computed(() => /^\d{6}$/.test(code.value.trim()))

let timer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(timer))

function copy(text: string, which: string) {
  try {
    void navigator.clipboard.writeText(text).catch(() => {})
  } catch {
    return
  }
  copied.value = which
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = ''), 1500)
}

async function pair() {
  if (!codeOk.value || busy.value) return
  message.value = ''
  busy.value = true
  try {
    const r = (await send({ type: 'conn:pair', code: code.value.trim() })) as { ok?: boolean; error?: string } | undefined
    if (r?.ok) {
      code.value = ''
      emit('paired')
    } else if (r?.error === 'bad_code' || r?.error === 'offline') message.value = t(`pair.${r.error}`)
    else message.value = t('pair.failed', { msg: r?.error ?? '' })
  } catch (e) {
    message.value = t('pair.failed', { msg: e instanceof Error ? e.message : String(e) })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="setup" data-testid="setup">
    <div v-if="badKey" class="alert alert-bad" data-testid="bad-key">{{ t('badKey') }}</div>
    <div class="setup-head">
      <h2 class="setup-title">{{ t('setupTitle') }}</h2>
      <p class="muted">{{ t('setupIntro') }}</p>
    </div>

    <div class="snippet" data-testid="setup-command">
      <div class="snippet-bar">
        <span class="snippet-caption">{{ t('configRun') }}</span>
        <button class="copy-btn" data-testid="copy-setup" @click="copy(SETUP_COMMAND, 'setup')">
          <span class="ico" v-html="copied === 'setup' ? checkIcon : copyIcon" />
          <span>{{ copied === 'setup' ? t('copiedShort') : t('copy') }}</span>
        </button>
      </div>
      <pre><code>{{ SETUP_COMMAND }}</code></pre>
    </div>
    <p class="muted small">{{ t('setupHint') }}</p>

    <details class="advanced" data-testid="advanced">
      <summary>{{ t('manualSetup') }}</summary>
    <ol class="steps">
      <li class="step">
        <span class="step-num">1</span>
        <div class="step-main">
          <div class="step-title">{{ t('step1Title') }}</div>
          <div class="snippet">
            <div class="snippet-bar">
              <span class="snippet-caption">{{ t('configRun') }}</span>
              <button class="copy-btn" data-testid="copy-pair" @click="copy(PAIR_COMMAND, 'pair')">
                <span class="ico" v-html="copied === 'pair' ? checkIcon : copyIcon" />
                <span>{{ copied === 'pair' ? t('copiedShort') : t('copy') }}</span>
              </button>
            </div>
            <pre><code>{{ PAIR_COMMAND }}</code></pre>
          </div>
          <p class="muted small">{{ t('step1Hint') }}</p>
        </div>
      </li>

      <li class="step">
        <span class="step-num">2</span>
        <div class="step-main">
          <div class="step-title">{{ t('step2Title') }}</div>
          <div class="segmented" role="tablist">
            <button
              v-for="c in CLIENTS" :key="c.id" role="tab" :data-testid="`tab-${c.id}`"
              :aria-selected="client === c.id" :class="{ active: client === c.id }" @click="client = c.id"
            >{{ c.label }}</button>
          </div>
          <div class="snippet">
            <div class="snippet-bar">
              <span class="snippet-caption">{{ current.file ? t('configFile', { file: current.file }) : t('configRun') }}</span>
              <button class="copy-btn" data-testid="copy-config" @click="copy(current.snippet, 'config')">
                <span class="ico" v-html="copied === 'config' ? checkIcon : copyIcon" />
                <span>{{ copied === 'config' ? t('copiedShort') : t('copy') }}</span>
              </button>
            </div>
            <pre><code>{{ current.snippet }}</code></pre>
          </div>
        </div>
      </li>

      <li class="step">
        <span class="step-num">3</span>
        <div class="step-main">
          <div class="step-title">{{ t('step3Title') }}</div>
          <form class="pair-row" data-testid="pair-form" @submit.prevent="pair">
            <input
              v-model="code" class="input code-input" data-testid="code" inputmode="numeric" maxlength="6"
              autocomplete="one-time-code" :placeholder="t('codePlaceholder')"
            />
            <button class="btn btn-primary" data-testid="pair" :disabled="busy || !codeOk">{{ t('pair') }}</button>
          </form>
          <p v-if="message" class="error-text">{{ message }}</p>
        </div>
      </li>
    </ol>
    </details>
  </section>
</template>

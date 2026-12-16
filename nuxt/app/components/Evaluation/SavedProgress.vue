<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ContinuedFrom, SavedEvaluationSummary } from '~~/shared/types/savedEvaluation'
import { MAX_ASSESSMENT_HISTORY, MAX_BACKUP_BYTES, MAX_REPORT_HISTORY, MAX_SCAN_HISTORY, MAX_WORKSPACE_BYTES } from '~~/shared/utils/savedEvaluation'
import { localDate } from '~~/app/utils/localDate'

const props = defineProps<{ name?: string, bytes: number, entries: SavedEvaluationSummary[], busy: boolean, dirty: boolean, error: string | null, status: string, pending: boolean, secured: boolean, continuedFrom?: ContinuedFrom, samples: number, history: { scans: number, reports: number, assessments: number } }>()
const emit = defineEmits<{ refresh: [], save: [], open: [id: string], remove: [id: string], backup: [], import: [text: string], discard: [], download: [id: string], continue: [] }>()
const fileError = ref(false)
const megabytes = (value: number) => Math.ceil(value / 1024 / 1024)
const nearLimit = computed(() => props.bytes > MAX_WORKSPACE_BYTES * 0.8)
const hasHistory = computed(() => !!(props.history.scans || props.history.reports || props.history.assessments))
// Warns while there is still room for the current work, not only when the next scan is refused.
const historyNearlyFull = computed(() => props.history.scans + 2 * props.samples > MAX_SCAN_HISTORY || props.history.reports + 2 > MAX_REPORT_HISTORY || props.history.assessments > MAX_ASSESSMENT_HISTORY * 0.9)
// The details stay out of the way until they are needed, or until something in them needs attention.
const menu = ref(false)
watch(() => nearLimit.value || historyNearlyFull.value || props.error === 'too-large', (value) => {
  if (value) menu.value = true
}, { immediate: true })
watch(() => props.status, (value) => {
  if (['opened', 'imported', 'continued'].includes(value)) menu.value = false
})
const discard = () => {
  menu.value = false
  emit('discard')
}
const ask = (question: string, action: () => void) => {
  if (window.confirm(question)) action()
}
const readFile = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  fileError.value = false
  try {
    if (file.size > MAX_BACKUP_BYTES) throw new Error('File is too large')
    emit('import', await file.text())
  } catch {
    fileError.value = true
  } finally {
    input.value = ''
  }
}
</script>

<template>
  <section
    class="mb-5 flex min-w-0 flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4"
    data-saved-progress
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 [overflow-wrap:anywhere]">
        <h2 class="font-semibold">
          {{ name || $t('eval_title') }}
        </h2>
        <p
          class="text-sm text-gray-600"
          role="status"
        >
          {{ $t(dirty ? 'saved_dirty' : 'saved_clean') }}
        </p>
      </div>
      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          :disabled="busy || pending"
          class="rounded bg-indigo-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
          data-save
          @click="emit('save')"
        >
          {{ $t('saved_save') }}
        </button>
        <button
          type="button"
          class="rounded border border-gray-400 px-4 py-2 text-sm"
          :aria-expanded="menu"
          aria-controls="saved-menu"
          data-saved-menu
          @click="menu = !menu"
        >
          {{ $t('saved_menu') }}
        </button>
      </div>
    </div>
    <p
      v-if="pending"
      class="text-sm text-amber-800"
    >
      {{ $t('manual_draft_help') }}
    </p>
    <p
      v-if="historyNearlyFull"
      class="text-sm text-amber-800"
      data-history-warning
    >
      {{ $t('saved_history_warning') }}
    </p>
    <p
      v-if="error || fileError"
      role="alert"
      class="text-sm text-red-800"
    >
      {{ $t(error ? 'saved_error_' + error : 'saved_file_error') }}
    </p>
    <p
      v-if="status"
      role="status"
      class="text-sm text-green-900"
    >
      {{ $t('saved_status_' + status) }}
    </p>
    <div
      v-show="menu"
      id="saved-menu"
      class="space-y-4 border-t border-gray-200 pt-4"
    >
      <fieldset
        :disabled="busy"
        class="min-w-0 space-y-3"
      >
        <h3 class="font-semibold">
          {{ $t('saved_title') }}
        </h3>
        <ul class="space-y-3">
          <li
            v-for="entry in entries"
            :key="entry.id"
            :data-saved-id="entry.id"
            class="flex flex-wrap items-center justify-between gap-3 rounded border border-gray-200 p-3 text-sm [overflow-wrap:anywhere]"
          >
            <div class="min-w-0">
              <p class="font-semibold">
                {{ entry.name || $t('eval_title') }}
              </p><p>{{ localDate(entry.savedAt, $i18n?.locale) }} · {{ $t('saved_revision', { revision: entry.revision, samples: entry.samples }) }}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                :disabled="dirty || pending"
                class="rounded border px-3 py-2 disabled:opacity-50"
                :aria-label="$t('saved_open_label', { name: entry.name || $t('eval_title') })"
                @click="emit('open', entry.id)"
              >
                {{ $t('saved_open') }}
              </button><button
                type="button"
                class="rounded border px-3 py-2"
                :aria-label="$t('saved_download_label', { name: entry.name || $t('eval_title') })"
                data-download-copy
                @click="emit('download', entry.id)"
              >
                {{ $t('saved_download') }}
              </button><button
                type="button"
                class="rounded border px-3 py-2"
                :aria-label="$t('saved_remove_label', { name: entry.name || $t('eval_title') })"
                data-remove-copy
                @click="ask($t('saved_remove_confirm', { name: entry.name || $t('eval_title') }), () => emit('remove', entry.id))"
              >
                {{ $t('saved_remove') }}
              </button>
            </div>
          </li>
        </ul>
        <p
          v-if="!entries.length"
          class="text-sm"
        >
          {{ $t('saved_none') }}
        </p>
        <button
          type="button"
          class="rounded border px-3 py-2 text-sm"
          @click="emit('refresh')"
        >
          {{ $t('saved_refresh') }}
        </button>
        <div class="flex flex-wrap gap-3 border-t border-gray-200 pt-4">
          <button
            type="button"
            :disabled="pending"
            class="rounded border border-gray-400 px-4 py-2 text-sm disabled:opacity-50"
            data-backup
            @click="emit('backup')"
          >
            {{ $t('saved_backup') }}
          </button>
          <button
            type="button"
            class="rounded border border-gray-400 px-4 py-2 text-sm"
            data-discard
            @click="dirty || pending ? ask($t('saved_discard_confirm'), discard) : discard()"
          >
            {{ $t(dirty || pending ? 'saved_discard' : 'saved_new') }}
          </button>
        </div>
        <label class="block text-sm font-medium">{{ $t('saved_import') }}<input
          type="file"
          accept="application/json,.json"
          :disabled="dirty || pending"
          class="mt-1 block w-full min-w-0 text-sm disabled:opacity-50"
          @change="readFile"
        ></label>
        <p
          v-if="dirty || pending"
          class="text-sm text-gray-600"
        >
          {{ $t('saved_switch_help') }}
        </p>
      </fieldset>
      <p class="text-sm text-gray-600">
        {{ $t('saved_storage_help') }}
      </p>
      <p class="text-sm text-gray-600">
        {{ $t('saved_private_help') }}
      </p>
      <p
        v-if="bytes"
        class="text-sm"
        :class="nearLimit ? 'text-amber-800' : 'text-gray-600'"
        data-workspace-size
      >
        {{ $t('saved_size', { size: megabytes(bytes), limit: megabytes(MAX_WORKSPACE_BYTES) }) }}
        <span v-if="nearLimit">{{ $t('saved_size_warning') }}</span>
      </p>
      <p
        v-if="continuedFrom"
        class="text-sm text-gray-600 [overflow-wrap:anywhere]"
        data-continued-from
      >
        {{ $t('saved_continued_from', { date: localDate(continuedFrom.savedAt, $i18n?.locale), revision: continuedFrom.revision, scans: continuedFrom.scans, reports: continuedFrom.reports, assessments: continuedFrom.assessments, id: continuedFrom.id }) }}
      </p>
      <details
        :open="nearLimit || historyNearlyFull || error === 'too-large' || undefined"
        data-saved-history
      >
        <summary class="cursor-pointer text-sm font-medium">
          {{ $t('saved_history') }}
        </summary><p class="mt-2 text-sm">
          {{ $t('saved_history_help') }}
        </p><p class="mt-2 text-sm">
          {{ $t('saved_history_counts', { ...history, maxScans: MAX_SCAN_HISTORY, maxReports: MAX_REPORT_HISTORY, maxAssessments: MAX_ASSESSMENT_HISTORY }) }}
        </p>
        <template v-if="hasHistory">
          <p class="mt-2 text-sm">
            {{ $t('saved_continue_help') }}
          </p>
          <button
            type="button"
            :disabled="busy || pending || !secured"
            class="mt-2 rounded border px-3 py-2 text-sm disabled:opacity-50"
            data-continue-copy
            @click="ask($t('saved_continue_confirm', history), () => emit('continue'))"
          >
            {{ $t('saved_continue') }}
          </button>
          <p
            v-if="!secured"
            class="mt-2 text-sm text-gray-600"
          >
            {{ $t('saved_continue_first') }}
          </p>
        </template>
      </details>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { Evaluation } from '~~/shared/types/evaluation'
import { duplicateSampleIds, MAX_EVALUATION_SAMPLES, newEvaluationSample, parseBulkUrls, parseTypeTags, validSampleUrl } from '~~/shared/utils/evaluation'

const props = defineProps<{ modelValue: Evaluation, busy: boolean, busySampleId: string | null, statuses: Record<string, string>, sampleErrors: Record<string, string>, failures?: Record<string, string[]>, error: string | null, canBuild: boolean, settings: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: Evaluation], 'scan': [id: string], 'build': [], 'batch': [], 'draw': [] }>()
const bulk = ref('')
const bulkError = ref(false)
const bulkSummary = ref<HTMLElement | null>(null)
const duplicates = computed(() => new Set(duplicateSampleIds(props.modelValue.samples)))
const update = (value: Partial<Evaluation>) => emit('update:modelValue', { ...props.modelValue, ...value })
const patch = (id: string, value: Partial<Evaluation['samples'][number]>) => update({ samples: props.modelValue.samples.map(sample => sample.id === id ? { ...sample, ...value } : sample) })
const isBlank = (sample: Evaluation['samples'][number]) => !(sample.url.trim() || sample.name.trim() || sample.typeTags.length || sample.selectionReason.trim() || sample.preparation !== 'initial-page' || sample.state.description !== 'Initial page state' || sample.inventoryIds?.length || sample.selection?.kind === 'random' || sample.selection?.source || sample.selection?.method || props.modelValue.processes?.some(process => process.paths.some(path => path.steps.some(step => step.sampleId === sample.id))))
const editing = ref<string[]>([])
// A new evaluation already holds one blank sample. Until it is used, the list is shown as empty.
const shown = computed(() => props.modelValue.samples.length === 1 && isBlank(props.modelValue.samples[0]!) && !editing.value.includes(props.modelValue.samples[0]!.id) ? [] : props.modelValue.samples)
const list = ref<HTMLElement | null>(null)
const edit = async (id: string) => {
  editing.value = [...editing.value, id]
  await nextTick()
  list.value?.querySelector<HTMLElement>('[data-sample-id="' + id + '"] input')?.focus()
}
const add = () => {
  if (props.modelValue.samples.length >= MAX_EVALUATION_SAMPLES) return
  const sample = newEvaluationSample()
  update({ samples: [...props.modelValue.samples, sample] })
  return edit(sample.id)
}
const addButton = ref<HTMLButtonElement | null>(null)
const remove = (id: string) => {
  update({ samples: props.modelValue.samples.filter(item => item.id !== id) })
  addButton.value?.focus()
}
const paste = () => {
  const urls = parseBulkUrls(bulk.value)
  const existing = props.modelValue.samples.filter(sample => !isBlank(sample))
  if (!urls.length || urls.some(url => !validSampleUrl(url)) || existing.length + urls.length > MAX_EVALUATION_SAMPLES) {
    bulkError.value = true
    return
  }
  update({ samples: [...existing, ...urls.map(url => newEvaluationSample(url))] })
  bulk.value = ''
  bulkError.value = false
  // The form closes once there are samples, so keep the focus on its heading.
  bulkSummary.value?.focus()
}
const inputValue = (event: Event) => (event.target as HTMLInputElement).value
</script>

<template>
  <section
    class="rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:p-6"
    data-sample-editor
  >
    <fieldset
      :disabled="busy"
      class="min-w-0 space-y-5"
    >
      <details
        class="rounded border border-gray-200 p-3"
        :open="!shown.length"
      >
        <summary
          ref="bulkSummary"
          class="cursor-pointer font-medium"
        >
          {{ $t('eval_bulk') }}
        </summary>
        <label class="mt-3 block text-sm">{{ $t('eval_bulk_help') }}<textarea
          v-model="bulk"
          rows="4"
          class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          placeholder="https://example.com/"
        /></label>
        <button
          type="button"
          class="mt-3 rounded border border-gray-400 px-3 py-2 text-sm"
          @click="paste"
        >
          {{ $t('eval_add_urls') }}
        </button>
        <p
          v-if="bulkError"
          role="alert"
          class="mt-2 text-sm text-red-800"
        >
          {{ $t('eval_bulk_error') }}
        </p>
      </details>
      <p
        v-if="!shown.length"
        class="text-sm text-gray-600"
        data-no-samples
      >
        {{ $t('sample_none') }}
      </p>
      <p
        v-else
        class="text-sm text-gray-600"
      >
        {{ $t('eval_sample_limit', { count: modelValue.samples.length, limit: MAX_EVALUATION_SAMPLES }) }}
      </p>
      <ol
        v-if="shown.length"
        ref="list"
        class="divide-y divide-gray-200 rounded-lg border border-gray-300"
      >
        <li
          v-for="(sample, index) in shown"
          :key="sample.id"
          class="space-y-2 p-3"
          :data-sample-id="sample.id"
        >
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div class="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
              <h3 class="font-semibold">
                {{ index + 1 }}. {{ sample.name || sample.url || $t('sample_unnamed') }}
              </h3>
              <p
                v-if="sample.name && sample.url"
                class="text-sm text-gray-600"
              >
                {{ sample.url }}
              </p>
              <p
                role="status"
                class="text-sm text-gray-700"
              >
                {{ $t('eval_status_' + (statuses[sample.id] || 'unscanned')) }}
              </p>
            </div>
            <div class="flex gap-2">
              <button
                type="button"
                :disabled="!validSampleUrl(sample.url) || sample.preparation === 'manual'"
                class="rounded border border-blue-700 px-3 py-2 text-sm text-blue-800 disabled:opacity-50"
                :aria-label="$t('sample_scan_label', { index: index + 1, name: sample.name || sample.url || $t('sample_unnamed') })"
                data-scan-sample
                @click="emit('scan', sample.id)"
              >
                {{ busySampleId === sample.id ? $t('analyzing') : $t('sample_scan') }}
              </button>
              <button
                type="button"
                class="rounded border border-gray-400 px-3 py-2 text-sm"
                :aria-label="$t('sample_edit_label', { index: index + 1, name: sample.name || sample.url || $t('sample_unnamed') })"
                :aria-expanded="editing.includes(sample.id)"
                data-edit-sample
                @click="editing.includes(sample.id) ? editing = editing.filter(id => id !== sample.id) : edit(sample.id)"
              >
                {{ $t('sample_edit') }}
              </button>
            </div>
          </div>
          <p
            v-if="!validSampleUrl(sample.url)"
            class="text-sm text-amber-800"
          >
            {{ $t('sample_no_url') }}
          </p>
          <p
            v-if="duplicates.has(sample.id)"
            class="text-sm text-amber-800"
          >
            {{ $t('eval_duplicate') }}
          </p>
          <p
            v-if="sample.preparation === 'manual'"
            class="text-sm text-amber-800"
          >
            {{ $t('eval_manual_help') }}
          </p>
          <p
            v-if="sampleErrors[sample.id]"
            role="alert"
            class="break-words text-sm text-red-800"
          >
            {{ sampleErrors[sample.id] }}
          </p>
          <ul
            v-if="failures?.[sample.id]?.length"
            class="text-sm text-red-800 [overflow-wrap:anywhere]"
            data-sample-failure
          >
            <li
              v-for="reason in failures[sample.id]"
              :key="reason"
            >
              {{ reason }}
            </li>
          </ul>
          <div
            v-if="editing.includes(sample.id)"
            class="space-y-4 rounded bg-slate-50 p-4"
          >
            <label class="block text-sm font-medium">{{ $t('website_url') }}<input
              :value="sample.url"
              type="url"
              :disabled="!!sample.selection?.drawId"
              maxlength="4000"
              required
              class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
              placeholder="https://example.com/"
              @input="patch(sample.id, { url: inputValue($event) })"
            ></label>
            <div class="grid gap-4 md:grid-cols-2">
              <label class="block text-sm font-medium">{{ $t('eval_sample_name') }}<input
                :value="sample.name"
                maxlength="200"
                class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                @input="patch(sample.id, { name: inputValue($event) })"
              ></label>
              <label class="block text-sm font-medium">{{ $t('eval_types') }}<input
                :value="sample.typeTags.join(', ')"
                maxlength="2000"
                class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                :placeholder="$t('eval_types_example')"
                @change="patch(sample.id, { typeTags: parseTypeTags(inputValue($event)) })"
              ></label>
            </div>
            <label class="block text-sm font-medium">{{ $t('eval_selection_reason') }}<textarea
              :value="sample.selectionReason"
              maxlength="2000"
              rows="2"
              class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
              @input="patch(sample.id, { selectionReason: inputValue($event) })"
            /></label>
            <details class="rounded border border-gray-200 bg-white p-3">
              <summary class="cursor-pointer text-sm font-medium">
                {{ $t('sample_selection') }}
              </summary>
              <div class="mt-3 space-y-4">
                <fieldset
                  v-if="modelValue.inventory?.length"
                  class="grid min-w-0 gap-2 rounded border border-gray-200 p-3 sm:grid-cols-2"
                >
                  <legend class="px-1 text-sm font-medium">
                    {{ $t('planning_sample_links') }}
                  </legend>
                  <label
                    v-for="entry in modelValue.inventory"
                    :key="entry.id"
                    class="flex items-center gap-2 text-sm"
                  ><input
                    type="checkbox"
                    :checked="sample.inventoryIds?.includes(entry.id)"
                    @change="patch(sample.id, { inventoryIds: ($event.target as HTMLInputElement).checked ? [...(sample.inventoryIds || []), entry.id] : sample.inventoryIds?.filter(id => id !== entry.id) })"
                  >{{ entry.name || $t('planning_unnamed') }}</label>
                </fieldset>
                <label class="block text-sm font-medium">{{ $t('planning_selection_kind') }}<select
                  :value="sample.selection?.kind || 'structured'"
                  :disabled="!!sample.selection?.drawId"
                  class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                  @change="patch(sample.id, { selection: { source: sample.selection?.source || '', method: sample.selection?.method || '', kind: inputValue($event) as 'structured' | 'random' } })"
                ><option value="structured">{{ $t('planning_structured') }}</option><option value="random">{{ $t('planning_random') }}</option></select></label>
                <label
                  v-for="key in ['source', 'method'] as const"
                  :key="key"
                  class="block text-sm font-medium"
                >{{ $t('planning_selection_' + key) }}<input
                  :value="sample.selection?.[key]"
                  :disabled="!!sample.selection?.drawId"
                  maxlength="2000"
                  class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                  @input="patch(sample.id, { selection: { kind: sample.selection?.kind || 'structured', source: sample.selection?.source || '', method: sample.selection?.method || '', [key]: inputValue($event) } })"
                ></label>
                <p
                  v-if="sample.selection?.drawId"
                  class="text-sm text-gray-600"
                >
                  {{ $t('planning_draw_locked') }}
                </p>
                <label class="block text-sm font-medium">{{ $t('eval_preparation') }}<select
                  :disabled="!!sample.selection?.drawId"
                  :value="sample.preparation"
                  class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                  @change="patch(sample.id, { preparation: inputValue($event) as 'initial-page' | 'manual' })"
                ><option value="initial-page">{{ $t('eval_initial') }}</option><option value="manual">{{ $t('eval_manual') }}</option></select></label>
                <label class="block text-sm font-medium">{{ $t('eval_state') }}<textarea
                  :value="sample.state.description"
                  :disabled="!!sample.selection?.drawId"
                  maxlength="2000"
                  rows="2"
                  class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                  @input="patch(sample.id, { state: { ...sample.state, description: inputValue($event) } })"
                /></label>
              </div>
            </details>
            <button
              type="button"
              :disabled="modelValue.samples.length === 1"
              class="rounded border border-red-700 px-3 py-2 text-sm text-red-800 disabled:opacity-50"
              :aria-label="$t('eval_remove_sample', { index: index + 1 })"
              @click="remove(sample.id)"
            >
              {{ $t('eval_remove') }}
            </button>
          </div>
        </li>
      </ol>
      <button
        v-if="shown.length"
        ref="addButton"
        type="button"
        :disabled="modelValue.samples.length >= MAX_EVALUATION_SAMPLES"
        class="rounded border border-gray-400 px-4 py-2 text-sm disabled:opacity-50"
        data-add-sample
        @click="add"
      >
        {{ $t('eval_add_sample') }}
      </button>
      <details class="rounded border border-gray-200 p-3">
        <summary class="cursor-pointer font-medium">
          {{ $t('sample_settings') }}: {{ settings }}
        </summary>
        <div class="mt-3">
          <slot />
        </div>
        <p class="mt-3 text-sm text-gray-600">
          {{ $t('batch_help') }}
        </p>
        <p class="mt-2 text-sm text-gray-600">
          {{ $t('eval_session_only') }}
        </p>
      </details>
      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          :disabled="!shown.length"
          class="rounded bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-50"
          data-scan-all
          @click="emit('batch')"
        >
          {{ $t('batch_start') }}
        </button>
        <button
          type="button"
          :disabled="!canBuild"
          class="rounded border border-indigo-700 px-4 py-3 font-semibold text-indigo-800 disabled:opacity-50"
          data-build-report
          @click="emit('build')"
        >
          {{ $t('eval_build_report') }}
        </button>
      </div>
      <p class="text-sm text-gray-600">
        {{ $t('eval_build_help') }}
      </p>
      <p
        v-if="error"
        role="alert"
        class="text-sm text-red-800"
      >
        {{ error }}
      </p>
      <div class="border-t border-gray-200 pt-5">
        <h3 class="font-semibold">
          {{ $t('optional_details') }}
        </h3>
        <p class="mt-1 text-sm text-gray-600">
          {{ $t('optional_details_help') }}
        </p>
      </div>
      <EvaluationPlanningEditor
        :model-value="modelValue"
        :busy="busy"
        part="sampling"
        @update:model-value="emit('update:modelValue', $event)"
        @draw="emit('draw')"
      />
      <EvaluationProcessEditor
        :model-value="modelValue"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </fieldset>
  </section>
</template>

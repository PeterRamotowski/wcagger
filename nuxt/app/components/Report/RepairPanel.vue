<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { PresentedRepair, RepairRecommendation } from '~~/shared/types/repair'
import type { GroupedReport, ReportFinding } from '~~/shared/types/report'
import { normalizeRepairs, repairOccurrences } from '~~/shared/utils/repairs'
import { newRecordId } from '~~/shared/utils/evaluation'
import { localDate } from '~~/app/utils/localDate'

const props = defineProps<{ report: GroupedReport, selected: ReportFinding[], busy: boolean, disabled: boolean }>()
const emit = defineEmits<{ repair: [value: RepairRecommendation], select: [ids: string[]], pending: [value: boolean] }>()
const blank = { title: '', recommendation: '', retest: '', reviewer: '' }
const form = ref({ ...blank })
const revising = ref<PresentedRepair | null>(null)
const error = ref<string | null>(null)
const pending = computed(() => !!revising.value || Object.values(form.value).some(value => value.trim()))
watch(pending, value => emit('pending', value), { flush: 'sync' })
onBeforeUnmount(() => {
  if (pending.value) emit('pending', false)
})
const findings = computed(() => new Map(props.report.findings.map(item => [item.id, item])))
const samples = (ids: string[]) => (props.report.evaluation?.samples ?? []).filter(sample => ids.includes(sample.id)).map(sample => sample.name || sample.url).join(', ')
const reset = () => {
  revising.value = null
  form.value = { ...blank }
  error.value = null
}
const revise = (item: PresentedRepair) => {
  revising.value = item
  form.value = { title: item.title, recommendation: item.recommendation, retest: item.retest, reviewer: '' }
  emit('select', item.findingIds)
}
const record = (withdrawn = false) => {
  const previous = revising.value
  const linked = repairOccurrences(props.selected)
  const known = new Set(linked.map(item => item.id))
  // Places that tools no longer report stay referenced until they are retested.
  const current = new Set(previous?.findingIds.flatMap(id => findings.value.get(id)?.occurrences.map(item => item.id) ?? []))
  const occurrences = withdrawn ? previous!.occurrences : [...linked, ...(previous?.missing ? previous.occurrences.filter(item => !known.has(item.id) && !current.has(item.id)) : [])]
  error.value = null
  if (!form.value.title.trim() || !form.value.recommendation.trim() || !form.value.reviewer.trim() || !occurrences.length) {
    error.value = 'repair_required'
    return
  }
  try {
    const id = newRecordId()
    const repair = normalizeRepairs([{ ...form.value, schemaVersion: 1, id, repairId: previous?.repairId ?? id, recordedAt: new Date().toISOString(), withdrawn, occurrences }])[0]!
    reset()
    emit('repair', repair)
  } catch { error.value = 'repair_invalid' }
}
</script>

<template>
  <details
    class="rounded-lg border border-gray-200 bg-slate-50 p-4 text-sm"
    :open="pending || undefined"
    data-repairs
  >
    <summary class="cursor-pointer text-base font-semibold">
      {{ $t('repair_title') }} ({{ report.repairs.length }})
    </summary>
    <p class="mt-3 text-gray-700">
      {{ $t('repair_help') }}
    </p>
    <article
      v-for="item in report.repairs"
      :key="item.repairId"
      class="mt-3 space-y-2 rounded border border-gray-300 bg-white p-3 [overflow-wrap:anywhere]"
      data-repair
    >
      <h4 class="font-semibold">
        {{ item.title }}
      </h4>
      <p class="whitespace-pre-wrap">
        {{ item.recommendation }}
      </p>
      <p
        v-if="item.retest"
        class="whitespace-pre-wrap"
      >
        {{ $t('repair_retest') }}: {{ item.retest }}
      </p>
      <p>{{ $t('repair_linked') }} ({{ item.findingIds.length }}):</p>
      <ul class="list-disc pl-5">
        <li
          v-for="id in item.findingIds.slice(0, 20)"
          :key="id"
        >
          {{ findings.get(id)!.title }} · {{ findings.get(id)!.issueType }} · {{ $t('finding_status_' + findings.get(id)!.interpretation.status) }} · {{ $t('group_occurrences') }}: {{ findings.get(id)!.occurrences.length }} · {{ $t('wf_finding_reference') }}: {{ id }}
        </li>
      </ul>
      <p v-if="item.findingIds.length > 20">
        {{ $t('group_more_places', { count: item.findingIds.length - 20 }) }}
      </p>
      <p>{{ $t('group_sampled_pages') }}: {{ samples(item.sampleIds) }}</p>
      <p v-if="item.missing">
        {{ $t('repair_missing', { count: item.missing }) }}
      </p>
      <p class="text-gray-600">
        {{ item.reviewer }} · {{ localDate(item.recordedAt, $i18n?.locale) }} · {{ $t('repair_versions', { count: item.versions }) }}
      </p>
      <button
        type="button"
        :disabled="busy || disabled || pending"
        class="rounded border border-gray-400 px-3 py-2 disabled:opacity-50"
        @click="revise(item)"
      >
        {{ $t('repair_revise') }}<span class="sr-only">: {{ item.title }}</span>
      </button>
    </article>
    <fieldset
      :disabled="busy || disabled"
      class="mt-4 min-w-0 space-y-3"
    >
      <legend class="font-semibold">
        {{ $t(revising ? 'repair_revise' : 'repair_new') }}
      </legend>
      <p>{{ $t('group_selected', { count: selected.length }) }}</p>
      <label
        v-for="[key, label, max, rows] in [['title', 'repair_name', 500, 1], ['recommendation', 'repair_recommendation', 10000, 3], ['retest', 'repair_retest', 5000, 2], ['reviewer', 'group_reviewer', 200, 1]] as const"
        :key="key"
        class="block font-medium"
      >{{ $t(label) }}<textarea
        v-model="form[key]"
        :maxlength="max"
        :rows="rows"
        :data-repair-field="key"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      /></label>
      <p
        v-if="error"
        role="alert"
        class="text-red-800"
      >
        {{ $t(error) }}
      </p>
      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          class="rounded bg-indigo-700 px-4 py-2 font-semibold text-white"
          data-record-repair
          @click="record()"
        >
          {{ $t('repair_record') }}
        </button>
        <button
          v-if="revising"
          type="button"
          class="rounded border border-gray-400 px-4 py-2"
          data-withdraw-repair
          @click="record(true)"
        >
          {{ $t('repair_withdraw') }}
        </button>
        <button
          type="button"
          :disabled="!pending"
          class="rounded border px-4 py-2 disabled:opacity-50"
          @click="reset"
        >
          {{ $t('repair_cancel') }}
        </button>
      </div>
    </fieldset>
  </details>
</template>

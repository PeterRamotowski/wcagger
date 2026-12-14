<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { FindingReview, ReviewLevel } from '~~/shared/types/findingReview'
import type { GroupedReport, ReportFinding, RetestItem } from '~~/shared/types/report'
import { canBeFixed, createFindingReview, needsTest, FINDING_REVIEW_STATUSES, REVIEW_LEVELS } from '~~/shared/utils/findingReviews'
import { ASSESSMENT_METHODS } from '~~/shared/utils/manualAssessments'
import { newRecordId } from '~~/shared/utils/evaluation'

const props = defineProps<{ finding: ReportFinding | RetestItem, report: GroupedReport, busy: boolean, defaults: { reviewer: string, environment: string } }>()
const emit = defineEmits<{ review: [value: FindingReview], pending: [value: boolean] }>()
const order = (id: string) => props.report.evaluation!.samples.findIndex(sample => sample.id === id)
const samples = computed(() => [...new Set(props.finding.occurrences.map(item => item.sampleId))].sort((a, b) => order(a) - order(b)).map((id) => {
  const occurrences = props.finding.occurrences.filter(item => item.sampleId === id)
  return { id, label: (occurrences[0]!.sampleName || occurrences[0]!.url) + ' · ' + occurrences[0]!.state, count: occurrences.length }
}))
const blank = () => ({ status: '' as FindingReview['status'] | '', rationale: '', impact: '', ...props.defaults, methods: [] as FindingReview['methods'], priority: '' as ReviewLevel | '', confidence: '' as ReviewLevel | '', sampleIds: samples.value.length === 1 ? [samples.value[0]!.id] : [] as string[] })
const form = ref(blank())
const baseline = ref(JSON.stringify(form.value))
const pending = computed(() => JSON.stringify(form.value) !== baseline.value)
const error = ref<string | null>(null)
const reset = () => {
  form.value = blank()
  baseline.value = JSON.stringify(form.value)
  error.value = null
}
watch(pending, value => emit('pending', value), { flush: 'sync' })
watch(() => props.defaults, () => {
  if (!pending.value) reset()
})
onBeforeUnmount(() => emit('pending', false))
const record = () => {
  error.value = null
  if (!form.value.status || !form.value.rationale.trim() || !form.value.reviewer.trim() || !form.value.sampleIds.length) {
    error.value = 'finding_review_required'
    return
  }
  if (needsTest(form.value.status) && (!form.value.methods.length || !form.value.environment.trim())) {
    error.value = 'finding_review_tested'
    return
  }
  if (form.value.status === 'fixed' && !props.finding.occurrences.filter(item => form.value.sampleIds.includes(item.sampleId)).every(canBeFixed)) {
    error.value = 'finding_review_not_fixable'
    return
  }
  try {
    const { sampleIds, status, priority, confidence, impact, ...draft } = form.value
    const review = createFindingReview(newRecordId(), { ...draft, status, ...(impact.trim() && { impact }), priority: priority || undefined, confidence: confidence || undefined }, props.finding, sampleIds, props.report.evaluation!, props.report.runs)
    reset()
    emit('review', review)
  } catch { error.value = 'finding_review_invalid' }
}
</script>

<template>
  <fieldset
    :disabled="busy"
    class="mt-3 min-w-0 space-y-3 rounded border border-indigo-200 bg-white p-3"
    data-finding-review-form
  >
    <p class="text-sm text-gray-600">
      {{ $t('finding_review_help') }}
    </p>
    <label class="block text-sm font-medium">{{ $t('finding_review_decision') }}<select
      v-model="form.status"
      class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
    ><option
      value=""
      disabled
    >{{ $t('finding_review_choose') }}</option><option
      v-for="status in FINDING_REVIEW_STATUSES.filter(item => item !== 'fixed' || finding.occurrences.some(canBeFixed))"
      :key="status"
      :value="status"
    >{{ $t('finding_status_' + status) }}: {{ $t('finding_meaning_' + status) }}</option></select></label>
    <fieldset class="space-y-2">
      <legend class="text-sm font-medium">
        {{ $t('finding_review_samples') }}
      </legend>
      <p class="text-sm text-gray-600">
        {{ $t('finding_review_samples_help') }}
      </p>
      <label
        v-for="sample in samples"
        :key="sample.id"
        class="flex items-start gap-2 text-sm [overflow-wrap:anywhere]"
      ><input
        v-model="form.sampleIds"
        type="checkbox"
        :value="sample.id"
        class="mt-1"
      >{{ sample.label }} ({{ $t('group_occurrences') }}: {{ sample.count }})</label>
      <button
        v-if="samples.length > 1"
        type="button"
        class="rounded border border-gray-400 px-3 py-2 text-sm"
        @click="form.sampleIds = samples.map(sample => sample.id)"
      >
        {{ $t('finding_review_all_samples') }}
      </button>
    </fieldset>
    <label
      v-for="[key, label, max] in [['rationale', 'finding_rationale', 5000], ['impact', 'finding_impact', 5000], ['reviewer', 'group_reviewer', 200], ['environment', 'manual_environment', 2000]] as const"
      :key="key"
      class="block text-sm font-medium"
    >{{ $t(label) }}<textarea
      v-model="form[key]"
      :maxlength="max"
      :rows="key === 'rationale' ? 3 : 1"
      :data-review-field="key"
      class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
    /></label>
    <fieldset class="space-y-2">
      <legend class="text-sm font-medium">
        {{ $t('manual_methods') }}
      </legend>
      <label
        v-for="method in ASSESSMENT_METHODS"
        :key="method"
        class="flex items-center gap-2 text-sm"
      ><input
        v-model="form.methods"
        type="checkbox"
        :value="method"
      >{{ $t('manual_method_' + method) }}</label>
    </fieldset>
    <div class="grid gap-3 sm:grid-cols-2">
      <label
        v-for="key in ['priority', 'confidence'] as const"
        :key="key"
        class="block text-sm font-medium"
      >{{ $t('finding_' + key) }}<select
        v-model="form[key]"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('finding_level_none') }}</option><option
        v-for="level in REVIEW_LEVELS"
        :key="level"
        :value="level"
      >{{ $t('finding_level_' + level) }}</option></select></label>
    </div>
    <p
      v-if="error"
      role="alert"
      class="text-sm text-red-800"
    >
      {{ $t(error) }}
    </p>
    <div class="flex flex-wrap gap-3">
      <button
        type="button"
        class="rounded bg-indigo-700 px-4 py-2 text-sm font-semibold text-white"
        data-record-finding-review
        @click="record"
      >
        {{ $t('finding_review_record') }}
      </button>
      <button
        type="button"
        :disabled="!pending"
        class="rounded border px-4 py-2 text-sm disabled:opacity-50"
        @click="reset"
      >
        {{ $t('finding_review_cancel') }}
      </button>
    </div>
  </fieldset>
</template>

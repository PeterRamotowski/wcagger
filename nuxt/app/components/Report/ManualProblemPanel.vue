<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { GroupedReport } from '~~/shared/types/report'
import type { ReviewLevel } from '~~/shared/types/findingReview'
import type { AssessmentMethod } from '~~/shared/types/manualAssessment'
import type { ManualProblem, ManualProblemStatus, PresentedManualProblem } from '~~/shared/types/manualProblem'
import { REVIEW_LEVELS } from '~~/shared/utils/findingReviews'
import { createManualProblem, MANUAL_PROBLEM_STATUSES } from '~~/shared/utils/manualProblems'
import { ASSESSMENT_METHODS, criteriaForTarget } from '~~/shared/utils/manualAssessments'
import { newRecordId } from '~~/shared/utils/evaluation'
import { localDate } from '~~/app/utils/localDate'

const props = defineProps<{ report: GroupedReport, busy: boolean, disabled: boolean, defaults: { reviewer: string, environment: string } }>()
const emit = defineEmits<{ problem: [value: ManualProblem], pending: [value: boolean] }>()
const FIELDS = [['title', 'problem_name', 500, 1], ['description', 'problem_description', 10000, 3], ['location', 'problem_location', 5000, 1], ['impact', 'finding_impact', 5000, 2], ['recommendation', 'repair_recommendation', 10000, 2], ['retest', 'repair_retest', 5000, 2]] as const
const blank = () => ({ title: '', description: '', location: '', impact: '', recommendation: '', retest: '', criteria: [] as string[], priority: '' as ReviewLevel | '', ...props.defaults, methods: [] as AssessmentMethod[], statuses: {} as Record<string, ManualProblemStatus | ''> })
const form = ref(blank())
const baseline = ref(JSON.stringify(form.value))
const revising = ref<PresentedManualProblem | null>(null)
const error = ref<string | null>(null)
const samples = computed(() => props.report.evaluation!.samples)
// Criteria outside the current target stay listed while a problem still refers to them.
const criteria = computed(() => criteriaForTarget(props.report.evaluation!.targetStandard))
const pending = computed(() => !!revising.value || JSON.stringify(form.value) !== baseline.value)
watch(pending, value => emit('pending', value), { flush: 'sync' })
onBeforeUnmount(() => {
  if (pending.value) emit('pending', false)
})
const reset = () => {
  revising.value = null
  form.value = blank()
  baseline.value = JSON.stringify(form.value)
  error.value = null
}
watch(() => props.defaults, () => {
  if (!pending.value) reset()
})
const revise = (item: PresentedManualProblem) => {
  revising.value = item
  const { title, description, location, impact, recommendation, retest } = item
  form.value = { title, description, location, impact, recommendation, retest, criteria: [...item.criteria], priority: item.priority ?? '', ...props.defaults, methods: [], statuses: Object.fromEntries(item.places.map(place => [place.sampleId, place.status])) }
}
const record = (withdrawn = false) => {
  error.value = null
  const previous = revising.value ?? undefined
  const { statuses, priority, ...draft } = form.value
  const chosen = Object.fromEntries(Object.entries(statuses).filter(([, status]) => status)) as Record<string, ManualProblemStatus>
  if (!draft.title.trim() || !draft.description.trim() || !draft.reviewer.trim() || !samples.value.some(sample => chosen[sample.id])) {
    error.value = 'problem_required'
    return
  }
  if (Object.values(chosen).some(status => status !== 'unresolved') && (!draft.methods.length || !draft.environment.trim())) {
    error.value = 'finding_review_tested'
    return
  }
  try {
    const problem = createManualProblem(newRecordId(), { ...draft, priority: priority || undefined }, chosen, props.report.evaluation!, previous, withdrawn)
    reset()
    emit('problem', problem)
  } catch { error.value = 'problem_invalid' }
}
const places = (item: PresentedManualProblem, status: ManualProblemStatus) => item.places.filter(place => place.status === status).map(place => samples.value.find(sample => sample.id === place.sampleId)?.name || place.label).join(', ')
</script>

<template>
  <details
    class="rounded-lg border border-gray-200 bg-slate-50 p-4 text-sm"
    :open="pending || undefined"
    data-manual-problems
  >
    <summary class="cursor-pointer text-base font-semibold">
      {{ $t('problem_title') }} ({{ report.manualProblems.length }})
    </summary>
    <p class="mt-3 text-gray-700">
      {{ $t('problem_help') }}
    </p>
    <article
      v-for="item in report.manualProblems"
      :key="item.problemId"
      class="mt-3 space-y-2 rounded border border-gray-300 bg-white p-3 [overflow-wrap:anywhere]"
      data-manual-problem
    >
      <h4 class="font-semibold">
        {{ item.title }}
      </h4>
      <p class="whitespace-pre-wrap">
        {{ item.description }}
      </p>
      <p v-if="item.criteria.length">
        WCAG: {{ item.criteria.join(', ') }}
      </p>
      <p
        v-for="status in MANUAL_PROBLEM_STATUSES.filter(value => places(item, value))"
        :key="status"
      >
        {{ $t('finding_status_' + status) }}: {{ places(item, status) }}
      </p>
      <p
        v-if="item.staleSampleIds.length"
        class="text-amber-900"
      >
        {{ $t('problem_stale', { count: item.staleSampleIds.length }) }}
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
        {{ $t('problem_revise') }}<span class="sr-only">: {{ item.title }}</span>
      </button>
    </article>
    <fieldset
      :disabled="busy || disabled"
      class="mt-4 min-w-0 space-y-3"
    >
      <legend class="font-semibold">
        {{ $t(revising ? 'problem_revise' : 'problem_new') }}
      </legend>
      <label
        v-for="[key, label, max, rows] in FIELDS"
        :key="key"
        class="block font-medium"
      >{{ $t(label) }}<textarea
        v-model="form[key]"
        :maxlength="max"
        :rows="rows"
        :data-problem-field="key"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      /></label>
      <fieldset class="space-y-2">
        <legend class="font-medium">
          {{ $t('problem_samples') }}
        </legend>
        <p class="text-gray-600">
          {{ $t('problem_samples_help') }}
        </p>
        <label
          v-for="sample in samples"
          :key="sample.id"
          class="grid gap-1 [overflow-wrap:anywhere] sm:grid-cols-2 sm:items-center sm:gap-3"
        >{{ sample.name || sample.url }} · {{ sample.state.description }}<select
          v-model="form.statuses[sample.id]"
          data-problem-sample
          class="block w-full rounded border border-gray-300 px-3 py-2"
        ><option :value="undefined">{{ $t('problem_not_recorded_here') }}</option><option
          v-for="status in MANUAL_PROBLEM_STATUSES.filter(value => value !== 'fixed' || revising?.places.some(place => place.sampleId === sample.id))"
          :key="status"
          :value="status"
        >{{ $t('finding_status_' + status) }}</option></select></label>
      </fieldset>
      <label class="block font-medium">{{ $t('problem_criteria') }}<select
        v-model="form.criteria"
        multiple
        size="6"
        data-problem-criteria
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option
        v-for="criterion in [...criteria, ...form.criteria.filter(id => !criteria.some(item => item.id === id)).map(id => ({ id, title: '', level: '' }))]"
        :key="criterion.id"
        :value="criterion.id"
      >{{ criterion.id }} {{ criterion.title }}</option></select></label>
      <label class="block font-medium">{{ $t('finding_priority') }}<select
        v-model="form.priority"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('finding_level_none') }}</option><option
        v-for="level in REVIEW_LEVELS"
        :key="level"
        :value="level"
      >{{ $t('finding_level_' + level) }}</option></select></label>
      <fieldset class="space-y-2">
        <legend class="font-medium">
          {{ $t('manual_methods') }}
        </legend>
        <label
          v-for="method in ASSESSMENT_METHODS"
          :key="method"
          class="flex items-center gap-2"
        ><input
          v-model="form.methods"
          type="checkbox"
          :value="method"
        >{{ $t('manual_method_' + method) }}</label>
      </fieldset>
      <label
        v-for="[key, label, max] in [['environment', 'manual_environment', 2000], ['reviewer', 'group_reviewer', 200]] as const"
        :key="key"
        class="block font-medium"
      >{{ $t(label) }}<textarea
        v-model="form[key]"
        :maxlength="max"
        rows="1"
        :data-problem-field="key"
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
          data-record-problem
          @click="record()"
        >
          {{ $t('problem_record') }}
        </button>
        <button
          v-if="revising"
          type="button"
          class="rounded border border-gray-400 px-4 py-2"
          data-withdraw-problem
          @click="record(true)"
        >
          {{ $t('problem_withdraw') }}
        </button>
        <button
          type="button"
          :disabled="!pending"
          class="rounded border px-4 py-2 disabled:opacity-50"
          @click="reset"
        >
          {{ $t('problem_cancel') }}
        </button>
      </div>
    </fieldset>
  </details>
</template>

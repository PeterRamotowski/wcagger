<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { DeepReadonly } from 'vue'
import type { AccessibilityCheckResults } from '~~/shared/types/accessibility'
import type { FindingGroupingDecision } from '~~/shared/types/scanEvidence'
import type { FindingReview } from '~~/shared/types/findingReview'
import type { RepairRecommendation } from '~~/shared/types/repair'
import type { ManualProblem } from '~~/shared/types/manualProblem'
import { groupedReport } from '~~/app/utils/groupedReport'
import { EVIDENCE_KINDS, REVIEW_LEVELS } from '~~/shared/utils/findingReviews'
import { ASSESSMENT_METHODS } from '~~/shared/utils/manualAssessments'
import { REVIEW_COUNTS } from '~~/shared/utils/reportCounts'
import { buildChecklist, inSample, reviewQueue } from '~~/shared/utils/reviewQueue'
import GroupingPanel from './GroupingPanel.vue'
import PromptChecklist from './PromptChecklist.vue'
import ManualProblemPanel from './ManualProblemPanel.vue'
import RepairPanel from './RepairPanel.vue'
import RetestList from './RetestList.vue'
import { filterReportFindings } from '~~/shared/utils/reportPresentation'

const props = defineProps<{ results: DeepReadonly<AccessibilityCheckResults>, busy: boolean, error?: string | null, inspect?: { findingId: string } | null }>()
const emit = defineEmits<{ decision: [value: FindingGroupingDecision], review: [value: FindingReview], repair: [value: RepairRecommendation], problem: [value: ManualProblem], pending: [value: boolean] }>()
const report = computed(() => groupedReport(props.results))
const view = ref(props.results.evidence.evaluation ? 'queue' : 'findings')
const outcome = ref('')
const source = ref('')
const criterion = ref('')
const issueType = ref('')
const evidence = ref('')
const reviewStatus = ref('')
const sample = ref('')
const priority = ref('')
const method = ref('')
const selected = ref<string[]>([])
const only = ref<string | null>(null)
// Filters in the closed part still apply, so say how many are set.
const moreFilters = computed(() => [outcome, source, issueType, evidence, priority, method].filter(item => item.value).length)
const findings = computed(() => only.value ? report.value.findings.filter(item => item.id === only.value) : filterReportFindings(report.value.findings, { outcome: outcome.value, source: source.value, criterion: criterion.value, issueType: issueType.value, evidence: evidence.value, review: reviewStatus.value, sample: sample.value, priority: priority.value, method: method.value }))
const issueTypes = computed(() => [...new Set(report.value.findings.map(item => item.issueType))].sort())
const sources = computed(() => [...new Set(report.value.findings.flatMap(item => item.sources))].sort())
const criteria = computed(() => [...new Set(report.value.findings.flatMap(item => item.criteria))].sort())
const selectedFindings = computed(() => report.value.findings.filter(item => selected.value.includes(item.id)))
// A draft review belongs to the finding as shown, so filters and grouping wait until it is recorded or cancelled.
const drafts = ref<string[]>([])
const setDraft = (id: string, active: boolean) => {
  drafts.value = [...drafts.value.filter(item => item !== id), ...(active ? [id] : [])]
  emit('pending', drafts.value.length > 0)
}
onBeforeUnmount(() => {
  if (drafts.value.length) emit('pending', false)
})
const reviewDefaults = ref({ reviewer: '', environment: '' })
const queueStatus = ref<HTMLElement | null>(null)
const recordProblem = (value: ManualProblem) => {
  reviewDefaults.value = { reviewer: value.reviewer, environment: value.environment }
  emit('problem', value)
}
const recordReview = async (value: FindingReview) => {
  reviewDefaults.value = { reviewer: value.reviewer, environment: value.environment }
  emit('review', value)
  await nextTick()
  // A reviewed finding can leave the queue; keep keyboard users at the next task instead of losing their place.
  if (document.activeElement === document.body) queueStatus.value?.focus()
}
const PAGE_SIZE = 25
const visible = ref(PAGE_SIZE)
const samplePage = computed(() => report.value.pages.find(page => page.id === sample.value))
const checklist = computed(() => {
  const items = ['queue', 'findings'].includes(view.value) ? buildChecklist(findings.value, report.value.evaluationReview?.criteria, sample.value) : []
  return view.value === 'queue' ? items.filter(item => item.openSampleIds.length) : items
})
const retests = computed(() => only.value ? [] : report.value.retests.filter(item => (view.value !== 'queue' || item.open > 0) && (!sample.value || item.occurrences.some(occurrence => inSample(occurrence, sample.value))) && (!issueType.value || item.issueType === issueType.value)))
const queue = computed(() => view.value === 'queue' ? reviewQueue(findings.value, sample.value) : [])
const queueCount = computed(() => queue.value.reduce((sum, group) => sum + group.findings.length, 0))
const groups = computed(() => {
  if (view.value === 'queue') {
    return queue.value.map(group => ({ id: group.task, label: 'queue_task_' + group.task, help: 'queue_task_help_' + group.task, findings: group.findings, occurrenceIds: samplePage.value?.occurrenceIds }))
  }
  if (view.value === 'findings') {
    return EVIDENCE_KINDS.filter(kind => kind !== 'manual-prompt').map(kind => ({ id: kind, label: 'finding_evidence_' + kind, help: 'finding_evidence_help_' + kind, findings: findings.value.filter(item => item.interpretation.evidence === kind), occurrenceIds: samplePage.value?.occurrenceIds })).filter(group => group.findings.length)
  }
  const positions = new Map(findings.value.map((item, index) => [item.id, index]))
  return (view.value === 'elements' ? report.value.elements : report.value.pages).map(group => ({
    id: group.id, label: group.label, help: '', occurrenceIds: group.occurrenceIds, findings: group.findingIds.flatMap(id => positions.get(id) ?? []).sort((a, b) => a - b).map(index => findings.value[index]!),
  })).filter(group => group.findings.length)
})
const entryCount = computed(() => groups.value.reduce((sum, group) => sum + group.findings.length, 0))
const visibleGroups = computed(() => {
  let remaining = visible.value
  return groups.value.flatMap((group) => {
    const shown = group.findings.slice(0, remaining)
    remaining -= shown.length
    return shown.length ? [{ ...group, findings: shown }] : []
  })
})
const sampleOptions = computed(() => report.value.pages.map(page => ({ value: page.id, label: page.label })))
// A newly opened report may not contain the sample or priority that was selected before.
watch(() => props.results.evidence.evaluation?.id, () => {
  sample.value = priority.value = method.value = reviewStatus.value = ''
  view.value = props.results.evidence.evaluation ? 'queue' : 'findings'
})
// Opened from the working report: show exactly that finding, whatever was filtered before.
const onlyHeading = ref<HTMLElement | null>(null)
watch(() => props.inspect, async (value) => {
  if (!value || drafts.value.length || !report.value.findings.some(item => item.id === value.findingId)) return
  view.value = 'findings'
  outcome.value = source.value = criterion.value = issueType.value = evidence.value = reviewStatus.value = sample.value = priority.value = method.value = ''
  await nextTick()
  only.value = value.findingId
  await nextTick()
  onlyHeading.value?.focus()
})
watch([view, outcome, source, criterion, issueType, evidence, reviewStatus, sample, priority, method], () => {
  only.value = null
  visible.value = PAGE_SIZE
})
const choose = (id: string, checked: boolean) => {
  selected.value = checked ? [...new Set([...selected.value, id])] : selected.value.filter(item => item !== id)
}
watch(() => props.results.evidence.grouping, () => {
  only.value = null
  selected.value = []
})
</script>

<template>
  <div class="space-y-6">
    <fieldset
      :disabled="drafts.length > 0"
      class="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      <legend class="sr-only">
        {{ $t('finding_filters') }}
      </legend>
      <label class="text-sm font-medium">{{ $t('group_view') }}<select
        v-model="view"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option
        v-if="report.evaluation"
        value="queue"
      >{{ $t('queue_title') }}</option><option value="findings">{{ $t('group_by_problem') }}</option><option value="elements">{{ $t('group_by_element') }}</option><option value="pages">{{ $t('group_by_page') }}</option></select></label>
      <label
        v-if="sampleOptions.length > 1"
        class="text-sm font-medium"
      >{{ $t('queue_sample') }}<select
        v-model="sample"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('group_all') }}</option><option
        v-for="option in sampleOptions"
        :key="option.value"
        :value="option.value"
      >{{ option.label }}</option></select></label>
      <label class="text-sm font-medium">{{ $t('group_criterion') }}<select
        v-model="criterion"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('group_all') }}</option><option
        v-for="value in criteria"
        :key="value"
      >{{ value }}</option></select></label>
      <label
        v-if="report.evaluation"
        class="text-sm font-medium"
      >{{ $t('finding_review') }}<select
        v-model="reviewStatus"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('group_all') }}</option><option
        v-for="value in REVIEW_COUNTS.filter(item => item !== 'retest')"
        :key="value"
        :value="value"
      >{{ $t('count_review_' + value) }}</option></select></label>
      <details
        class="min-w-0 sm:col-span-2 lg:col-span-4"
        data-more-filters
      >
        <summary class="cursor-pointer text-sm font-medium">
          {{ $t('finding_more_filters') }}<span v-if="moreFilters"> ({{ moreFilters }})</span>
        </summary>
        <div class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label class="text-sm font-medium">{{ $t('group_outcome') }}<select
            v-model="outcome"
            class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          ><option value="">{{ $t('group_all') }}</option><option
            v-for="value in ['violation', 'incomplete', 'warning', 'notice', 'unknown']"
            :key="value"
            :value="value"
          >{{ $t('group_outcome_' + value) }}</option></select></label>
          <label class="text-sm font-medium">{{ $t('group_source') }}<select
            v-model="source"
            class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          ><option value="">{{ $t('group_all') }}</option><option
            v-for="value in sources"
            :key="value"
          >{{ value }}</option></select></label>
          <label class="text-sm font-medium">{{ $t('group_issue_type') }}<select
            v-model="issueType"
            class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          ><option value="">{{ $t('group_all') }}</option><option
            v-for="value in issueTypes"
            :key="value"
          >{{ value }}</option></select></label>
          <label class="text-sm font-medium">{{ $t('finding_evidence') }}<select
            v-model="evidence"
            class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          ><option value="">{{ $t('group_all') }}</option><option
            v-for="value in EVIDENCE_KINDS"
            :key="value"
            :value="value"
          >{{ $t('finding_evidence_' + value) }}</option></select></label>
          <template v-if="report.evaluation">
            <label class="text-sm font-medium">{{ $t('finding_priority') }}<select
              v-model="priority"
              class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
            ><option value="">{{ $t('group_all') }}</option><option
              v-for="value in [...REVIEW_LEVELS, 'none']"
              :key="value"
              :value="value"
            >{{ $t('finding_level_' + value) }}</option></select></label>
            <label class="text-sm font-medium">{{ $t('queue_method') }}<select
              v-model="method"
              class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
            ><option value="">{{ $t('group_all') }}</option><option
              v-for="value in ASSESSMENT_METHODS"
              :key="value"
              :value="value"
            >{{ $t('manual_method_' + value) }}</option></select></label>
          </template>
        </div>
      </details>
    </fieldset>
    <p
      v-if="drafts.length"
      class="text-sm text-amber-900"
    >
      {{ $t('finding_review_draft') }}
    </p>
    <div
      v-if="view === 'queue'"
      ref="queueStatus"
      tabindex="-1"
      role="status"
      class="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 text-sm"
      data-review-queue
    >
      <p class="font-semibold">
        <template v-if="retests[0]">
          {{ $t('queue_next') }}: {{ $t('retest_record') }} – {{ retests[0].title }}
        </template>
        <template v-else-if="queue[0]">
          {{ $t('queue_next') }}: {{ $t('queue_task_' + queue[0].task) }} – {{ queue[0].findings[0]!.title }}
        </template>
        <template v-else-if="checklist[0]">
          {{ $t('queue_next') }}: {{ $t('checklist_title') }} – {{ checklist[0].title }}
        </template>
        <template v-else>
          {{ $t(results.evidence.runs.length ? 'queue_empty' : 'queue_no_scans') }}
        </template>
      </p>
      <p>{{ $t('queue_open', { findings: queueCount, prompts: checklist.length }) }}</p>
      <p v-if="report.counts.criteria">
        {{ $t('queue_untested', { count: report.counts.criteria.outcomes['not-tested'], review: report.counts.criteria.outcomes['needs-review'], pairs: report.counts.criteria.pairs }) }}
      </p>
    </div>
    <p
      class="text-sm text-gray-600"
      aria-live="polite"
    >
      <template v-if="view !== 'queue'">
        {{ $t('group_showing', { shown: findings.length, total: report.findings.length }) }}.
      </template>
      {{ $t('group_exports_all') }}
    </p>
    <div
      v-if="only"
      ref="onlyHeading"
      tabindex="-1"
      class="flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 text-sm"
      data-only-finding
    >
      {{ $t('report_single_finding') }}
      <button
        type="button"
        :disabled="drafts.length > 0"
        class="rounded border border-gray-400 bg-white px-3 py-2 disabled:opacity-50"
        @click="only = null"
      >
        {{ $t('report_all_findings') }}
      </button>
    </div>
    <GroupingPanel
      :report="report"
      :selected="selectedFindings"
      :busy="busy"
      :disabled="drafts.length > 0"
      :error="error"
      @decision="emit('decision', $event)"
    />
    <RepairPanel
      v-if="report.evaluation"
      :report="report"
      :selected="selectedFindings"
      :busy="busy"
      :disabled="drafts.some(id => id !== 'repair')"
      @repair="emit('repair', $event)"
      @select="selected = $event"
      @pending="setDraft('repair', $event)"
    />
    <ManualProblemPanel
      v-if="report.evaluation"
      :key="report.evaluation.id"
      :report="report"
      :busy="busy"
      :disabled="drafts.some(id => id !== 'problem')"
      :defaults="reviewDefaults"
      @problem="recordProblem"
      @pending="setDraft('problem', $event)"
    />
    <RetestList
      v-if="report.evaluation && ['queue', 'findings'].includes(view)"
      :items="retests"
      :report="report"
      :busy="busy"
      :review-defaults="reviewDefaults"
      @review="recordReview"
      @pending="setDraft"
    />
    <div class="space-y-6">
      <section
        v-for="group in visibleGroups"
        :key="group.id"
        class="space-y-3"
      >
        <h4 class="break-words font-semibold text-gray-800">
          {{ group.help ? $t(group.label) : group.label || $t('group_unresolved_elements') }}
        </h4>
        <p
          v-if="group.help"
          class="text-sm text-gray-600"
        >
          {{ $t(group.help) }}
        </p>
        <ReportGroupedFindingCard
          v-for="finding in group.findings"
          :key="finding.id"
          :finding="finding"
          :evidence="results.evidence"
          :sample-outcomes="report.evaluationReview?.criteria"
          :selected="selected.includes(finding.id)"
          :occurrence-ids="group.occurrenceIds"
          :report="report"
          :busy="busy"
          :review-defaults="reviewDefaults"
          @select="choose"
          @review="recordReview"
          @pending="setDraft"
        />
      </section>
    </div>
    <button
      v-if="entryCount > visible"
      type="button"
      class="rounded border border-gray-400 px-3 py-2 text-sm"
      data-more-findings
      @click="visible += PAGE_SIZE"
    >
      {{ $t('group_show_more', { shown: visible, total: entryCount }) }}
    </button>
    <PromptChecklist
      :items="checklist"
      :report="report"
    >
      <template #finding="{ finding }">
        <ReportGroupedFindingCard
          :finding="finding"
          :evidence="results.evidence"
          :sample-outcomes="report.evaluationReview?.criteria"
          :selected="selected.includes(finding.id)"
          :occurrence-ids="samplePage?.occurrenceIds"
          :report="report"
          :busy="busy"
          :review-defaults="reviewDefaults"
          @select="choose"
          @review="recordReview"
          @pending="setDraft"
        />
      </template>
    </PromptChecklist>
    <p
      v-if="!findings.length"
      class="rounded bg-gray-50 p-4 text-sm"
    >
      {{ $t(report.findings.length ? 'group_no_matches' : 'group_no_findings') }}
    </p>
    <details class="rounded border border-gray-200 p-4">
      <summary class="cursor-pointer font-medium">
        {{ $t('group_scan_details') }}
      </summary>
      <p class="mt-2 text-sm">
        {{ $t('group_automated_passes') }}: {{ report.automatedChecks.passedObservations }} · {{ $t('group_inapplicable') }}: {{ report.automatedChecks.inapplicableObservations }} · {{ $t('group_identified_elements') }}: {{ report.summary.affectedElements }} · {{ $t('group_unresolved_occurrences') }}: {{ report.summary.unresolvedElementOccurrences }}
      </p>
      <p class="mt-2 text-sm text-gray-600">
        {{ $t('group_not_conformance') }}
      </p>
      <p
        v-if="report.engineLimits.problemsOnly.length"
        class="mt-2 text-sm text-gray-600"
        data-limit-problems-only
      >
        {{ $t('report_limit_problems_only', { engines: report.engineLimits.problemsOnly.join(', ') }) }}
      </p>
      <p
        v-if="report.engineLimits.unknownVersion.runs"
        class="mt-2 text-sm text-gray-600"
        data-limit-version
      >
        {{ $t('report_limit_version', { engines: report.engineLimits.unknownVersion.engines.join(', '), count: report.engineLimits.unknownVersion.runs }) }}
      </p>
      <div
        v-for="run in report.runs"
        :key="run.id"
        class="mt-3 rounded bg-gray-50 p-3 text-sm"
      >
        <p>{{ run.tool }} / {{ run.engine }} {{ run.engineVersion || '(' + $t('report_version_unknown') + ')' }} · {{ run.standard }}</p><p>{{ run.startedAt }} - {{ run.completedAt }}</p><pre class="mt-2 whitespace-pre-wrap break-all text-xs">{{ JSON.stringify(run.configuration, null, 2) }}</pre>
      </div>
    </details>
    <details
      v-if="report.decisions.length"
      class="rounded border border-gray-200 p-4"
    >
      <summary class="cursor-pointer font-medium">
        {{ $t('group_decision_history') }} ({{ report.decisions.length }})
      </summary>
      <p
        v-for="decision in report.decisions"
        :key="decision.id"
        class="mt-2 break-words text-sm"
      >
        {{ decision.reviewer }} · {{ decision.timestamp }} · {{ $t('group_action_' + decision.action) }} ({{ $t('group_occurrences') }}: {{ decision.occurrenceIds.length }}): <template v-if="decision.cause">
          {{ $t('cause_kind_' + decision.cause.kind) }}, {{ decision.cause.reference }}.
        </template> {{ decision.reason }}
      </p>
    </details>
  </div>
</template>

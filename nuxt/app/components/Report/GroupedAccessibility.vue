<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { DeepReadonly } from 'vue'
import type { AccessibilityCheckResults } from '~~/shared/types/accessibility'
import type { FindingGroupingDecision } from '~~/shared/types/scanEvidence'
import type { FindingReview } from '~~/shared/types/findingReview'
import type { ReportReview } from '~~/shared/types/report'
import { groupedReport } from '~~/app/utils/groupedReport'
import { EVIDENCE_KINDS } from '~~/shared/utils/findingReviews'
import { filterReportFindings } from '~~/shared/utils/reportPresentation'

const props = defineProps<{ results: DeepReadonly<AccessibilityCheckResults>, busy: boolean, error?: string | null }>()
const emit = defineEmits<{ decision: [value: FindingGroupingDecision], review: [value: FindingReview], pending: [value: boolean] }>()
const report = computed(() => groupedReport(props.results))
const view = ref('findings')
const outcome = ref('')
const source = ref('')
const criterion = ref('')
const issueType = ref('')
const evidence = ref('')
const reviewStatus = ref('')
const selected = ref<string[]>([])
const reviewer = ref('')
const reason = ref('')
const findings = computed(() => filterReportFindings(report.value.findings, { outcome: outcome.value, source: source.value, criterion: criterion.value, issueType: issueType.value, evidence: evidence.value, review: reviewStatus.value }))
const issueTypes = computed(() => [...new Set(report.value.findings.map(item => item.issueType))].sort())
const sources = computed(() => [...new Set(report.value.findings.flatMap(item => item.sources))].sort())
const criteria = computed(() => [...new Set(report.value.findings.flatMap(item => item.criteria))].sort())
const selectedFindings = computed(() => report.value.findings.filter(item => selected.value.includes(item.id)))
const selectedOccurrences = computed(() => selectedFindings.value.flatMap(item => item.occurrences.map(member => member.id)))
const canCombine = computed(() => selectedFindings.value.length > 1 && new Set(selectedFindings.value.map(item => item.issueType)).size === 1 && new Set(selectedFindings.value.map(item => item.outcome)).size === 1)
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
const recordReview = (value: FindingReview) => {
  reviewDefaults.value = { reviewer: value.reviewer, environment: value.environment }
  emit('review', value)
}
const ready = computed(() => reviewer.value.trim() && reason.value.trim() && !props.busy)
const pending = computed(() => report.value.reviews.filter(item => !item.resolved))
const REVIEW_FILTERS = ['confirmed', 'unresolved', 'rejected', 'mixed', 'awaiting', 'outdated'] as const
const PAGE_SIZE = 25
const visible = ref(PAGE_SIZE)
const visibleReviews = ref(PAGE_SIZE)
const groups = computed(() => {
  if (view.value === 'findings') {
    return EVIDENCE_KINDS.map(kind => ({ id: kind, label: 'finding_evidence_' + kind, help: 'finding_evidence_help_' + kind, findings: findings.value.filter(item => item.interpretation.evidence === kind), occurrenceIds: undefined })).filter(group => group.findings.length)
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
watch([view, outcome, source, criterion, issueType, evidence, reviewStatus], () => {
  visible.value = PAGE_SIZE
})
const choose = (id: string, checked: boolean) => {
  selected.value = checked ? [...new Set([...selected.value, id])] : selected.value.filter(item => item !== id)
}
const submit = (action: FindingGroupingDecision['action'], ids = selectedOccurrences.value) => {
  if (!ready.value || !ids.length) return
  emit('decision', { id: globalThis.crypto?.randomUUID?.() ?? 'review-' + Date.now() + '-' + Math.random().toString(36).slice(2), action, occurrenceIds: [...new Set(ids)], reviewer: reviewer.value.trim(), reason: reason.value.trim(), timestamp: new Date().toISOString() })
}
const review = (item: ReportReview, action: FindingGroupingDecision['action']) => submit(action, item.occurrenceIds)
watch(() => props.results.evidence.grouping, () => {
  selected.value = []
  reason.value = ''
})
</script>

<template>
  <div class="space-y-6">
    <section
      class="grid gap-4 md:grid-cols-2"
      data-interpretation-summary
    >
      <div class="rounded-lg border border-gray-200 p-4">
        <h4 class="font-semibold">
          {{ $t('finding_summary_tools') }}
        </h4>
        <p class="mt-1 text-sm text-gray-600">
          {{ $t('finding_summary_tools_help') }}
        </p>
        <dl class="mt-3 space-y-1 text-sm">
          <div
            v-for="[label, count] in [...EVIDENCE_KINDS.map(kind => ['finding_evidence_' + kind, report.interpretation.evidence[kind]] as const), ['group_automated_passes', report.automatedChecks.passedObservations] as const, ['group_inapplicable', report.automatedChecks.inapplicableObservations] as const]"
            :key="label"
            class="flex justify-between gap-3"
          >
            <dt>{{ $t(label) }}</dt><dd class="font-semibold">
              {{ count }}
            </dd>
          </div>
        </dl>
      </div>
      <div
        v-if="report.evaluation"
        class="rounded-lg border border-indigo-200 p-4"
      >
        <h4 class="font-semibold">
          {{ $t('finding_summary_reviews') }}
        </h4>
        <p class="mt-1 text-sm text-gray-600">
          {{ $t('finding_summary_reviews_help') }}
        </p>
        <dl class="mt-3 space-y-1 text-sm">
          <div
            v-for="status in REVIEW_FILTERS"
            :key="status"
            class="flex justify-between gap-3"
          >
            <dt>{{ $t('finding_status_' + status) }}</dt><dd class="font-semibold">
              {{ status === 'outdated' ? report.interpretation.outdated : report.interpretation.reviews[status] }}
            </dd>
          </div>
        </dl>
      </div>
    </section>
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
      ><option value="findings">{{ $t('group_by_problem') }}</option><option value="elements">{{ $t('group_by_element') }}</option><option value="pages">{{ $t('group_by_page') }}</option></select></label>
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
      <label class="text-sm font-medium">{{ $t('group_criterion') }}<select
        v-model="criterion"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('group_all') }}</option><option
        v-for="value in criteria"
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
      <label
        v-if="report.evaluation"
        class="text-sm font-medium"
      >{{ $t('finding_review') }}<select
        v-model="reviewStatus"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
      ><option value="">{{ $t('group_all') }}</option><option
        v-for="value in REVIEW_FILTERS"
        :key="value"
        :value="value"
      >{{ $t('finding_status_' + value) }}</option></select></label>
    </fieldset>
    <p
      v-if="drafts.length"
      class="text-sm text-amber-900"
    >
      {{ $t('finding_review_draft') }}
    </p>
    <p
      class="text-sm text-gray-600"
      aria-live="polite"
    >
      {{ $t('group_showing', { shown: findings.length, total: report.findings.length }) }}. {{ $t('group_exports_all') }}
    </p>
    <details
      v-if="report.findings.length"
      class="rounded-lg border border-gray-200 bg-slate-50 p-4"
      :open="selected.length > 0 || undefined"
    >
      <summary class="cursor-pointer font-semibold">
        {{ $t('group_review_grouping') }} ({{ pending.length }})
      </summary>
      <p class="mt-3 text-sm text-gray-700">
        {{ $t('group_review_help') }}
      </p>
      <fieldset
        :disabled="busy || drafts.length > 0"
        class="mt-3 min-w-0 space-y-3 [overflow-wrap:anywhere]"
      >
        <label class="block text-sm font-medium">{{ $t('group_reviewer') }}<input
          v-model="reviewer"
          type="text"
          class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          maxlength="200"
        ></label>
        <label class="block text-sm font-medium">{{ $t('group_reason') }}<textarea
          v-model="reason"
          class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          rows="2"
          maxlength="2000"
        /></label>
        <p class="text-sm">
          {{ $t('group_selected', { count: selected.length }) }}
        </p>
        <div class="flex flex-wrap gap-3">
          <button
            type="button"
            :disabled="!ready || !canCombine"
            class="rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50"
            @click="submit('combine')"
          >
            {{ $t('group_combine_selected') }}
          </button>
          <button
            type="button"
            :disabled="!ready || !selectedOccurrences.length"
            class="rounded border border-gray-400 px-3 py-2 text-sm disabled:opacity-50"
            @click="submit('separate')"
          >
            {{ $t('group_separate_selected') }}
          </button>
        </div>
        <p class="text-xs text-gray-600">
          {{ $t('group_combine_help') }}
        </p>
        <div
          v-for="item in pending.slice(0, visibleReviews)"
          :key="item.id"
          class="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm"
        >
          <p class="font-medium">
            {{ $t('group_review_' + item.reason.replaceAll('-', '_')) }}
          </p>
          <p
            v-for="observation in item.observations"
            :key="observation.id"
          >
            {{ observation.source }} · {{ observation.ruleId }} · {{ $t('group_outcome_' + observation.outcome) }}<code class="ml-2 break-all">{{ observation.selector }}</code>
          </p>
          <div class="flex flex-wrap gap-3">
            <button
              v-if="item.canCombine"
              type="button"
              :disabled="!ready"
              class="rounded border border-gray-400 bg-white px-3 py-2 disabled:opacity-50"
              @click="review(item, 'combine')"
            >
              {{ $t('group_confirm_same_problem') }}
            </button>
            <button
              type="button"
              :disabled="!ready || !item.occurrenceIds.length"
              class="rounded border border-gray-400 bg-white px-3 py-2 disabled:opacity-50"
              @click="review(item, 'separate')"
            >
              {{ $t('group_keep_separate') }}
            </button>
          </div>
        </div>
        <button
          v-if="pending.length > visibleReviews"
          type="button"
          class="rounded border border-gray-400 px-3 py-2 text-sm"
          data-more-reviews
          @click="visibleReviews += PAGE_SIZE"
        >
          {{ $t('group_show_more', { shown: visibleReviews, total: pending.length }) }}
        </button>
      </fieldset>
      <p
        v-if="error"
        role="alert"
        class="mt-3 text-sm text-red-800"
      >
        {{ error }}
      </p>
      <p
        v-if="busy"
        role="status"
        class="mt-3 text-sm"
      >
        {{ $t('group_updating') }}
      </p>
    </details>
    <div class="space-y-6">
      <section
        v-for="group in visibleGroups"
        :key="group.id"
        class="space-y-3"
      >
        <h4 class="break-words font-semibold text-gray-800">
          {{ view === 'findings' ? $t(group.label) : group.label || $t('group_unresolved_elements') }}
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
        {{ $t('group_automated_passes') }}: {{ report.automatedChecks.passedObservations }} · {{ $t('group_inapplicable') }}: {{ report.automatedChecks.inapplicableObservations }}
      </p>
      <p class="mt-2 text-sm text-gray-600">
        {{ $t('group_not_conformance') }}
      </p>
      <div
        v-for="run in report.runs"
        :key="run.id"
        class="mt-3 rounded bg-gray-50 p-3 text-sm"
      >
        <p>{{ run.tool }} / {{ run.engine }} {{ run.engineVersion || '' }} · {{ run.standard }}</p><p>{{ run.startedAt }} - {{ run.completedAt }}</p><pre class="mt-2 whitespace-pre-wrap break-all text-xs">{{ JSON.stringify(run.configuration, null, 2) }}</pre>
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
        {{ decision.reviewer }} · {{ decision.timestamp }} · {{ $t('group_action_' + decision.action) }}: {{ decision.reason }}
      </p>
    </details>
  </div>
</template>

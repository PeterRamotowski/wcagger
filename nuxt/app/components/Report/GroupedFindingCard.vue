<script setup lang="ts">
import { computed, toRaw } from 'vue'
import type { DeepReadonly } from 'vue'
import type { CriterionReportRow } from '~~/shared/types/evaluationReport'
import type { FindingReview } from '~~/shared/types/findingReview'
import type { GroupedReport, ReportFinding, ReportOccurrence } from '~~/shared/types/report'
import type { ScanEvidence } from '~~/shared/types/scanEvidence'
import LazyDetails from '~~/app/components/LazyDetails.vue'
import FindingReviewForm from './FindingReviewForm.vue'
import { safeReportLink } from '~~/shared/utils/reportPresentation'
import { localDate } from '~~/app/utils/localDate'

const props = defineProps<{ finding: ReportFinding, evidence: DeepReadonly<ScanEvidence>, selected: boolean, occurrenceIds?: string[], sampleOutcomes?: CriterionReportRow[], report?: GroupedReport, busy?: boolean, reviewDefaults?: { reviewer: string, environment: string } }>()
const emit = defineEmits<{ select: [id: string, checked: boolean], review: [value: FindingReview], pending: [id: string, value: boolean] }>()
const reviews = computed(() => (props.report?.findingReviews ?? []).filter(review => props.finding.interpretation.reviewIds.includes(review.id)).reverse())
const sampleNames = (ids: string[]) => [...new Set(ids)].map(id => props.report?.evaluation?.samples.find(sample => sample.id === id)?.name || props.report?.evaluation?.samples.find(sample => sample.id === id)?.url || id).join(', ')
const repairs = computed(() => (props.report?.repairs ?? []).filter(item => item.findingIds.includes(props.finding.id)))
const occurrences = computed(() => props.finding.occurrences.filter(item => !props.occurrenceIds || props.occurrenceIds.includes(item.id)))
const sources = computed(() => [...new Set(occurrences.value.flatMap(item => item.observations.map(observation => observation.source)))])
const engines = computed(() => new Set(occurrences.value.flatMap(item => item.observations.map(observation => observation.engine)).filter(engine => engine !== 'unknown')).size)
const sampleCount = computed(() => new Set(occurrences.value.map(item => item.sampleId)).size)
const manualOutcomes = (occurrence: ReportOccurrence) => (props.sampleOutcomes ?? []).filter(item => occurrence.observations.some(observation => observation.criteria.includes(item.id))).flatMap((item) => {
  const sample = item.samples.find(sample => sample.sampleId === occurrence.sampleId && sample.stateId === occurrence.stateId)
  return sample ? [{ criterionId: item.id, ...sample }] : []
})
const original = (id: string) => JSON.stringify(toRaw(props.evidence).observations.find(item => item.id === id)?.evidence, null, 2)
</script>

<template>
  <article
    :data-finding-id="finding.id"
    class="rounded-lg border p-4"
    :class="finding.outcome === 'violation' ? 'border-red-200 bg-red-50/40' : 'border-slate-200 bg-slate-50/40'"
  >
    <div class="flex items-start gap-3">
      <label class="mt-1 flex shrink-0 items-center">
        <input
          type="checkbox"
          :checked="selected"
          class="h-4 w-4 rounded border-gray-400"
          @change="emit('select', finding.id, ($event.target as HTMLInputElement).checked)"
        >
        <span class="sr-only">{{ $t('group_select_finding') }}: {{ finding.title }}</span>
      </label>
      <div class="min-w-0 flex-1">
        <div class="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span class="rounded bg-white px-2 py-1 font-semibold ring-1 ring-gray-300">{{ $t('finding_tool_result') }}: {{ $t('group_outcome_' + finding.outcome) }}</span>
          <span
            v-for="source in sources"
            :key="source"
            class="rounded bg-blue-100 px-2 py-1 text-blue-900"
          >{{ source }}</span>
          <span class="break-all text-gray-600">{{ finding.issueType }}</span>
        </div>
        <h4 class="font-semibold text-gray-900 break-words">
          {{ finding.title }}
        </h4>
        <p class="mt-1 break-all text-xs text-gray-600">
          {{ $t('wf_finding_reference') }}: {{ finding.id }}
        </p>
        <p class="mt-2 text-sm text-gray-700">
          {{ $t('group_occurrences') }}: {{ occurrences.length }} · {{ $t('group_sampled_pages') }}: {{ sampleCount }} · {{ $t('group_known_engines') }}: {{ engines }}
        </p>
        <p
          v-if="finding.impacts.length"
          class="mt-1 text-sm text-gray-600"
        >
          {{ $t('finding_engine_impact') }}: {{ finding.impacts.join(', ') }}
        </p>
        <p
          v-if="finding.criteria.length"
          class="mt-1 text-sm text-gray-600"
        >
          WCAG: {{ finding.criteria.join(', ') }}
        </p>
        <p
          v-if="finding.combined"
          class="mt-1 text-sm text-gray-600"
          data-finding-cause
        >
          {{ $t('cause_title') }}: <template v-if="finding.combined.cause">
            {{ $t('cause_kind_' + finding.combined.cause.kind) }}, {{ finding.combined.cause.reference }}.
          </template> {{ finding.combined.reason }} ({{ finding.combined.reviewer }})
        </p>
        <p
          v-if="repairs.length"
          class="mt-1 text-sm text-gray-600"
        >
          {{ $t('repair_title') }}: {{ repairs.map(item => item.title).join('; ') }}
        </p>
        <template v-if="report?.evaluation">
          <p
            class="mt-3 text-sm font-semibold"
            data-finding-status
          >
            {{ $t('finding_review') }}: {{ $t('finding_status_' + finding.interpretation.status) }}
            <span
              v-if="finding.interpretation.status === 'mixed'"
              class="font-normal"
            >({{ (['confirmed', 'unresolved', 'fixed', 'rejected', 'awaiting'] as const).filter(status => finding.interpretation.occurrences[status]).map(status => $t('finding_status_' + status) + ': ' + finding.interpretation.occurrences[status]).join(' · ') }})</span>
          </p>
          <p
            v-if="finding.interpretation.priorities.length"
            class="mt-1 text-sm"
          >
            {{ $t('finding_priority') }}: {{ finding.interpretation.priorities.map(level => $t('finding_level_' + level)).join(', ') }}
          </p>
          <p
            v-if="finding.interpretation.outdated"
            class="mt-1 text-sm text-amber-900"
            data-finding-outdated
          >
            {{ $t('finding_review_outdated_help', { count: finding.interpretation.outdated }) }}
          </p>
          <LazyDetails
            v-if="reviews.length"
            class="mt-2"
          >
            <template #summary>
              <span class="text-sm font-medium text-blue-800">{{ $t('finding_review_history') }} ({{ reviews.length }})</span>
            </template>
            <section
              v-for="review in reviews"
              :key="review.id"
              class="mt-2 space-y-1 rounded border border-gray-200 bg-white p-3 text-sm [overflow-wrap:anywhere]"
              :data-finding-review-id="review.id"
            >
              <p class="font-semibold">
                {{ $t('finding_status_' + review.status) }}
              </p>
              <p
                v-if="review.staleSampleIds.length"
                class="text-amber-900"
              >
                {{ $t('finding_review_outdated') }}: {{ sampleNames(review.staleSampleIds) }}
              </p>
              <p>{{ review.reviewer }} · {{ localDate(review.reviewedAt, $i18n?.locale) }}</p>
              <p class="whitespace-pre-wrap">
                {{ review.rationale }}
              </p>
              <p
                v-if="review.impact"
                class="whitespace-pre-wrap"
              >
                {{ $t('finding_impact') }}: {{ review.impact }}
              </p>
              <p>{{ $t('finding_review_samples') }}: {{ sampleNames(review.occurrences.map(item => item.sampleId)) }} ({{ $t('group_occurrences') }}: {{ review.occurrences.length }})</p>
              <p>{{ $t('manual_methods') }}: {{ review.methods.map(method => $t('manual_method_' + method)).join(', ') || '—' }}</p>
              <p
                v-if="review.browserOnly"
                class="text-amber-900"
              >
                {{ $t('finding_browser_only') }}
              </p>
              <p>{{ $t('manual_environment') }}: {{ review.environment || '—' }}</p>
              <p v-if="review.priority">
                {{ $t('finding_priority') }}: {{ $t('finding_level_' + review.priority) }}
              </p>
              <p v-if="review.confidence">
                {{ $t('finding_confidence') }}: {{ $t('finding_level_' + review.confidence) }}
              </p>
            </section>
          </LazyDetails>
          <LazyDetails
            class="mt-2"
            data-review-finding
          >
            <template #summary>
              <span class="text-sm font-medium text-blue-800">{{ $t('finding_review_add') }}</span>
            </template>
            <FindingReviewForm
              :finding="finding"
              :report="report"
              :busy="!!busy"
              :defaults="reviewDefaults ?? { reviewer: '', environment: '' }"
              @review="emit('review', $event)"
              @pending="emit('pending', finding.id, $event)"
            />
          </LazyDetails>
        </template>
        <LazyDetails class="mt-3">
          <template #summary>
            <span class="font-medium text-blue-800">{{ $t('group_inspect_occurrences') }}</span>
          </template>

          <div class="mt-3 space-y-4">
            <section
              v-for="occurrence in occurrences"
              :key="occurrence.id"
              class="rounded border border-gray-200 bg-white p-3"
            >
              <p
                v-if="occurrence.sampleName"
                class="mb-1 text-sm font-semibold"
              >
                {{ occurrence.sampleName }}
              </p>
              <p class="break-all text-sm">
                <a
                  v-if="safeReportLink(occurrence.url)"
                  :href="safeReportLink(occurrence.url)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-blue-800 underline"
                >{{ occurrence.url }}</a><span v-else>{{ occurrence.url }}</span>
              </p>
              <p class="mt-1 text-sm text-gray-700">
                {{ $t('group_state') }}: {{ occurrence.state }}
              </p>
              <p
                v-for="measure in [...new Set(occurrence.observations.flatMap(item => item.contrast?.foreground ? [item.contrast.ratio + ':1 / ' + item.contrast.required + ':1 (' + item.contrast.foreground + ', ' + item.contrast.background + ')'] : []))]"
                :key="measure"
                class="mt-1 text-sm"
              >
                {{ $t('group_contrast') }}: {{ measure }}
              </p>
              <p
                v-for="rule in occurrence.equivalences"
                :key="rule"
                class="mt-1 text-sm"
              >
                {{ $t('equivalence_title') }}: {{ $t('equivalence_' + rule) }}
              </p>
              <p
                v-if="report?.evaluation"
                class="mt-1 text-sm"
              >
                {{ $t('finding_review') }}: {{ $t('finding_status_' + (occurrence.reviewOutdated ? 'outdated' : occurrence.reviewStatus)) }}
              </p>
              <p
                v-for="assessment in manualOutcomes(occurrence)"
                :key="assessment.criterionId"
                class="mt-2 text-sm"
                data-occurrence-manual-outcome
              >
                WCAG {{ assessment.criterionId }} · {{ $t('wf_current_outcome') }}: {{ $t('manual_outcome_' + assessment.outcome) }}<span v-if="assessment.conflict"> · {{ $t(assessment.reconciled ? 'wf_conflict_explained' : 'wf_conflict_open') }}</span>
              </p>
              <pre
                v-if="occurrence.selector"
                class="mt-2 whitespace-pre-wrap break-all rounded bg-gray-100 p-2 text-xs"
              >{{ occurrence.selector }}</pre>
              <p
                v-else
                class="mt-2 text-sm text-gray-600"
              >
                {{ $t('group_no_locator') }}
              </p>
              <LazyDetails
                v-for="observation in occurrence.observations"
                :key="observation.id"
                class="mt-3 border-t border-gray-200 pt-2"
              >
                <template #summary>
                  <span class="text-sm font-medium [overflow-wrap:anywhere]">{{ observation.source }} · {{ observation.ruleId }} · {{ $t('group_outcome_' + observation.outcome) }}</span>
                </template>

                <div class="mt-2 space-y-2 text-sm">
                  <p>{{ observation.title }}</p>
                  <p v-if="observation.description">
                    {{ observation.description }}
                  </p>
                  <p>{{ $t('scan_date') }}: {{ observation.completedAt }}</p>
                  <pre
                    v-if="observation.selector"
                    class="whitespace-pre-wrap break-all rounded bg-gray-100 p-2 text-xs"
                  >{{ observation.selector }}</pre>
                  <pre
                    v-if="observation.html"
                    class="whitespace-pre-wrap break-all rounded bg-gray-100 p-2 text-xs"
                  >{{ observation.html }}</pre>
                  <a
                    v-if="safeReportLink(observation.helpUrl)"
                    :href="safeReportLink(observation.helpUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-blue-800 underline"
                  >{{ $t('help') }}</a>
                  <LazyDetails>
                    <template #summary>
                      <span>{{ $t('group_original_evidence') }}</span>
                    </template>
                    <pre class="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-100 p-2 text-xs">{{ original(observation.id) }}</pre>
                  </LazyDetails>
                </div>
              </LazyDetails>
            </section>
          </div>
        </LazyDetails>
      </div>
    </div>
  </article>
</template>

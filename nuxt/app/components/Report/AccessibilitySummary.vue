<script setup lang="ts">
import { computed } from 'vue'
import type { DeepReadonly } from 'vue'
import type { AccessibilityCheckResults } from '~~/shared/types/accessibility'
import type { CountRow } from '~~/shared/types/reportCounts'
import { groupedReport } from '~~/app/utils/groupedReport'
import { AUTOMATED_STATES, REVIEW_COUNTS } from '~~/shared/utils/reportCounts'
import { EVIDENCE_KINDS } from '~~/shared/utils/findingReviews'
import { ASSESSMENT_OUTCOMES } from '~~/shared/utils/manualAssessments'
import LazyDetails from '~~/app/components/LazyDetails.vue'

const props = defineProps<{ results: DeepReadonly<AccessibilityCheckResults> }>()
const report = computed(() => props.results.evidence.grouping ? groupedReport(props.results) : undefined)
const COLUMNS = ['findings', 'occurrences', 'issueTypes', 'samples'] as const
const tables = computed(() => {
  if (!report.value) return []
  const { evidence, reviews } = report.value.counts
  return [
    ...(report.value.evaluation ? [{ id: 'reviews', rows: REVIEW_COUNTS.map((key): [string, CountRow] => ['count_review_' + key, reviews[key]]) }] : []),
    { id: 'tools', rows: EVIDENCE_KINDS.map((key): [string, CountRow] => ['finding_evidence_' + key, evidence[key]]) },
  ]
})
const cards = computed(() => [['violations_found', props.results.summary.totalViolations], ['warnings', props.results.summary.totalWarnings], ['passed_tests', props.results.summary.totalPassed]] as const)
</script>

<template>
  <div
    v-if="report"
    class="mb-8 space-y-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:p-6"
    data-report-counts
  >
    <h3 class="text-lg font-semibold">
      {{ $t('count_title') }}
    </h3>
    <div
      v-for="table in tables"
      :key="table.id"
      :data-count-table="table.id"
    >
      <h4
        :id="'count-' + table.id"
        class="text-sm font-semibold"
      >
        {{ $t('finding_summary_' + table.id) }}
      </h4>
      <p class="mb-2 text-sm text-gray-600">
        {{ $t('count_help_' + table.id) }}
      </p>
      <table
        role="table"
        class="block w-full text-left text-sm sm:table"
        :aria-labelledby="'count-' + table.id"
      >
        <thead
          role="rowgroup"
          class="max-sm:sr-only"
        >
          <tr
            role="row"
            class="border-b border-gray-300"
          >
            <th
              scope="col"
              role="columnheader"
              class="py-2 pr-3"
            >
              {{ $t('count_result') }}
            </th>
            <th
              v-for="column in COLUMNS"
              :key="column"
              scope="col"
              role="columnheader"
              class="py-2 pl-3 text-right"
            >
              {{ $t('count_' + column) }}
            </th>
          </tr>
        </thead>
        <tbody
          role="rowgroup"
          class="block sm:table-row-group"
        >
          <tr
            v-for="[label, row] in table.rows"
            :key="label"
            role="row"
            class="block border-b border-gray-100 py-2 sm:table-row"
            :data-count-row="label"
          >
            <th
              scope="row"
              role="rowheader"
              class="block font-medium sm:table-cell sm:py-2 sm:pr-3"
            >
              {{ $t(label) }}
            </th>
            <td
              v-for="column in COLUMNS"
              :key="column"
              role="cell"
              :data-label="$t('count_' + column)"
              class="flex justify-between tabular-nums before:content-[attr(data-label)] sm:table-cell sm:py-2 sm:pl-3 sm:text-right sm:before:content-none"
            >
              {{ row[column] }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p
      v-if="report.evaluation"
      class="text-sm"
      data-count-manual-problems
    >
      {{ $t('count_manual_problems', { confirmed: report.counts.manualProblems.confirmed.problems, unresolved: report.counts.manualProblems.unresolved.problems, fixed: report.counts.manualProblems.fixed.problems }) }}
    </p>
    <section
      v-if="report.counts.criteria"
      data-count-criteria
    >
      <h4 class="text-sm font-semibold">
        {{ $t('count_criteria_title') }}
      </h4>
      <p class="text-sm text-gray-600">
        {{ $t('count_criteria_help', { criteria: report.counts.criteria.criteria, samples: report.counts.criteria.samples, pairs: report.counts.criteria.pairs }) }}
      </p>
      <div class="mt-3 grid gap-6 text-sm md:grid-cols-2">
        <div>
          <h5 class="font-semibold">
            {{ $t('count_criteria_assessed') }}
          </h5>
          <dl class="mt-2 space-y-1">
            <div
              v-for="outcome in ASSESSMENT_OUTCOMES"
              :key="outcome"
              class="flex justify-between gap-3"
            >
              <dt>{{ $t('count_outcome_' + outcome) }}</dt><dd class="tabular-nums">
                {{ report.counts.criteria.outcomes[outcome] }}
              </dd>
            </div>
          </dl>
        </div>
        <div>
          <h5 class="font-semibold">
            {{ $t('count_criteria_automated') }}
          </h5>
          <dl class="mt-2 space-y-1">
            <div
              v-for="state in AUTOMATED_STATES"
              :key="state"
              class="flex justify-between gap-3"
            >
              <dt>{{ $t('automated_state_' + state) }}</dt><dd class="tabular-nums">
                {{ report.counts.criteria.automated[state] }}
              </dd>
            </div>
          </dl>
          <p class="mt-2 text-gray-600">
            {{ $t('automated_state_help') }}
          </p>
        </div>
      </div>
    </section>
    <LazyDetails class="text-sm">
      <template #summary>
        <span class="font-medium text-blue-800">{{ $t('count_definitions') }}</span>
      </template>
      <dl class="mt-3 space-y-2">
        <div
          v-for="key in ['observations', ...COLUMNS]"
          :key="key"
        >
          <dt class="font-semibold">
            {{ $t('count_' + key) }}
          </dt><dd>{{ $t('count_definition_' + key) }}</dd>
        </div>
      </dl>
      <p class="mt-3">
        {{ $t('count_observation_split', report.counts.observations) }}
      </p>
    </LazyDetails>
    <p class="text-sm text-gray-600">
      {{ $t('group_not_conformance') }}
    </p>
  </div>
  <div
    v-else
    class="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4"
  >
    <div
      v-for="[label, count] in cards"
      :key="label"
      class="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
    >
      <p class="text-2xl font-bold text-gray-900">
        {{ count }}
      </p><p class="mt-1 text-sm text-gray-600">
        {{ $t(label) }}
      </p>
    </div>
  </div>
</template>

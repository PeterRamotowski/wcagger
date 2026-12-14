<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FindingGroupingDecision, GroupingCauseKind } from '~~/shared/types/scanEvidence'
import type { GroupedReport, GroupingCandidate, ReportFinding } from '~~/shared/types/report'
import { GROUPING_CAUSES } from '~~/shared/utils/scanValidation'
import { newRecordId } from '~~/shared/utils/evaluation'
import LazyDetails from '~~/app/components/LazyDetails.vue'

const props = defineProps<{ report: GroupedReport, selected: ReportFinding[], busy: boolean, disabled: boolean, error?: string | null }>()
const emit = defineEmits<{ decision: [value: FindingGroupingDecision] }>()
const PAGE_SIZE = 25
const visible = ref(PAGE_SIZE)
const reviewer = ref('')
const reason = ref('')
const causeKind = ref<GroupingCauseKind | ''>('')
const causeReference = ref('')
const byOccurrence = computed(() => new Map(props.report.findings.flatMap(finding => finding.occurrences.map(item => [item.id, { finding, item }] as const))))
const occurrences = computed(() => props.selected.flatMap(finding => finding.occurrences))
const unique = (values: string[]) => [...new Set(values)]
const sampleCount = computed(() => unique(occurrences.value.map(item => item.sampleId)).length)
const colours = computed(() => unique(occurrences.value.flatMap(item => item.observations.flatMap(observation => observation.contrast?.foreground ?? []))))
const canCombine = computed(() => props.selected.length > 1 && unique(props.selected.map(item => item.issueType)).length === 1 && unique(props.selected.map(item => item.outcome)).length === 1)
const ready = computed(() => reviewer.value.trim() && reason.value.trim() && !props.busy)
const hasCause = computed(() => causeKind.value && causeReference.value.trim())
const submit = (action: FindingGroupingDecision['action'], ids: string[]) => {
  if (!ready.value || !ids.length || (action === 'combine' && !hasCause.value)) return
  emit('decision', {
    id: newRecordId(), action, occurrenceIds: unique(ids), reviewer: reviewer.value.trim(), reason: reason.value.trim(), timestamp: new Date().toISOString(),
    ...(action === 'combine' && { cause: { kind: causeKind.value as GroupingCauseKind, reference: causeReference.value.trim() } }),
  })
}
// Leaves earlier combinations intact when a suggestion to extend them is declined.
const separable = (item: GroupingCandidate) => item.occurrenceIds.filter(id => byOccurrence.value.get(id)!.finding.occurrences.length === 1)
watch(() => props.report.decisions, () => {
  reason.value = ''
  causeKind.value = ''
  causeReference.value = ''
})
</script>

<template>
  <details
    v-if="report.findings.length"
    class="rounded-lg border border-gray-200 bg-slate-50 p-4"
    :open="selected.length > 0 || undefined"
    data-grouping-panel
  >
    <summary class="cursor-pointer font-semibold">
      {{ $t('group_review_grouping') }} ({{ report.candidates.length }})
    </summary>
    <p class="mt-3 text-sm text-gray-700">
      {{ $t('group_review_help') }}
    </p>
    <fieldset
      :disabled="busy || disabled"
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
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block text-sm font-medium">{{ $t('cause_kind') }}<select
          v-model="causeKind"
          class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          data-cause-kind
        ><option value="">{{ $t('cause_none') }}</option><option
          v-for="kind in GROUPING_CAUSES"
          :key="kind"
          :value="kind"
        >{{ $t('cause_kind_' + kind) }}</option></select></label>
        <label class="block text-sm font-medium">{{ $t('cause_reference') }}<input
          v-model="causeReference"
          type="text"
          class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
          maxlength="500"
          data-cause-reference
        ></label>
      </div>
      <p class="text-sm text-gray-600">
        {{ $t('cause_help') }}
      </p>
      <p class="text-sm">
        {{ $t('group_selected', { count: selected.length }) }}<template v-if="selected.length">
          · {{ $t('group_occurrences') }}: {{ occurrences.length }} · {{ $t('group_sampled_pages') }}: {{ sampleCount }}
        </template>
      </p>
      <p
        v-if="colours.length > 1"
        class="rounded border border-amber-300 bg-amber-50 p-3 text-sm"
        data-different-colours
      >
        {{ $t('group_different_colours') }}: {{ colours.join(', ') }}
      </p>
      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          :disabled="!ready || !hasCause || !canCombine"
          class="rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50"
          @click="submit('combine', occurrences.map(item => item.id))"
        >
          {{ $t('group_combine_selected') }}
        </button>
        <button
          type="button"
          :disabled="!ready || !occurrences.length"
          class="rounded border border-gray-400 px-3 py-2 text-sm disabled:opacity-50"
          @click="submit('separate', occurrences.map(item => item.id))"
        >
          {{ $t('group_separate_selected') }}
        </button>
      </div>
      <p class="text-sm text-gray-600">
        {{ $t('group_combine_help') }}
      </p>
      <section
        v-for="item in report.candidates.slice(0, visible)"
        :key="item.id"
        class="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm"
        data-grouping-candidate
      >
        <h5 class="font-semibold">
          {{ $t('group_review_' + item.reason.replaceAll('-', '_')) }}
        </h5>
        <p>{{ item.title }} · {{ item.issueType }} · {{ $t('group_outcome_' + item.outcome) }}</p>
        <p v-if="item.shared">
          {{ $t(item.reason === 'same-text-colour' ? 'group_shared_colour' : 'group_shared_selector') }}: <code class="break-all">{{ item.shared }}</code>
        </p>
        <p>{{ $t('group_findings') }}: {{ item.findingIds.length }} · {{ $t('group_occurrences') }}: {{ item.occurrenceIds.length }} · {{ $t('group_sampled_pages') }}: {{ item.sampleIds.length }}</p>
        <LazyDetails>
          <template #summary>
            <span class="font-medium text-blue-800">{{ $t('group_inspect_occurrences') }}</span>
          </template>
          <ul class="mt-2 space-y-2">
            <li
              v-for="id in item.occurrenceIds.slice(0, 100)"
              :key="id"
              class="rounded border border-gray-200 bg-white p-2"
            >
              <p>{{ byOccurrence.get(id)!.item.sampleName || byOccurrence.get(id)!.item.url }} · {{ byOccurrence.get(id)!.item.state }}</p>
              <p
                v-for="observation in byOccurrence.get(id)!.item.observations"
                :key="observation.id"
              >
                {{ observation.source }} · {{ observation.ruleId }} · {{ $t('group_outcome_' + observation.outcome) }}<template v-if="observation.contrast">
                  · {{ observation.contrast.ratio }}:1 / {{ observation.contrast.required }}:1
                </template> <code class="break-all">{{ observation.selector }}</code>
              </p>
            </li>
          </ul>
          <p
            v-if="item.occurrenceIds.length > 100"
            class="mt-2"
          >
            {{ $t('group_more_places', { count: item.occurrenceIds.length - 100 }) }}
          </p>
        </LazyDetails>
        <div class="flex flex-wrap gap-3">
          <button
            v-if="item.canCombine"
            type="button"
            :disabled="!ready || !hasCause"
            class="rounded border border-gray-400 bg-white px-3 py-2 disabled:opacity-50"
            @click="submit('combine', item.occurrenceIds)"
          >
            {{ $t('group_confirm_same_problem') }}
          </button>
          <button
            v-if="separable(item).length"
            type="button"
            :disabled="!ready"
            class="rounded border border-gray-400 bg-white px-3 py-2 disabled:opacity-50"
            @click="submit('separate', separable(item))"
          >
            {{ $t('group_keep_separate') }}
          </button>
        </div>
      </section>
      <button
        v-if="report.candidates.length > visible"
        type="button"
        class="rounded border border-gray-400 px-3 py-2 text-sm"
        data-more-reviews
        @click="visible += PAGE_SIZE"
      >
        {{ $t('group_show_more', { shown: visible, total: report.candidates.length }) }}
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
</template>

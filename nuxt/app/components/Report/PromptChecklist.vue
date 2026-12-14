<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ChecklistItem } from '~~/shared/types/reportCounts'
import type { GroupedReport, ReportFinding } from '~~/shared/types/report'
import LazyDetails from '~~/app/components/LazyDetails.vue'

const props = defineProps<{ items: ChecklistItem[], report: GroupedReport }>()
defineSlots<{ finding: (props: { finding: ReportFinding }) => unknown }>()
const PAGE_SIZE = 25
const visible = ref(PAGE_SIZE)
const shown = ref<Record<string, number>>({})
const findings = computed(() => new Map(props.report.findings.map(item => [item.id, item])))
const limit = (id: string) => shown.value[id] ?? PAGE_SIZE
const names = (ids: string[]) => (props.report.evaluation?.samples ?? []).filter(sample => ids.includes(sample.id)).map(sample => sample.name || sample.url).join(', ')
watch(() => props.items.map(item => item.id).join(), () => {
  visible.value = PAGE_SIZE
})
</script>

<template>
  <section
    v-if="items.length"
    class="space-y-3"
    data-prompt-checklist
  >
    <h4 class="font-semibold text-gray-800">
      {{ $t('checklist_title') }} ({{ items.length }})
    </h4>
    <p class="text-sm text-gray-600">
      {{ $t('checklist_help') }}
    </p>
    <p
      v-if="report.evaluation"
      class="text-sm text-gray-600"
    >
      {{ $t('checklist_complete_help') }}
    </p>
    <ul class="space-y-3">
      <li
        v-for="item in items.slice(0, visible)"
        :key="item.id"
        class="rounded-lg border border-slate-200 p-4 text-sm [overflow-wrap:anywhere]"
        data-checklist-item
      >
        <p class="font-semibold">
          {{ item.title }}
        </p>
        <p class="mt-1 text-gray-600">
          {{ item.issueType }}<template v-if="item.criteria.length">
            · WCAG: {{ item.criteria.join(', ') }}
          </template>
        </p>
        <p class="mt-1">
          {{ $t('checklist_references', { count: item.occurrenceIds.length, samples: item.sampleIds.length }) }}
        </p>
        <p
          v-if="report.evaluation"
          class="mt-1"
        >
          <template v-if="item.openSampleIds.length">
            {{ $t('checklist_open') }}: {{ names(item.openSampleIds) }}
          </template>
          <template v-else>
            {{ $t('checklist_done') }}
          </template>
        </p>
        <LazyDetails class="mt-2">
          <template #summary>
            <span class="font-medium text-blue-800">{{ $t('checklist_inspect') }} ({{ item.findingIds.length }})</span>
          </template>
          <div class="mt-3 space-y-3">
            <template
              v-for="id in item.findingIds.slice(0, limit(item.id))"
              :key="id"
            >
              <slot
                name="finding"
                :finding="findings.get(id)!"
              />
            </template>
            <button
              v-if="item.findingIds.length > limit(item.id)"
              type="button"
              class="rounded border border-gray-400 px-3 py-2"
              @click="shown = { ...shown, [item.id]: limit(item.id) + PAGE_SIZE }"
            >
              {{ $t('group_show_more', { shown: limit(item.id), total: item.findingIds.length }) }}
            </button>
          </div>
        </LazyDetails>
      </li>
    </ul>
    <button
      v-if="items.length > visible"
      type="button"
      class="rounded border border-gray-400 px-3 py-2 text-sm"
      @click="visible += PAGE_SIZE"
    >
      {{ $t('group_show_more', { shown: visible, total: items.length }) }}
    </button>
  </section>
</template>

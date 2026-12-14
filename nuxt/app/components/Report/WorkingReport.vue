<script setup lang="ts">
import type { DeepReadonly } from 'vue'
import type { AccessibilityCheckResults } from '~~/shared/types/accessibility'
import { groupedReport } from '~~/app/utils/groupedReport'
import { renderWorkingReport } from '~~/shared/utils/workingReportHtml'

const props = defineProps<{ results: DeepReadonly<AccessibilityCheckResults>, outdated: boolean }>()
const emit = defineEmits<{ inspect: [findingId: string] }>()
const render = (translate: (key: string, values: Record<string, string | number>) => string, locale: string) => renderWorkingReport(groupedReport(props.results), { translate: (key, values) => translate(key, values ?? {}), locale, level: 2, interactive: true })
const onClick = (event: MouseEvent) => {
  const id = (event.target as HTMLElement).closest<HTMLElement>('[data-show-finding]')?.dataset.showFinding
  if (id) emit('inspect', id)
}
</script>

<template>
  <section
    class="mb-6 rounded-xl border border-indigo-200 bg-white p-4 md:p-6"
    data-working-report
  >
    <p
      v-if="outdated"
      class="mb-4 rounded bg-amber-50 p-3 text-sm font-medium text-amber-950"
      data-report-outdated
    >
      {{ $t('report_outdated') }}
    </p>
    <!-- The renderer escapes all captured text, and the PDF uses the same output. -->
    <!-- eslint-disable vue/no-v-html -->
    <div
      :lang="$i18n.locale"
      @click="onClick"
      v-html="render($t, $i18n.locale)"
    />
    <!-- eslint-enable vue/no-v-html -->
  </section>
</template>

<style>
.working-report { font-size: 0.875rem; line-height: 1.5; overflow-wrap: break-word; }
.working-report a, .working-report code, .working-report dd { overflow-wrap: anywhere; }
.working-report h2 { font-size: 1.25rem; font-weight: 700; }
.working-report h3 { margin-top: 2rem; padding-bottom: 0.25rem; border-bottom: 2px solid #cbd5e1; font-size: 1.125rem; font-weight: 600; }
.working-report h4 { margin-top: 1.25rem; font-size: 1rem; font-weight: 600; scroll-margin-top: 6rem; }
.working-report p, .working-report table, .working-report dl { margin-top: 0.5rem; }
.working-report ul, .working-report ol { margin-top: 0.25rem; padding-left: 1.25rem; list-style: disc; }
.working-report ol { list-style: decimal; }
.working-report .wr-numbers { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; padding: 0; list-style: none; }
.working-report .wr-numbers strong { font-size: 1.25rem; }
.working-report .wr-text { white-space: pre-wrap; }
.working-report .wr-meta { color: #475569; }
.working-report .wr-status { padding: 0.75rem; border-radius: 0.25rem; background: #f1f5f9; }
.working-report a { color: #1d4ed8; text-decoration: underline; }
.working-report code { font-size: 0.8125rem; }
.working-report button { margin-left: 0.5rem; padding: 0.25rem 0.5rem; border: 1px solid #94a3b8; border-radius: 0.25rem; }
.working-report dl > div { padding: 0.25rem 0; border-bottom: 1px solid #e2e8f0; }
.working-report dt { font-weight: 600; }
.working-report table { width: 100%; text-align: left; }
.working-report caption { padding: 0.75rem 0 0.25rem; text-align: left; font-weight: 600; }
.working-report th, .working-report td { padding: 0.375rem 0.75rem 0.375rem 0; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
.working-report tbody th { font-weight: 400; }
@media (min-width: 640px) {
  .working-report dl > div { display: grid; grid-template-columns: 12rem minmax(0, 1fr); gap: 1rem; }
}
/* Wide tables become one block per row on small screens. */
@media (max-width: 639px) {
  .working-report table, .working-report tbody, .working-report tbody tr, .working-report tbody th, .working-report tbody td, .working-report caption { display: block; }
  .working-report thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .working-report tbody tr { padding: 0.5rem 0; border-bottom: 1px solid #cbd5e1; }
  .working-report tbody th, .working-report tbody td { padding: 0.125rem 0; border: 0; }
  .working-report tbody td::before { content: attr(data-label) ': '; font-weight: 600; }
}
</style>

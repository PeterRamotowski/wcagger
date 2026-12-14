import { markRaw, toRaw } from 'vue'
import type { DeepReadonly } from 'vue'
import type { AccessibilityCheckResults } from '~~/shared/types/accessibility'
import type { GroupedReport } from '~~/shared/types/report'
import { buildGroupedReport } from '~~/shared/utils/reportPresentation'

const reports = new WeakMap<object, GroupedReport>()
// Results are immutable snapshots, replaced rather than edited, so every view can share one report per
// snapshot. Reading the original object also avoids reactive proxies for each piece of evidence.
export function groupedReport(results: DeepReadonly<AccessibilityCheckResults>): GroupedReport {
  const raw = toRaw(results) as DeepReadonly<AccessibilityCheckResults>
  let report = reports.get(raw)
  if (!report) {
    report = markRaw(buildGroupedReport(raw))
    reports.set(raw, report)
  }
  return report
}

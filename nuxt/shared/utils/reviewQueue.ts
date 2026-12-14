import type { CriterionReportRow } from '../types/evaluationReport'
import type { ChecklistItem } from '../types/reportCounts'
import type { ReportFinding, ReportOccurrence } from '../types/report'

export type ReviewTask = 'renew' | 'review-failure' | 'resolve' | 'decide'
export const REVIEW_TASKS: ReviewTask[] = ['renew', 'review-failure', 'resolve', 'decide']

// The most important open task for a finding. Prompts are handled through the checklist until someone reviews them individually.
// A selected sample limits the task to what is still open there, whatever is open on other samples.
export function inSample(occurrence: ReportOccurrence, sample?: string): boolean {
  return !sample || occurrence.sampleId + ':' + occurrence.stateId === sample
}
export function reviewTask(finding: ReportFinding, sample?: string): ReviewTask | undefined {
  const { evidence } = finding.interpretation
  const members = finding.occurrences.filter(item => inSample(item, sample))
  const awaiting = members.some(item => item.reviewStatus === 'awaiting')
  if (members.some(item => item.reviewOutdated)) return 'renew'
  if (awaiting && evidence === 'detected-failure') return 'review-failure'
  if (members.some(item => item.reviewStatus === 'unresolved')) return 'resolve'
  if (awaiting && evidence === 'undecided-check') return 'decide'
  return undefined
}
export function reviewQueue(findings: readonly ReportFinding[], sample?: string): { task: ReviewTask, findings: ReportFinding[] }[] {
  const rank = (finding: ReportFinding) => Math.min(...finding.interpretation.priorities.map(level => ({ high: 0, medium: 1, low: 3 })[level]), finding.interpretation.priorities.length ? 3 : 2)
  return REVIEW_TASKS.map(task => ({ task, findings: findings.filter(item => reviewTask(item, sample) === task).sort((a, b) => rank(a) - rank(b)) })).filter(group => group.findings.length)
}
// Lists identical prompts once, as work to check. It keeps every reference and does not merge the findings.
export function buildChecklist(findings: readonly ReportFinding[], criteria: readonly CriterionReportRow[] = [], sample?: string): ChecklistItem[] {
  const outcomes = new Map(criteria.flatMap(criterion => criterion.samples.map(sample => [criterion.id + ':' + sample.sampleId, sample.outcome] as const)))
  const groups = new Map<string, ReportFinding[]>()
  for (const finding of findings) {
    if (finding.interpretation.evidence !== 'manual-prompt') continue
    const key = JSON.stringify([finding.issueType, finding.title])
    const members = groups.get(key)
    if (members) members.push(finding)
    else groups.set(key, [finding])
  }
  return [...groups].map(([id, members]) => {
    const occurrences = members.flatMap(item => item.occurrences).filter(item => inSample(item, sample))
    const criterionIds = [...new Set(members.flatMap(item => item.criteria))].sort()
    const sampleIds = [...new Set(occurrences.map(item => item.sampleId))]
    const awaiting = new Set(occurrences.filter(item => item.reviewStatus === 'awaiting').map(item => item.sampleId))
    const assessed = (sampleId: string) => {
      const known = criterionIds.flatMap(criterionId => outcomes.get(criterionId + ':' + sampleId) ?? [])
      return known.length > 0 && known.every(outcome => ['passed', 'failed', 'not-present'].includes(outcome))
    }
    return {
      id, title: members[0]!.title, issueType: members[0]!.issueType, criteria: criterionIds, sources: [...new Set(members.flatMap(item => item.sources))].sort(),
      findingIds: members.map(item => item.id), occurrenceIds: occurrences.map(item => item.id), sampleIds, openSampleIds: sampleIds.filter(sampleId => awaiting.has(sampleId) && !assessed(sampleId)),
    }
  }).sort((a, b) => b.openSampleIds.length - a.openSampleIds.length || a.issueType.localeCompare(b.issueType))
}

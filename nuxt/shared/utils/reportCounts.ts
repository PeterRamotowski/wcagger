import type { CountRow, ReportCounts, AutomatedState } from '../types/reportCounts'
import type { EvidenceKind, FindingReviewStatus } from '../types/findingReview'
import type { EvaluationReviewReport } from '../types/evaluationReport'
import type { ReportFinding, ReportOccurrence, RetestItem } from '../types/report'
import type { ManualProblem } from '../types/manualProblem'
import { ASSESSMENT_OUTCOMES } from './manualAssessments'
import { MANUAL_PROBLEM_STATUSES } from './manualProblems'
import { EVIDENCE_KINDS, FINDING_REVIEW_STATUSES } from './findingReviews'

export const AUTOMATED_STATES: AutomatedState[] = ['failure-detected', 'undecided', 'no-failure-detected', 'prompt-only', 'not-applicable', 'not-checked']
export const REVIEW_COUNTS = ['confirmed', 'unresolved', 'fixed', 'rejected', 'awaiting', 'outdated', 'retest'] as const

export function countRow(findings: readonly Pick<ReportFinding, 'issueType' | 'occurrences'>[], include: (occurrence: ReportOccurrence) => boolean = () => true): CountRow {
  const row = { findings: 0, occurrences: 0, types: new Set<string>(), samples: new Set<string>() }
  for (const finding of findings) {
    const members = finding.occurrences.filter(include)
    if (!members.length) continue
    row.findings++
    row.occurrences += members.length
    row.types.add(finding.issueType)
    for (const item of members) row.samples.add(item.sampleId)
  }
  return { findings: row.findings, occurrences: row.occurrences, issueTypes: row.types.size, samples: row.samples.size }
}
export function automatedState(outcomes: readonly string[], passed: number, inapplicable: number): AutomatedState {
  if (outcomes.includes('violation')) return 'failure-detected'
  if (outcomes.some(outcome => ['incomplete', 'warning', 'unknown'].includes(outcome))) return 'undecided'
  if (passed) return 'no-failure-detected'
  if (outcomes.includes('notice')) return 'prompt-only'
  return inapplicable ? 'not-applicable' : 'not-checked'
}
export function buildReportCounts(findings: readonly ReportFinding[], observations: ReportCounts['observations'], review?: EvaluationReviewReport, retests: readonly RetestItem[] = [], problems: readonly ManualProblem[] = []): ReportCounts {
  const cells = review?.criteria.flatMap(criterion => criterion.samples)
  const tally = <T extends string>(keys: readonly T[], values: readonly T[]) => Object.fromEntries(keys.map(key => [key, values.filter(value => value === key).length])) as Record<T, number>
  return {
    observations,
    evidence: Object.fromEntries(EVIDENCE_KINDS.map(kind => [kind, countRow(findings.filter(item => item.interpretation.evidence === kind))])) as Record<EvidenceKind, CountRow>,
    reviews: {
      ...Object.fromEntries(FINDING_REVIEW_STATUSES.map(status => [status, countRow(status === 'awaiting' ? findings.filter(item => item.interpretation.evidence !== 'manual-prompt') : [...findings, ...retests], item => item.reviewStatus === status)])) as Record<FindingReviewStatus, CountRow>,
      outdated: countRow(findings, item => item.reviewOutdated),
      retest: countRow(retests, item => item.reviewStatus === 'awaiting'),
    },
    manualProblems: Object.fromEntries(MANUAL_PROBLEM_STATUSES.map((status) => {
      const places = problems.map(item => item.places.filter(place => place.status === status))
      return [status, { problems: places.filter(items => items.length).length, samples: new Set(places.flat().map(place => place.sampleId)).size }]
    })) as ReportCounts['manualProblems'],
    ...(review && cells && { criteria: { pairs: cells.length, criteria: review.criteria.length, samples: review.criteria[0]?.samples.length ?? 0, outcomes: tally(ASSESSMENT_OUTCOMES, cells.map(cell => cell.outcome)), automated: tally(AUTOMATED_STATES, cells.map(cell => cell.automated)) } }),
  }
}

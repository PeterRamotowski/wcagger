import type { FindingInterpretation, FindingReviewStatus, PresentedFindingReview } from './findingReview'
import type { PresentedRepair } from './repair'
import type { PresentedManualProblem } from './manualProblem'
import type { WorkingReport } from './workingReport'
import type { ContrastMeasure } from '../utils/ruleEquivalence'
import type { ChecklistItem, ReportCounts } from './reportCounts'
import type { EvaluationReviewReport } from './evaluationReport'
import type { manualAssessmentCoverage } from '../utils/manualAssessments'
import type { processCoverage } from '../utils/processes'
import type { samplingCoverage, compareSamplingSets } from '../utils/sampling'
import type { EvaluationSnapshot } from './evaluation'
import type { DeepReadonly } from 'vue'
import type { EngineRun, EvidenceGrouping, FindingGroupingDecision, ObservationOutcome } from './scanEvidence'

export interface ReportObservation {
  id: string
  runId: string
  source: string
  engine: string
  ruleId: string
  outcome: ObservationOutcome
  criteria: string[]
  title: string
  description?: string
  impact?: string | null
  helpUrl?: string
  selector: string
  html?: string
  contrast?: ContrastMeasure
  startedAt: string
  completedAt: string
}
export interface ReportOccurrence {
  id: string
  sampleId: string
  stateId: string
  url: string
  sampleName?: string
  state: string
  selector: string
  reviewStatus: FindingReviewStatus
  reviewOutdated: boolean
  equivalences?: string[]
  observations: ReportObservation[]
}
export interface ReportFinding {
  id: string
  title: string
  issueType: string
  outcome: ObservationOutcome
  criteria: string[]
  sources: string[]
  engines: string[]
  // Impact as rated by the engines; evaluator priority belongs to a review.
  impacts: string[]
  interpretation: FindingInterpretation
  occurrences: ReportOccurrence[]
  affectedSamples: number
  // The latest decision that combined all of these occurrences.
  combined?: DeepReadonly<FindingGroupingDecision>
}
export interface GroupingCandidate {
  id: string
  reason: 'unverified-element' | 'different-state' | 'conflicting-outcomes' | 'possible-shared-problem' | 'same-text-colour'
  // The selector or colour that the places have in common.
  shared: string
  title: string
  issueType: string
  outcome: ObservationOutcome
  occurrenceIds: string[]
  findingIds: string[]
  sampleIds: string[]
  canCombine: boolean
}
// Earlier conclusions about places that the current tool results do not report.
export interface RetestItem {
  id: string
  title: string
  issueType: string
  occurrences: ReportOccurrence[]
  open: number
  reviewIds: string[]
}
export interface ReportGroup {
  id: string
  label: string
  findingIds: string[]
  occurrenceIds: string[]
}
export interface ReportReview {
  id: string
  reason: string
  occurrenceIds: string[]
  findingIds: string[]
  observations: ReportObservation[]
  canCombine: boolean
  resolved: boolean
}
// Engines that never record passed checks, and engines whose version some scans did not record.
export interface EngineLimits { problemsOnly: string[], unknownVersion: { engines: string[], runs: number } }
export interface GroupedReport {
  evaluationReview?: EvaluationReviewReport
  manual?: ReturnType<typeof manualAssessmentCoverage>
  processes?: ReturnType<typeof processCoverage>
  planning?: { coverage: ReturnType<typeof samplingCoverage>, comparison: ReturnType<typeof compareSamplingSets> }
  evaluation?: DeepReadonly<EvaluationSnapshot>
  url: string
  timestamp: string
  standards: string[]
  tools: string[]
  summary: EvidenceGrouping['summary']
  counts: ReportCounts
  checklist: ChecklistItem[]
  candidates: GroupingCandidate[]
  // Verified mappings between engine rules that apply to these results.
  equivalences: { id: string, issueType: string, reason: string, versions: { readonly [engine: string]: readonly string[] } }[]
  retests: RetestItem[]
  repairs: PresentedRepair[]
  manualProblems: PresentedManualProblem[]
  // The short report. It refers to the records in this report and never replaces them.
  working: WorkingReport
  findingReviews: PresentedFindingReview[]
  findings: ReportFinding[]
  elements: ReportGroup[]
  pages: ReportGroup[]
  reviews: ReportReview[]
  decisions: DeepReadonly<EvidenceGrouping['decisions']>
  runs: DeepReadonly<EngineRun>[]
  engineLimits: EngineLimits
  automatedChecks: { passedObservations: number, inapplicableObservations: number, byCriterion: { sampleId: string, stateId: string, criterionId: string, passed: number, inapplicable: number }[] }
}

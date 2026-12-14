import type { AssessmentOutcome } from './manualAssessment'
import type { ManualProblemStatus } from './manualProblem'
import type { EvidenceKind, FindingReviewStatus } from './findingReview'

// One definition of every headline number, used by the interface, JSON, CSV and PDF.
export interface CountRow {
  // Groups of tool messages that describe the same specific result.
  findings: number
  // Separate places where such a result was observed.
  occurrences: number
  issueTypes: number
  samples: number
}
// What automated checks established for one criterion on one sample. None of these is an assessed outcome.
export type AutomatedState = 'failure-detected' | 'undecided' | 'no-failure-detected' | 'prompt-only' | 'not-applicable' | 'not-checked'
export interface ReportCounts {
  observations: { total: number, grouped: number, passed: number, inapplicable: number }
  evidence: Record<EvidenceKind, CountRow>
  // A finding reviewed differently in different places counts in each row that applies to it.
  // Awaiting leaves out general prompts, which are organized as a checklist instead.
  reviews: Record<FindingReviewStatus | 'outdated' | 'retest', CountRow>
  // Problems recorded by an evaluator without a tool finding. One can have different statuses on different samples.
  manualProblems: Record<ManualProblemStatus, { problems: number, samples: number }>
  criteria?: { pairs: number, criteria: number, samples: number, outcomes: Record<AssessmentOutcome, number>, automated: Record<AutomatedState, number> }
}
export interface ChecklistItem {
  id: string
  title: string
  issueType: string
  criteria: string[]
  sources: string[]
  findingIds: string[]
  occurrenceIds: string[]
  sampleIds: string[]
  // Samples where neither a criterion assessment nor a review of every prompt has settled this item.
  openSampleIds: string[]
}

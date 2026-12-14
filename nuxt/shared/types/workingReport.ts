import type { AssessmentMethod, AssessmentOutcome } from './manualAssessment'
import type { FindingReviewStatus, ReviewLevel } from './findingReview'
import type { WorkflowStageKey } from './evaluationReport'
import type { FindingGroupingDecision } from './scanEvidence'

export interface WorkingSample {
  // Short reference used throughout the report, such as S01.
  ref: string
  id: string
  name: string
  url: string
  state: string
  selection?: 'structured' | 'random'
  reason: string
  scan: 'scanned' | 'partial' | 'manual' | 'unscanned'
}
export type WorkingStatus = FindingReviewStatus | 'retest' | 'outdated'
export interface WorkingPlace { sample: string, status: WorkingStatus, occurrences: number }
export interface WorkingExample { sample: string, selector: string, contrast?: { foreground?: string, background?: string, ratio: number, required: number } }
export interface WorkingRecommendation { title?: string, text: string, retest: string, sharedWith: string[] }
export interface WorkingProblem {
  ref: string
  // A finding, an earlier finding that tools no longer report, or a problem recorded by an evaluator.
  origin: 'finding' | 'retest' | 'evaluator'
  id: string
  title: string
  // The tool's own description, when an evaluator gave the problem another title.
  toolTitle?: string
  issueType?: string
  criteria: string[]
  // Samples where the criterion is not recorded as failed although the problem is confirmed there.
  undecided: { criterionId: string, samples: string[] }[]
  priority?: ReviewLevel
  places: WorkingPlace[]
  occurrences: number
  examples: WorkingExample[]
  location?: string
  cause?: FindingGroupingDecision['cause'] & { reason: string }
  statements: { text: string, reviewer: string, recordedAt: string, samples: string[] }[]
  impacts: string[]
  recommendations: WorkingRecommendation[]
  methods: AssessmentMethod[]
  browserOnly: boolean
  stale: string[]
}
export interface WorkingPending { issueType: string, title: string, criteria: string[], findings: number, occurrences: number, samples: string[], examples: WorkingExample[] }
export type WorkingAction = { code: 'repair' | 'examine' | 'retest' | 'renew' | 'link' | 'detected' | 'undecided' | 'criteria' | 'prompts' | 'workflow', count: number, refs: string[] }
// Contains every confirmed problem. What is summarized or left out is listed in `omitted`.
export interface WorkingReport {
  captured: { reportedAt: string, firstScan?: string, lastScan?: string, lastRecord?: string, runs: number, execution?: string }
  samples: WorkingSample[]
  confirmed: WorkingProblem[]
  unresolved: WorkingProblem[]
  fixed: { id: string, title: string, samples: string[] }[]
  // Earlier conclusions that no longer apply, and earlier problems the tools stopped reporting.
  renew: { id: string, title: string, issueType: string, samples: string[], occurrences: number }[]
  retests: { id: string, title: string, issueType: string, samples: string[], occurrences: number }[]
  detected: WorkingPending[]
  undecided: WorkingPending[]
  // Criteria an evaluator assessed as failed without any listed problem explaining why.
  unexplained: { criterionId: string, title: string, samples: string[], justifications: string[] }[]
  // Recommendations that refer only to results nobody has confirmed or left unresolved yet.
  otherRecommendations: (WorkingRecommendation & { samples: string[] })[]
  criteria: { id: string, title: string, level: string, counts: Record<AssessmentOutcome, number>, failed: string[], review: string[] }[]
  untested: string[]
  // Criteria that tools ask to check, listed together when the same samples remain. An empty criterion means none was given.
  prompts: { criteria: string[], samples: string[] }[]
  work: { code: string, stage: WorkflowStageKey, severity: 'blocking' | 'limitation', count: number, samples: string[] }[]
  processes: { name: string, paths: number, steps: number, gaps: number }[]
  environment: { engines: string[], viewports: string[], tested: string[], methods: AssessmentMethod[] }
  actions: WorkingAction[]
  omitted: { observations: number, findings: number, occurrences: number, rejected: number, prompts: number, pairs: number, reviews: number, decisions: number, attempts: number }
}

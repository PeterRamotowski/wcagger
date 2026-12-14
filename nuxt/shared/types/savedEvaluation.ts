import type { ReportingNotes } from './evaluationReport'
import type { Evaluation, SampleScan } from './evaluation'
import type { ManualAssessment } from './manualAssessment'
import type { FindingReview } from './findingReview'
import type { RepairRecommendation } from './repair'
import type { ManualProblem } from './manualProblem'
import type { AccessibilityCheckResults } from './accessibility'
import type { ScanObservation } from './scanEvidence'

// Where the earlier history of a continued copy can be found.
export interface ContinuedFrom { id: string, revision: number, savedAt: string, scans: number, reports: number, assessments: number }
export interface SavedEvaluation {
  format: 'wcagger-workspace'
  schemaVersion: 1
  id: string
  revision: number
  savedAt: string
  evaluation: Evaluation
  reporting?: ReportingNotes
  assessments: ManualAssessment[]
  assessmentHistory: ManualAssessment[]
  findingReviews?: FindingReview[]
  repairs?: RepairRecommendation[]
  manualProblems?: ManualProblem[]
  sampleErrors?: Record<string, string>
  continuedFrom?: ContinuedFrom
  scans: Record<string, SampleScan>
  scanHistory: SampleScan[]
  report: AccessibilityCheckResults | null
  reportHistory: AccessibilityCheckResults[]
  tools: string[]
  runners: string[]
}
// Stored and downloaded form: scans and reports refer to one shared list of observations by position.
export interface PackedEvaluation extends Omit<SavedEvaluation, 'schemaVersion' | 'scans' | 'scanHistory' | 'report' | 'reportHistory'> {
  schemaVersion: 2
  observations: ScanObservation[]
  scans: Record<string, unknown>
  scanHistory: unknown[]
  report: unknown
  reportHistory: unknown[]
}
export interface SavedEvaluationSummary { id: string, revision: number, savedAt: string, name: string, samples: number }

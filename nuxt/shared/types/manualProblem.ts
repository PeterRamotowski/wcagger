import type { AssessmentMethod } from './manualAssessment'
import type { ReviewLevel } from './findingReview'

export type ManualProblemStatus = 'confirmed' | 'unresolved' | 'fixed'
export interface ManualProblemPlace {
  sampleId: string
  stateId: string
  // Kept so that the record stays readable after a sample is renamed or removed.
  label: string
  status: ManualProblemStatus
  // The sample definition that was examined.
  sample: string
}
// A problem an evaluator found that no tool result describes. It never assesses a criterion by itself.
// Versions are only ever appended; the latest one with the same problemId applies.
export interface ManualProblem {
  schemaVersion: 1
  id: string
  problemId: string
  title: string
  description: string
  location: string
  impact: string
  recommendation: string
  retest: string
  criteria: string[]
  priority?: ReviewLevel
  reviewer: string
  recordedAt: string
  environment: string
  methods: AssessmentMethod[]
  withdrawn: boolean
  scope: string
  places: ManualProblemPlace[]
}
export interface PresentedManualProblem extends ManualProblem {
  // Samples whose definition, or the evaluation scope, changed after this version was recorded.
  staleSampleIds: string[]
  versions: number
}

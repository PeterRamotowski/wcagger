import type { ReviewedOccurrence } from './findingReview'

export interface RepairOccurrence extends ReviewedOccurrence { issueType: string }
// An evaluator's recommendation that refers to findings without merging them.
// Versions are only ever appended; the latest one with the same repairId applies.
export interface RepairRecommendation {
  schemaVersion: 1
  id: string
  repairId: string
  title: string
  recommendation: string
  retest: string
  reviewer: string
  recordedAt: string
  withdrawn: boolean
  occurrences: RepairOccurrence[]
}
export interface PresentedRepair extends RepairRecommendation {
  findingIds: string[]
  sampleIds: string[]
  // Referenced places that current tool results no longer report.
  missing: number
  versions: number
}

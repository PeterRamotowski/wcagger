import type { AssessmentMethod } from './manualAssessment'

// What a tool reported. This never changes when an evaluator reviews the result.
export type EvidenceKind = 'detected-failure' | 'undecided-check' | 'manual-prompt'
// What an evaluator concluded. Criterion outcomes are recorded separately as manual assessments.
export type FindingReviewStatus = 'awaiting' | 'confirmed' | 'unresolved' | 'rejected' | 'fixed'
export type ReviewLevel = 'low' | 'medium' | 'high'

export interface ReviewedOccurrence {
  id: string
  sampleId: string
  stateId: string
  selector: string
  observationIds: string[]
}
// Reviews are only ever appended. The latest review covering an occurrence applies to it.
export interface FindingReview {
  schemaVersion: 1
  id: string
  status: FindingReviewStatus
  rationale: string
  // Who is affected and how, in the evaluator's words.
  impact?: string
  reviewer: string
  reviewedAt: string
  environment: string
  methods: AssessmentMethod[]
  priority?: ReviewLevel
  confidence?: ReviewLevel
  issueType: string
  title: string
  occurrences: ReviewedOccurrence[]
  basis: { scope: string, samples: { sampleId: string, sample: string, runIds: string[] }[] }
}
export interface PresentedFindingReview extends FindingReview {
  staleSampleIds: string[]
  browserOnly: boolean
}
export interface FindingInterpretation {
  evidence: EvidenceKind
  status: FindingReviewStatus | 'mixed'
  occurrences: Record<FindingReviewStatus, number>
  // Occurrences whose earlier review no longer applies because evidence, scope or conditions changed.
  outdated: number
  // Taken from the reviews that currently apply.
  priorities: ReviewLevel[]
  methods: AssessmentMethod[]
  reviewIds: string[]
}

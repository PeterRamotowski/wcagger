import type { DeepReadonly } from 'vue'
import type { Evaluation } from '../types/evaluation'
import type { EvidenceKind, FindingInterpretation, FindingReview, FindingReviewStatus, PresentedFindingReview, ReviewLevel } from '../types/findingReview'
import type { ReportFinding, ReportOccurrence, RetestItem } from '../types/report'
import type { AssessmentMethod } from '../types/manualAssessment'
import type { EngineRun, ObservationOutcome } from '../types/scanEvidence'
import { ASSESSMENT_METHODS, assessmentBasis } from './manualAssessments'

export const EVIDENCE_KINDS: EvidenceKind[] = ['detected-failure', 'undecided-check', 'manual-prompt']
export const FINDING_REVIEW_STATUSES: FindingReviewStatus[] = ['awaiting', 'confirmed', 'unresolved', 'rejected', 'fixed']
export const REVIEW_LEVELS: ReviewLevel[] = ['high', 'medium', 'low']
export const MAX_FINDING_REVIEWS = 2000

// Warnings ask for judgment about a specific element; notices are general checklist prompts.
export function evidenceKind(outcome: ObservationOutcome): EvidenceKind {
  return outcome === 'violation' ? 'detected-failure' : outcome === 'notice' ? 'manual-prompt' : 'undecided-check'
}

export const needsTest = (status: string) => ['confirmed', 'rejected', 'fixed'].includes(status)
// Only something once found to be a problem or concern can be recorded as fixed.
export const canBeFixed = (item: DeepReadonly<Pick<ReportOccurrence, 'reviewStatus' | 'reviewOutdated'>>) => ['confirmed', 'unresolved', 'fixed'].includes(item.reviewStatus) || item.reviewOutdated

export function normalizeFindingReviews(input: unknown): FindingReview[] {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  const text = (value: unknown, max: number, required = false): string => {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Error('A finding review requires a reviewer, a rationale and valid text')
    return value
  }
  const ids = (value: unknown, max: number): string[] => {
    if (!Array.isArray(value) || value.length > max) throw new Error('Invalid finding review references')
    return [...new Set(value.map(item => text(item, 100, true)))]
  }
  const level = (value: unknown): ReviewLevel | undefined => {
    if (value !== undefined && !REVIEW_LEVELS.includes(value as ReviewLevel)) throw new Error('Invalid finding review priority or confidence')
    return value as ReviewLevel | undefined
  }
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > MAX_FINDING_REVIEWS) throw new Error('Too many finding reviews')
  const reviewIds = new Set<string>()
  return input.map((value) => {
    if (!record(value) || value.schemaVersion !== 1 || !FINDING_REVIEW_STATUSES.includes(value.status as FindingReviewStatus) || !record(value.basis) || !Array.isArray(value.basis.samples) || value.basis.samples.length > 20 || !Array.isArray(value.methods) || !value.methods.every(method => ASSESSMENT_METHODS.includes(method))) throw new Error('Invalid finding review')
    if (!Array.isArray(value.occurrences) || !value.occurrences.length || value.occurrences.length > 20000) throw new Error('A finding review requires at least one sample and state')
    const occurrences = value.occurrences.map((item) => {
      if (!record(item)) throw new Error('Invalid reviewed occurrence')
      return { id: text(item.id, 100, true), sampleId: text(item.sampleId, 100, true), stateId: text(item.stateId, 100, true), selector: text(item.selector, 100000), observationIds: ids(item.observationIds, 1000) }
    })
    const samples = value.basis.samples.map((item) => {
      if (!record(item)) throw new Error('Invalid finding review context')
      return { sampleId: text(item.sampleId, 100, true), sample: text(item.sample, 10000), runIds: ids(item.runIds, 1000) }
    })
    const priority = level(value.priority)
    const confidence = level(value.confidence)
    const review: FindingReview = {
      schemaVersion: 1, id: text(value.id, 100, true), status: value.status as FindingReviewStatus, rationale: text(value.rationale, 5000, true), reviewer: text(value.reviewer, 200, true),
      reviewedAt: text(value.reviewedAt, 100), environment: text(value.environment, 2000), methods: [...new Set(value.methods)] as AssessmentMethod[],
      ...(value.impact !== undefined && { impact: text(value.impact, 5000) }),
      ...(priority && { priority }), ...(confidence && { confidence }), issueType: text(value.issueType, 5000), title: text(value.title, 20000), occurrences, basis: { scope: text(value.basis.scope, 250000), samples },
    }
    if (!Number.isFinite(Date.parse(review.reviewedAt)) || reviewIds.has(review.id) || new Set(occurrences.map(item => item.id)).size !== occurrences.length) throw new Error('Invalid or duplicate finding review')
    if (occurrences.some(item => !samples.some(sample => sample.sampleId === item.sampleId))) throw new Error('A finding review must capture the context of every sample it covers')
    if (needsTest(review.status) && (!review.methods.length || !review.environment.trim())) throw new Error('Confirming, rejecting or closing a result requires a testing method and environment')
    reviewIds.add(review.id)
    return review
  })
}

type Draft = Pick<FindingReview, 'status' | 'rationale' | 'reviewer' | 'environment' | 'methods' | 'impact' | 'priority' | 'confidence'>
const runIdsFor = (runs: DeepReadonly<EngineRun>[], sampleId: string) => runs.filter(run => run.sampleId === sampleId).map(run => run.id)

// Covers only the chosen samples, and never assesses any criterion.
export function createFindingReview(id: string, draft: Draft, finding: DeepReadonly<Pick<ReportFinding, 'issueType' | 'title' | 'occurrences'>>, sampleIds: string[], evaluation: DeepReadonly<Evaluation>, runs: DeepReadonly<EngineRun>[]): FindingReview {
  const occurrences = finding.occurrences.filter(item => sampleIds.includes(item.sampleId))
  if (draft.status === 'fixed' && !occurrences.every(canBeFixed)) throw new Error('Only an earlier confirmed or unresolved result can be recorded as fixed')
  const contexts = [...new Set(occurrences.map(item => item.sampleId))].map(sampleId => ({ sampleId, ...assessmentBasis(evaluation, sampleId, runIdsFor(runs, sampleId)) }))
  return normalizeFindingReviews([{
    ...draft, schemaVersion: 1, id, reviewedAt: new Date().toISOString(), issueType: finding.issueType, title: finding.title,
    occurrences: occurrences.map(item => ({ id: item.id, sampleId: item.sampleId, stateId: item.stateId, selector: item.selector, observationIds: item.observations.map(observation => observation.id) })),
    basis: { scope: contexts[0]?.scope ?? '', samples: contexts.map(({ sampleId, sample, runIds }) => ({ sampleId, sample, runIds })) },
  }])[0]!
}

// Rescans give occurrences new IDs, so earlier reviews are recognized by what and where they reviewed.
export const placeKey = (issueType: string, item: { sampleId: string, stateId: string, selector: string }) => JSON.stringify([issueType, item.sampleId, item.stateId, item.selector])
// Engines describe one element with different selectors, and a verified mapping can change the issue type.
export function occurrencePlaces(issueType: string, occurrence: Pick<ReportOccurrence, 'sampleId' | 'stateId' | 'selector' | 'observations'>): string[] {
  const types = [issueType, ...occurrence.observations.map(item => item.engine + ':' + item.ruleId)]
  const selectors = [occurrence.selector, ...occurrence.observations.map(item => item.selector)]
  return [...new Set(types.flatMap(type => selectors.map(selector => placeKey(type, { ...occurrence, selector }))))]
}

type Unreviewed = Omit<ReportFinding, 'interpretation' | 'occurrences'> & { occurrences: Omit<ReportFinding['occurrences'][number], 'reviewStatus' | 'reviewOutdated'>[] }
export function interpretFindings(findings: Unreviewed[], evaluation: DeepReadonly<Evaluation & { findingReviews?: FindingReview[] }> | undefined, runs: DeepReadonly<EngineRun>[]): { findings: ReportFinding[], reviews: PresentedFindingReview[], retests: RetestItem[] } {
  const contexts = new Map<string, ReturnType<typeof assessmentBasis>>()
  const context = (sampleId: string) => {
    if (!contexts.has(sampleId)) contexts.set(sampleId, assessmentBasis(evaluation!, sampleId, runIdsFor(runs, sampleId)))
    return contexts.get(sampleId)!
  }
  const reviews: PresentedFindingReview[] = ((evaluation?.findingReviews ?? []) as FindingReview[]).map(review => ({
    ...review,
    staleSampleIds: review.basis.samples.filter((item) => {
      const current = context(item.sampleId)
      return review.basis.scope !== current.scope || item.sample !== current.sample || [...item.runIds].sort().join() !== current.runIds.join()
    }).map(item => item.sampleId),
    browserOnly: review.methods.length > 0 && review.methods.every(method => method === 'browser-check'),
  }))
  const byOccurrence = new Map<string, PresentedFindingReview[]>()
  const earlierByPlace = new Map<string, PresentedFindingReview[]>()
  const push = (map: Map<string, PresentedFindingReview[]>, key: string, review: PresentedFindingReview) => {
    const members = map.get(key)
    if (!members) map.set(key, [review])
    else if (members[members.length - 1] !== review) members.push(review)
  }
  for (const review of reviews) {
    for (const item of review.occurrences) {
      push(byOccurrence, item.id, review)
      if (review.staleSampleIds.includes(item.sampleId)) push(earlierByPlace, placeKey(review.issueType, item), review)
    }
  }
  const order = new Map(reviews.map((review, index) => [review.id, index]))
  const interpreted = findings.map((finding) => {
    const counts: FindingInterpretation['occurrences'] = { awaiting: 0, confirmed: 0, unresolved: 0, rejected: 0, fixed: 0 }
    const ids = new Set<string>()
    const applied = new Set<PresentedFindingReview>()
    let outdated = 0
    const occurrences = finding.occurrences.map((occurrence) => {
      const direct = byOccurrence.get(occurrence.id) ?? []
      const earlier = earlierByPlace.size ? [...new Set(occurrencePlaces(finding.issueType, occurrence).flatMap(place => earlierByPlace.get(place) ?? []))].sort((a, b) => order.get(a.id)! - order.get(b.id)!) : []
      for (const review of [...direct, ...earlier]) ids.add(review.id)
      const latest = direct[direct.length - 1]
      const current = latest && !latest.staleSampleIds.includes(occurrence.sampleId)
      const reviewStatus = current ? latest.status : 'awaiting'
      counts[reviewStatus]++
      if (current) applied.add(latest)
      const previous = earlier[earlier.length - 1]
      const reviewOutdated = !current && !!previous && previous.status !== 'awaiting'
      if (reviewOutdated) outdated++
      return { ...occurrence, reviewStatus, reviewOutdated }
    })
    const used = FINDING_REVIEW_STATUSES.filter(status => counts[status])
    const interpretation: FindingInterpretation = { evidence: evidenceKind(finding.outcome), status: used.length === 1 ? used[0]! : 'mixed', occurrences: counts, outdated, priorities: REVIEW_LEVELS.filter(level => [...applied].some(review => review.priority === level)), methods: ASSESSMENT_METHODS.filter(method => [...applied].some(review => review.methods.includes(method))), reviewIds: [...ids].sort((a, b) => order.get(a)! - order.get(b)!) }
    return { ...finding, occurrences, interpretation }
  })
  return { findings: interpreted, reviews, retests: evaluation && reviews.length ? retestItems(interpreted, reviews, evaluation, runs) : [] }
}

// A missing tool result is not proof of a fix, so each earlier problem stays open until someone retests that place.
function retestItems(findings: ReportFinding[], reviews: PresentedFindingReview[], evaluation: DeepReadonly<Evaluation>, runs: DeepReadonly<EngineRun>[]): RetestItem[] {
  const present = new Set(findings.flatMap(finding => finding.occurrences.flatMap(item => [item.id, ...occurrencePlaces(finding.issueType, item)])))
  const samples = new Map(evaluation.samples.filter(sample => runs.some(run => run.sampleId === sample.id)).map(sample => [sample.id, sample]))
  const places = new Map<string, { origin: PresentedFindingReview, latest: PresentedFindingReview, item: PresentedFindingReview['occurrences'][number], reviewIds: string[] }>()
  for (const review of reviews) {
    for (const item of review.occurrences) {
      const key = placeKey(review.issueType, item)
      if (samples.get(item.sampleId)?.state.id !== item.stateId || present.has(item.id) || present.has(key)) continue
      const place = places.get(key)
      places.set(key, { origin: place?.origin ?? review, latest: review, item, reviewIds: [...(place?.reviewIds ?? []), review.id] })
    }
  }
  const items = new Map<string, RetestItem>()
  for (const { origin, latest, item, reviewIds } of places.values()) {
    if (!['confirmed', 'unresolved', 'fixed'].includes(latest.status)) continue
    const sample = samples.get(item.sampleId)!
    const stale = latest.staleSampleIds.includes(item.sampleId)
    const entry = items.get(origin.id) ?? { id: origin.id, title: origin.title, issueType: origin.issueType, occurrences: [], open: 0, reviewIds: [] }
    entry.occurrences.push({ id: item.id, sampleId: sample.id, stateId: item.stateId, url: sample.url, sampleName: sample.name, state: sample.state.description, selector: item.selector, reviewStatus: stale ? 'awaiting' : latest.status, reviewOutdated: stale, observations: [] })
    if (stale || latest.status === 'unresolved') entry.open++
    entry.reviewIds = [...new Set([...entry.reviewIds, ...reviewIds])]
    items.set(origin.id, entry)
  }
  return [...items.values()]
}

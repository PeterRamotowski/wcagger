import type { DeepReadonly } from 'vue'
import type { Evaluation } from '../types/evaluation'
import type { ReviewLevel } from '../types/findingReview'
import type { AssessmentMethod } from '../types/manualAssessment'
import type { ManualProblem, ManualProblemStatus, PresentedManualProblem } from '../types/manualProblem'
import catalog from '../wcagCriteria.json'
import { REVIEW_LEVELS } from './findingReviews'
import { ASSESSMENT_METHODS, assessmentBasis } from './manualAssessments'

export const MAX_MANUAL_PROBLEMS = 500
export const MANUAL_PROBLEM_STATUSES: ManualProblemStatus[] = ['confirmed', 'unresolved', 'fixed']

export function normalizeManualProblems(input: unknown): ManualProblem[] {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  const text = (value: unknown, max: number, required = false): string => {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Error('An evaluator problem requires a title, a description, a reviewer and valid text')
    return value
  }
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > MAX_MANUAL_PROBLEMS) throw new Error('Too many evaluator problems')
  const ids = new Set<string>()
  return input.map((value) => {
    if (!record(value) || value.schemaVersion !== 1 || typeof value.withdrawn !== 'boolean' || !Array.isArray(value.methods) || !value.methods.every(method => ASSESSMENT_METHODS.includes(method)) || (value.priority !== undefined && !REVIEW_LEVELS.includes(value.priority as ReviewLevel))) throw new Error('Invalid evaluator problem')
    if (!Array.isArray(value.criteria) || value.criteria.length > 100 || !value.criteria.every(id => catalog.some(criterion => criterion.id === id))) throw new Error('Invalid evaluator problem criteria')
    if (!Array.isArray(value.places) || !value.places.length || value.places.length > 20) throw new Error('An evaluator problem requires at least one sample')
    const places = value.places.map((place) => {
      if (!record(place) || !MANUAL_PROBLEM_STATUSES.includes(place.status as ManualProblemStatus)) throw new Error('Invalid evaluator problem sample')
      return { sampleId: text(place.sampleId, 100, true), stateId: text(place.stateId, 100, true), label: text(place.label, 10000), status: place.status as ManualProblemStatus, sample: text(place.sample, 10000) }
    })
    const problem: ManualProblem = {
      schemaVersion: 1, id: text(value.id, 100, true), problemId: text(value.problemId, 100, true), title: text(value.title, 500, true), description: text(value.description, 10000, true),
      location: text(value.location, 5000), impact: text(value.impact, 5000), recommendation: text(value.recommendation, 10000), retest: text(value.retest, 5000),
      criteria: [...new Set(value.criteria)] as string[], ...(value.priority !== undefined && { priority: value.priority as ReviewLevel }),
      reviewer: text(value.reviewer, 200, true), recordedAt: text(value.recordedAt, 100), environment: text(value.environment, 2000), methods: [...new Set(value.methods)] as AssessmentMethod[],
      withdrawn: value.withdrawn, scope: text(value.scope, 250000), places,
    }
    if (!Number.isFinite(Date.parse(problem.recordedAt)) || ids.has(problem.id) || new Set(places.map(place => place.sampleId)).size !== places.length) throw new Error('Invalid or duplicate evaluator problem')
    if (places.some(place => place.status !== 'unresolved') && (!problem.methods.length || !problem.environment.trim())) throw new Error('Confirming or closing a problem requires a testing method and environment')
    ids.add(problem.id)
    return problem
  })
}

type Draft = Pick<ManualProblem, 'title' | 'description' | 'location' | 'impact' | 'recommendation' | 'retest' | 'criteria' | 'priority' | 'reviewer' | 'environment' | 'methods'>
export function createManualProblem(id: string, draft: Draft, statuses: Record<string, ManualProblemStatus>, evaluation: DeepReadonly<Evaluation>, previous?: DeepReadonly<ManualProblem>, withdrawn = false): ManualProblem {
  const samples = evaluation.samples.filter(sample => statuses[sample.id])
  // A removed sample keeps its last conclusion; nobody can examine it here any more.
  const removed = (previous?.places ?? []).filter(place => !evaluation.samples.some(sample => sample.id === place.sampleId))
  return normalizeManualProblems([{
    ...draft, schemaVersion: 1, id, problemId: previous?.problemId ?? id, recordedAt: new Date().toISOString(), withdrawn, scope: assessmentBasis(evaluation, '', []).scope,
    places: [...samples.map(sample => ({ sampleId: sample.id, stateId: sample.state.id, label: sample.name || sample.url, status: statuses[sample.id], sample: assessmentBasis(evaluation, sample.id, []).sample })), ...removed],
  }])[0]!
}
// These problems do not come from tool runs, so a new scan alone does not make them outdated.
export function presentManualProblems(problems: readonly ManualProblem[], evaluation: DeepReadonly<Evaluation> | undefined): PresentedManualProblem[] {
  if (!evaluation) return []
  const latest = new Map(problems.map(item => [item.problemId, item]))
  return [...latest.values()].filter(item => !item.withdrawn).map(problem => ({
    ...problem,
    staleSampleIds: problem.places.filter((place) => {
      const current = assessmentBasis(evaluation, place.sampleId, [])
      return problem.scope !== current.scope || place.sample !== current.sample
    }).map(place => place.sampleId),
    versions: problems.filter(item => item.problemId === problem.problemId).length,
  }))
}

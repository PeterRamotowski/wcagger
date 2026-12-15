import { normalizeReportingNotes } from './reportingNotes'
import { readonly } from 'vue'
import type { AccessibilityCheckResults } from '../types/accessibility'
import type { ContinuedFrom, PackedEvaluation, SavedEvaluation } from '../types/savedEvaluation'
import type { SampleScan } from '../types/evaluation'
import { validateEvaluation } from './evaluation'
import { normalizeAssessments } from './manualAssessments'
import { normalizeFindingReviews } from './findingReviews'
import { normalizeRepairs } from './repairs'
import { normalizeManualProblems } from './manualProblems'
import { validateScanEvidence } from './scanValidation'
import { buildGroupedReport } from './reportPresentation'
import { packEvaluation, unpackEvaluation } from './packedEvaluation'
import { SavedEvaluationError } from './savedEvaluationError'
import { SCAN_FAILURE_CODE } from './apiProblem'

// Both limits apply to the packed form, which is exactly what a backup file contains. Backups may be
// larger, so work that has outgrown browser storage can still be recovered and continued.
export const MAX_WORKSPACE_BYTES = 200 * 1024 * 1024
export const MAX_BACKUP_BYTES = 400 * 1024 * 1024
export const MAX_SCAN_HISTORY = 60
export const MAX_REPORT_HISTORY = 20
export const MAX_ASSESSMENT_HISTORY = 5000
const workspaceBytes = (text: string) => new TextEncoder().encode(text).byteLength
// Accepts both the working form (version 1, also used by earlier saves and backups) and the packed form (version 2).
export function validateSavedEvaluation(input: unknown): SavedEvaluation {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  // Copying the packed form keeps repeated observations shared in the result.
  if (record(input)) {
    if (input.format === 'wcagger-workspace' && Number(input.schemaVersion) > 2) throw new SavedEvaluationError('newer', 'Unsupported workspace version')
    const packed = input.schemaVersion === 1 ? packEvaluation(input as unknown as SavedEvaluation) : input
    input = packed.schemaVersion === 2 ? unpackEvaluation(JSON.parse(JSON.stringify(packed))) : undefined
  }
  const list = (value: unknown, max: number): unknown[] => {
    if (!Array.isArray(value) || value.length > max) throw new Error('Invalid or oversized saved workspace')
    return value
  }
  const options = (value: unknown, allowed: string[]) => {
    const values = list(value, allowed.length)
    if (!values.every(value => typeof value === 'string' && allowed.includes(value))) throw new Error('Invalid saved scanner configuration')
    return [...new Set(values)] as string[]
  }
  if (!record(input) || input.format !== 'wcagger-workspace' || input.schemaVersion !== 1 || typeof input.id !== 'string' || !input.id.trim() || input.id.length > 100 || !Number.isInteger(input.revision) || Number(input.revision) < 0 || typeof input.savedAt !== 'string' || !Number.isFinite(Date.parse(input.savedAt))) throw new Error('Unsupported or invalid saved workspace')
  const evaluation = validateEvaluation(input.evaluation)
  const result = (value: unknown, grouped = false): AccessibilityCheckResults => {
    if (!record(value) || typeof value.url !== 'string' || typeof value.timestamp !== 'string' || !Number.isFinite(Date.parse(value.timestamp))) throw new Error('Invalid saved scan')
    const evidence = validateScanEvidence(value.evidence)
    const runIds = new Set(evidence.runs.map(run => run.id))
    const observationIds = new Set(evidence.observations.map(item => item.id))
    if (runIds.size !== evidence.runs.length || observationIds.size !== evidence.observations.length || evidence.observations.some(item => !runIds.has(item.runId))) throw new Error('Broken saved evidence references')
    if (evidence.evaluation) {
      const definition = validateEvaluation(evidence.evaluation)
      const captured = evidence.evaluation
      const execution = captured.execution
      if (execution) {
        if (!record(execution) || typeof execution.jobId !== 'string' || !['queued', 'running', 'completed', 'incomplete', 'failed'].includes(execution.status)) throw new Error('Invalid saved execution')
        options(execution.tools, ['axe', 'pa11y'])
        options(execution.runners, ['axe', 'htmlcs'])
        for (const task of list(execution.tasks, 60)) {
          if (!record(task) || !definition.samples.some(sample => sample.id === task.sampleId) || !['axe', 'pa11y:axe', 'pa11y:htmlcs'].includes(String(task.key))) throw new Error('Invalid saved engine task')
          for (const attempt of list(task.attempts, 3)) {
            if (!record(attempt) || typeof attempt.id !== 'string' || !['queued', 'running', 'completed', 'failed', 'skipped'].includes(String(attempt.status)) || (attempt.error !== undefined && typeof attempt.error !== 'string') || (attempt.failure !== undefined && !(String(attempt.failure) in SCAN_FAILURE_CODE)) || (attempt.violations !== undefined && !(Number.isInteger(attempt.violations) && Number(attempt.violations) >= 0)) || ['startedAt', 'completedAt'].some(key => attempt[key] !== undefined && !Number.isFinite(Date.parse(String(attempt[key]))))) throw new Error('Invalid saved engine attempt')
          }
        }
      }
      if (captured.partiallyScannedSampleIds !== undefined && (!Array.isArray(captured.partiallyScannedSampleIds) || !captured.partiallyScannedSampleIds.every(id => definition.samples.some(sample => sample.id === id)))) throw new Error('Invalid saved partial coverage')
      if (!Array.isArray(evidence.evaluation.scannedSampleIds) || !evidence.evaluation.scannedSampleIds.every(id => definition.samples.some(sample => sample.id === id))) throw new Error('Invalid saved sample coverage')
      evidence.evaluation = { ...definition, scannedSampleIds: [...evidence.evaluation.scannedSampleIds], partiallyScannedSampleIds: evidence.evaluation.partiallyScannedSampleIds ?? [], ...(evidence.evaluation.execution && { execution: evidence.evaluation.execution }), reporting: normalizeReportingNotes(evidence.evaluation.reporting), manualAssessments: normalizeAssessments(evidence.evaluation.manualAssessments), ...(evidence.evaluation.findingReviews && { findingReviews: normalizeFindingReviews(evidence.evaluation.findingReviews) }), ...(evidence.evaluation.repairs && { repairs: normalizeRepairs(evidence.evaluation.repairs) }), ...(evidence.evaluation.manualProblems && { manualProblems: normalizeManualProblems(evidence.evaluation.manualProblems) }) }
    }
    const samples = evidence.samples ?? [evidence.sample]
    if (!Array.isArray(samples) || samples.length > 20 || evidence.runs.some(run => !samples.some(sample => sample.id === run.sampleId && sample.state.id === run.stateId))) throw new Error('Invalid saved run sample/state')
    if (evidence.grouping) {
      const group = evidence.grouping
      const occurrences = list(group.occurrences, 20000)
      const findings = list(group.findings, 20000)
      list(group.elements, 20000)
      list(group.reviews, 20000)
      const occurrenceIds = new Set(occurrences.map(item => record(item) ? item.id : null))
      const findingIds = new Set(findings.map(item => record(item) ? item.id : null))
      if (occurrenceIds.size !== occurrences.length || findingIds.size !== findings.length) throw new Error('Duplicate saved grouping identity')
      for (const occurrence of occurrences) {
        if (!record(occurrence) || typeof occurrence.id !== 'string' || !findingIds.has(occurrence.findingId) || !Array.isArray(occurrence.observationIds) || !occurrence.observationIds.length || !occurrence.observationIds.every(id => observationIds.has(id))) throw new Error('Invalid saved report grouping')
      }
      for (const finding of findings) {
        if (!record(finding) || typeof finding.id !== 'string' || !Array.isArray(finding.occurrenceIds) || !finding.occurrenceIds.length || !finding.occurrenceIds.every(id => occurrenceIds.has(id))) throw new Error('Invalid saved report grouping')
      }
      if (group.summary.rawObservations !== evidence.observations.length || group.summary.uniqueFindings !== findings.length || group.summary.observedOccurrences !== occurrences.length) throw new Error('Invalid saved grouping counts')
    }
    const output: AccessibilityCheckResults = { url: value.url, timestamp: value.timestamp, evidence, combined: { violations: [], warnings: [], passed: [] }, summary: { totalViolations: 0, totalWarnings: 0, totalPassed: 0 } }
    if (grouped || evidence.grouping) {
      try {
        const presentation = buildGroupedReport(readonly(output))
        if (!Object.values(presentation.summary).every(value => Number.isInteger(value) && value >= 0)) throw new Error('Invalid summary')
      } catch { throw new Error('Invalid saved report grouping') }
    }
    return output
  }
  const scan = (value: unknown): SampleScan => {
    if (!record(value) || typeof value.standard !== 'string') throw new Error('Invalid saved sample scan')
    if (!record(value.sample)) throw new Error('Invalid saved sample')
    const sample = validateEvaluation({ ...evaluation, samples: [{ ...value.sample, selection: undefined, inventoryIds: undefined }], inventory: [], sampling: undefined }).samples[0]!
    if (value.sample.inventoryIds !== undefined) {
      if (!Array.isArray(value.sample.inventoryIds) || value.sample.inventoryIds.length > 100 || !value.sample.inventoryIds.every(id => typeof id === 'string' && id.length <= 100)) throw new Error('Invalid saved inventory links')
      sample.inventoryIds = [...value.sample.inventoryIds]
    }
    const selection = value.sample.selection
    if (selection !== undefined) {
      if (!record(selection) || !['structured', 'random'].includes(String(selection.kind)) || !['source', 'method'].every(key => typeof selection[key] === 'string' && String(selection[key]).length <= 2000) || ['drawId', 'candidateId'].some(key => selection[key] !== undefined && (typeof selection[key] !== 'string' || String(selection[key]).length > 100))) throw new Error('Invalid saved selection')
      sample.selection = { kind: selection.kind as 'structured' | 'random', source: String(selection.source), method: String(selection.method), ...(typeof selection.drawId === 'string' && { drawId: selection.drawId }), ...(typeof selection.candidateId === 'string' && { candidateId: selection.candidateId }) }
    }
    const results = result(value.results)
    if (sample.preparation !== 'initial-page' || results.evidence.runs.some(run => run.standard !== value.standard || run.requestedUrl !== sample.url)) throw new Error('Saved evidence does not match its sample')
    if (value.status !== undefined && !['complete', 'partial'].includes(String(value.status))) throw new Error('Invalid saved scan status')
    return { ...(value.status !== undefined ? { status: value.status as 'complete' | 'partial' } : {}), sample, standard: value.standard, tools: options(value.tools, ['axe', 'pa11y']), runners: options(value.runners, ['axe', 'htmlcs']), results }
  }
  if (!record(input.scans) || Object.keys(input.scans).length > MAX_SCAN_HISTORY) throw new Error('Invalid saved scans')
  const scans = Object.fromEntries(Object.entries(input.scans).map(([id, value]) => {
    const parsed = scan(value)
    if (parsed.sample.id !== id) throw new Error('Mismatched saved sample ID')
    return [id, parsed]
  }))
  // History can contain successive revisions of the same criterion; validate each revision independently.
  const assessmentHistory = list(input.assessmentHistory, MAX_ASSESSMENT_HISTORY).map(value => normalizeAssessments([value])[0]!)
  const errors = input.sampleErrors ?? {}
  if (!record(errors) || Object.keys(errors).length > MAX_SCAN_HISTORY || !Object.values(errors).every(error => typeof error === 'string' && error.length <= 5000)) throw new Error('Invalid saved scan errors')
  const sampleErrors = errors as Record<string, string>
  const origin = input.continuedFrom
  if (origin !== undefined && (!record(origin) || typeof origin.id !== 'string' || !origin.id || origin.id.length > 100 || typeof origin.savedAt !== 'string' || !Number.isFinite(Date.parse(origin.savedAt)) || !['revision', 'scans', 'reports', 'assessments'].every(key => Number.isInteger(origin[key]) && Number(origin[key]) >= 0))) throw new Error('Invalid saved origin')
  const continuedFrom = origin && Object.fromEntries(['id', 'revision', 'savedAt', 'scans', 'reports', 'assessments'].map(key => [key, (origin as Record<string, unknown>)[key]])) as unknown as ContinuedFrom
  return { format: 'wcagger-workspace', schemaVersion: 1, id: input.id, revision: Number(input.revision), savedAt: input.savedAt, evaluation, sampleErrors, ...(continuedFrom && { continuedFrom }), reporting: normalizeReportingNotes(input.reporting), assessments: normalizeAssessments(input.assessments), assessmentHistory, findingReviews: normalizeFindingReviews(input.findingReviews), repairs: normalizeRepairs(input.repairs), manualProblems: normalizeManualProblems(input.manualProblems), scans, scanHistory: list(input.scanHistory, MAX_SCAN_HISTORY).map(scan), report: input.report === null ? null : result(input.report, true), reportHistory: list(input.reportHistory, MAX_REPORT_HISTORY).map(value => result(value, true)), tools: options(input.tools, ['axe', 'pa11y']), runners: options(input.runners, ['axe', 'htmlcs']) }
}
// Open work is usually rejected because a required field, such as a sample URL, is still empty.
export function completeEvaluation(input: SavedEvaluation): SavedEvaluation {
  try {
    return validateSavedEvaluation(input)
  } catch (cause) {
    throw cause instanceof SavedEvaluationError ? cause : new SavedEvaluationError('incomplete', cause instanceof Error ? cause.message : 'Incomplete evaluation')
  }
}
export function serializeSavedEvaluation(saved: SavedEvaluation, limit = MAX_WORKSPACE_BYTES): { packed: PackedEvaluation, text: string, bytes: number } {
  const tooLarge = () => new SavedEvaluationError(limit === MAX_WORKSPACE_BYTES ? 'too-large' : 'backup-too-large', 'Saved workspace exceeds ' + limit / 1024 / 1024 + ' MB')
  const packed = packEvaluation(saved)
  let text: string
  try {
    text = JSON.stringify(packed)
  } catch (cause) {
    // Browsers cannot build a string this long.
    if (cause instanceof RangeError) throw tooLarge()
    throw cause
  }
  const bytes = workspaceBytes(text)
  if (bytes > limit) throw tooLarge()
  return { packed, text, bytes }
}
export function parseSavedEvaluation(text: string): SavedEvaluation {
  if (workspaceBytes(text) > MAX_BACKUP_BYTES) throw new SavedEvaluationError('backup-too-large', 'Saved workspace exceeds 400 MB')
  return validateSavedEvaluation(JSON.parse(text))
}
// A copy that keeps the current scans, report and every evaluator decision, but none of the earlier history.
// The history stays in the saved evaluation or backup that the copy refers to.
export function continueWithoutHistory(saved: SavedEvaluation, id: string): SavedEvaluation {
  return {
    ...saved, id, revision: 0, scanHistory: [], reportHistory: [], assessmentHistory: [],
    continuedFrom: { id: saved.id, revision: saved.revision, savedAt: saved.savedAt, scans: saved.scanHistory.length, reports: saved.reportHistory.length, assessments: saved.assessmentHistory.length },
  }
}

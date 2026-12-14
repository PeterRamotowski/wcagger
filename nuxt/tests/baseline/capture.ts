import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccessibilityCheckResults, ExportData } from '~~/shared/types/accessibility'
import type { SavedEvaluation } from '~~/shared/types/savedEvaluation'
import type { SampleScan } from '~~/shared/types/evaluation'
import { combineEvaluationResults } from '~~/server/services/evaluationResultsService'

const directory = process.env.WCAGGER_BASELINE_DIR
if (!directory) throw new Error('Set WCAGGER_BASELINE_DIR to the captured fkv-2026-10-24 evidence directory')

export const readCapture = (name: string): Buffer => readFileSync(join(directory, name))
export const captureJson = <T>(name: string): T => JSON.parse(readCapture(name).toString('utf8')) as T
export const sha256 = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex')
export const bytes = (value: string): number => new TextEncoder().encode(value).byteLength

export function captureResults(data: ExportData): AccessibilityCheckResults {
  return { url: data.url, timestamp: data.timestamp, evidence: data.evidence as AccessibilityCheckResults['evidence'], combined: { violations: [], warnings: [], passed: [] }, summary: { totalViolations: 0, totalWarnings: 0, totalPassed: 0 } }
}

// Mirrors how useEvaluation derives per-sample scans from a finished batch report.
export function sampleScans(report: AccessibilityCheckResults): Record<string, SampleScan> {
  const evaluation = report.evidence.evaluation!
  return Object.fromEntries(evaluation.samples.filter(sample => evaluation.scannedSampleIds.includes(sample.id)).map((sample) => {
    const runs = report.evidence.runs.filter(run => run.sampleId === sample.id)
    const ids = new Set(runs.map(run => run.id))
    return [sample.id, {
      status: 'complete' as const, sample, standard: evaluation.targetStandard, tools: ['axe', 'pa11y'], runners: ['axe', 'htmlcs'],
      results: { ...report, url: sample.url, evidence: { schemaVersion: 1 as const, sample, runs, observations: report.evidence.observations.filter(item => ids.has(item.runId)) } },
    }]
  }))
}

// A workspace as the application holds it directly after the batch finishes. The original
// evaluation was exported as a report, so this is a reconstruction rather than a captured backup.
export function workspace(report: AccessibilityCheckResults): SavedEvaluation {
  const { manualAssessments, reporting, scannedSampleIds: _scanned, partiallyScannedSampleIds: _partial, execution: _execution, ...evaluation } = report.evidence.evaluation!
  return {
    format: 'wcagger-workspace', schemaVersion: 1, id: 'baseline-workspace', revision: 0, savedAt: report.timestamp,
    evaluation, reporting, assessments: manualAssessments ?? [], assessmentHistory: [], sampleErrors: {},
    scans: sampleScans(report), scanHistory: [], report, reportHistory: [], tools: ['axe', 'pa11y'], runners: ['axe', 'htmlcs'],
  }
}

// Smaller evaluations use the first samples of the same capture, without its grouping decisions,
// inventory, draws, processes or manual assessments.
export function subset(report: AccessibilityCheckResults, count: number): AccessibilityCheckResults {
  const source = report.evidence.evaluation!
  const samples = source.samples.slice(0, count).map(({ selection: _selection, inventoryIds: _inventoryIds, ...sample }) => sample)
  const scans = sampleScans(report)
  return combineEvaluationResults({
    evaluation: { schemaVersion: 1, id: 'baseline-subset-' + count, name: 'Baseline subset ' + count, scope: source.scope, targetStandard: source.targetStandard, samples },
    scans: samples.map(sample => ({ sampleId: sample.id, evidence: scans[sample.id]!.results.evidence })),
  })
}

// A rescan produces the same kind of evidence with new run, observation, document and element IDs.
export function rescanned(saved: SavedEvaluation, times: number): SavedEvaluation {
  const text = JSON.stringify({ scans: saved.scans, report: saved.report })
  const ids = new Set<string>()
  for (const run of saved.report!.evidence.runs) {
    ids.add(run.id)
    if (run.capture) ids.add(run.capture.documentId)
  }
  for (const item of saved.report!.evidence.observations) {
    ids.add(item.id)
    if (item.element) ids.add(item.element.documentId)
    if (item.element?.identity) ids.add(item.element.identity.elementId)
  }
  const current = { ...saved, scanHistory: [...saved.scanHistory], reportHistory: [...saved.reportHistory] }
  for (let index = 0; index < times; index++) {
    current.scanHistory.push(...Object.values(current.scans))
    current.reportHistory.push(current.report!)
    Object.assign(current, JSON.parse(text, (_key, value) => typeof value === 'string' && ids.has(value) ? index + '-' + value : value))
  }
  return current
}

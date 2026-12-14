import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccessibilityCheckResults, ExportData } from '~~/shared/types/accessibility'
import type { SavedEvaluation } from '~~/shared/types/savedEvaluation'
import type { SampleScan } from '~~/shared/types/evaluation'
import type { FindingReview } from '~~/shared/types/findingReview'
import type { RepairRecommendation } from '~~/shared/types/repair'
import { createFindingReview } from '~~/shared/utils/findingReviews'
import { createManualProblem } from '~~/shared/utils/manualProblems'
import { repairOccurrences } from '~~/shared/utils/repairs'
import { buildGroupedReport } from '~~/shared/utils/reportPresentation'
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
  const { manualAssessments, findingReviews, repairs, manualProblems, reporting, scannedSampleIds: _scanned, partiallyScannedSampleIds: _partial, execution: _execution, ...evaluation } = report.evidence.evaluation!
  return {
    format: 'wcagger-workspace', schemaVersion: 1, id: 'baseline-workspace', revision: 0, savedAt: report.timestamp,
    evaluation, reporting, assessments: manualAssessments ?? [], findingReviews, repairs, manualProblems, assessmentHistory: [], sampleErrors: {},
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

// A test copy with the conclusions of the hand-made companion report entered as evaluator records.
// The captured evaluation itself contains no finding reviews and stays unchanged.
export function reviewedCapture(report: AccessibilityCheckResults): AccessibilityCheckResults {
  const results: AccessibilityCheckResults = { ...report, evidence: { ...report.evidence, evaluation: { ...report.evidence.evaluation! } } }
  const evaluation = results.evidence.evaluation!
  const { findings, runs } = buildGroupedReport(results as unknown as Parameters<typeof buildGroupedReport>[0])
  const finding = (id: string) => findings.find(item => item.id.startsWith('finding-' + id))!
  const common = { reviewer: 'Baseline check', environment: 'Chromium on Linux, desktop 1440 x 1000', methods: ['browser-check' as const] }
  const review = (id: string, value: Partial<FindingReview> & Pick<FindingReview, 'status' | 'rationale'>) => createFindingReview('review-' + id, { ...common, ...value }, finding(id), [...new Set(finding(id).occurrences.map(item => item.sampleId))], evaluation, runs)
  const impact = 'Readers with low vision or reduced contrast sensitivity may struggle to read this text.'
  evaluation.findingReviews = [
    review('3e7090359414', { status: 'confirmed', priority: 'high', impact, rationale: 'The shared accent colour is too light on both pale surfaces. Labels, metadata and chart text use the same token.' }),
    review('14c7fc3bd474', { status: 'confirmed', priority: 'medium', impact, rationale: 'The freshness stamp is 58% of the text colour, which gives 4.17:1 on this background.' }),
    review('b8c815d4cffa', { status: 'confirmed', priority: 'medium', impact, rationale: 'The warning-list text measures 4.37:1 on the tinted surface.' }),
    review('35ac3450f34a', { status: 'unresolved', rationale: 'Names on generic elements are confirmed in the markup. Their effect with assistive technology has not been tested.' }),
    review('2d838ff777fe', { status: 'unresolved', rationale: 'The ellipsis has a presentational role. Check how the list is announced.' }),
    review('fd0e26cf6a2c', { status: 'unresolved', rationale: 'Targets are about 12 pixels high. Check the inline, equivalent and spacing exceptions.' }),
  ]
  const repair = (id: string, title: string, recommendation: string, ids: string[]): RepairRecommendation => ({ schemaVersion: 1, id, repairId: id, title, recommendation, retest: 'Measure contrast on each surface and in the normal, hover and focus states, for the light and dark themes separately.', reviewer: 'Baseline check', recordedAt: report.timestamp, withdrawn: false, occurrences: repairOccurrences(ids.map(finding)) })
  evaluation.repairs = [
    repair('repair-accent', 'Orange accent text is too light', 'Use a darker accent token for text, and check every text and background pair.', ['3e7090359414']),
    repair('repair-muted', 'Darken secondary text on the statistics page', 'Use an explicit darker colour instead of reduced opacity.', ['14c7fc3bd474', 'b8c815d4cffa']),
  ]
  const statistics = finding('14c7fc3bd474').occurrences[0]!.sampleId
  evaluation.manualProblems = [createManualProblem('problem-language', { ...common, title: 'English chart names on a Polish page', description: 'Accessible chart names contain English phrases while the page declares Polish.', location: 'Registration charts', impact: 'A screen reader may read these names with Polish pronunciation.', recommendation: 'Write the chart names in Polish, or mark the language change.', retest: 'Listen to the complete chart descriptions with a screen reader.', criteria: ['3.1.2'] }, { [statistics]: 'unresolved' }, evaluation)]
  return results
}

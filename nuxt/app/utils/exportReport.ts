import { toRaw } from 'vue'
import type { DeepReadonly } from 'vue'
import type { AccessibilityCheckResults, ExportData, PDFReportKind } from '~~/shared/types/accessibility'
import { buildGroupedReport, formatLocator, formatSource } from '~~/shared/utils/reportPresentation'
import { apiErrorMessage } from '~~/shared/utils/apiProblem'

export function prepareExportData(results: DeepReadonly<AccessibilityCheckResults>): ExportData {
  const report = buildGroupedReport(results)
  return { schemaVersion: 2, url: report.url, timestamp: report.timestamp, selectedTools: report.tools, standards: report.standards, summary: report.summary, report, evidence: results.evidence }
}

export function generateJSONContent(data: ExportData): string {
  return JSON.stringify(data, null, 2)
}

export function generateCSVContent(data: ExportData): string {
  const rows: string[][] = [['Record type', 'Finding ID', 'Occurrence ID', 'Observation ID', 'Title', 'Outcome', 'Issue type', 'WCAG criteria', 'Sample ID', 'State ID', 'URL', 'Selector', 'Source', 'Engine', 'Rule', 'Scan timestamp', 'Details']]
  const add = (values: string[]) => rows.push(values)
  add(['metadata', '', '', '', '', '', '', '', '', '', data.url, '', '', '', '', data.timestamp, JSON.stringify({ schemaVersion: data.schemaVersion, summary: data.summary, standards: data.standards, runs: data.report.runs, engineLimits: data.report.engineLimits, evaluation: data.report.evaluation })])
  const { observations, evidence, reviews, manualProblems, criteria } = data.report.counts
  for (const [name, value] of [['observations', observations], ...Object.entries(evidence).map(([key, row]) => ['tool-results/' + key, row] as const), ...(data.report.evaluation ? Object.entries(reviews).map(([key, row]) => ['evaluator-reviews/' + key, row] as const) : []), ...(data.report.evaluation ? Object.entries(manualProblems).map(([key, row]) => ['evaluator-problems/' + key, row] as const) : []), ...(criteria ? [['criterion-decisions', { pairs: criteria.pairs, ...criteria.outcomes }], ['criterion-automated-state', { pairs: criteria.pairs, ...criteria.automated }]] as const : [])] as const) add(['count', '', '', '', name, '', '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify(value)])
  for (const item of data.report.checklist) add(['checklist-item', item.findingIds.join('; '), item.occurrenceIds.join('; '), '', item.title, data.report.evaluation ? item.openSampleIds.length ? 'open' : 'settled' : '', item.issueType, item.criteria.join('; '), item.sampleIds.join('; '), '', '', '', item.sources.join('; '), '', '', data.timestamp, JSON.stringify({ openSampleIds: item.openSampleIds })])
  for (const sample of data.report.evaluation?.samples ?? []) add(['sample', '', '', '', sample.name, data.report.evaluation!.scannedSampleIds.includes(sample.id) ? 'scanned' : data.report.evaluation!.partiallyScannedSampleIds?.includes(sample.id) ? 'partial' : 'unscanned', '', '', sample.id, sample.state.id, sample.url, '', '', '', '', data.timestamp, JSON.stringify(sample)])
  for (const task of data.report.evaluation?.execution?.tasks ?? []) {
    for (const attempt of task.attempts) add(['engine-attempt', '', '', '', '', attempt.status, '', '', task.sampleId, '', '', '', task.key, task.key === 'pa11y:htmlcs' ? 'htmlcs' : 'axe', '', attempt.completedAt ?? attempt.startedAt ?? data.timestamp, JSON.stringify(attempt)])
  }
  for (const entry of data.report.planning?.coverage.inventory ?? []) add(['inventory', '', '', '', entry.name, entry.sampleIds.length ? 'represented-in-selection' : 'uncovered', entry.kind, '', entry.sampleIds.join('; '), '', '', '', '', '', '', data.timestamp, JSON.stringify(entry)])
  for (const candidate of data.report.evaluation?.sampling?.candidates ?? []) {
    if (candidate.inspection) add(['candidate-inspection', '', '', '', candidate.name, 'evaluator-reviewed-labels', '', '', '', '', candidate.url, '', '', '', '', candidate.inspection.inspectedAt, JSON.stringify(candidate)])
  }
  for (const draw of data.report.evaluation?.sampling?.draws ?? []) add(['random-draw', '', '', '', draw.source, draw.coverage, '', '', draw.selected.map(item => item.sampleId).join('; '), '', '', '', '', '', '', draw.timestamp, JSON.stringify(draw)])
  if (data.report.planning) add(['sampling-comparison', '', '', '', '', 'needs-evaluator-review', '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify(data.report.planning.comparison)])
  for (const process of data.report.processes ?? []) {
    add(['process', '', '', '', process.name, 'manual-assessment-pending', '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify(process)])
    for (const path of process.paths) {
      add(['process-path', '', '', '', path.name, path.kind, '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify({ processId: process.id, ...path })])
      for (const [index, step] of path.steps.entries()) add(['process-step', '', '', '', step.name, step.status, '', '', step.sampleId ?? '', step.stateId ?? '', step.url ?? '', '', '', '', '', data.timestamp, JSON.stringify({ processId: process.id, pathId: path.id, position: index + 1, ...step })])
    }
  }
  for (const assessment of data.report.manual?.records ?? []) add(['manual-assessment', '', '', assessment.observationIds.join('; '), '', assessment.outcome, '', assessment.criterionId, assessment.sampleId, assessment.stateId, '', '', assessment.reviewer, '', '', assessment.reviewedAt, JSON.stringify(assessment)])
  if (data.report.manual) add(['manual-coverage', '', '', '', '', '', '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify({ expected: data.report.manual.expected, counts: data.report.manual.counts, stale: data.report.manual.stale })])
  const evaluationReview = data.report.evaluationReview
  if (evaluationReview) {
    add(['workflow-summary', '', '', '', '', evaluationReview.status, '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify({ notes: evaluationReview.notes, limitations: evaluationReview.limitations })])
    for (const stage of evaluationReview.stages) add(['workflow-stage', '', '', '', stage.key, stage.status, '', '', '', '', '', '', stage.review?.reviewer ?? '', '', '', stage.review?.reviewedAt ?? data.timestamp, JSON.stringify(stage)])
    for (const item of evaluationReview.unresolved) add(['unresolved-work', item.findingIds.join('; '), '', '', item.code, item.severity, '', item.criterionIds.join('; '), item.sampleIds.join('; '), '', '', '', '', '', '', data.timestamp, JSON.stringify(item)])
    for (const criterion of evaluationReview.criteria) {
      add(['criterion', '', '', '', criterion.title, criterion.outcome, '', criterion.id, '', '', criterion.url, '', '', '', '', data.timestamp, JSON.stringify({ level: criterion.level, sampleCount: criterion.samples.length })])
      for (const sample of criterion.samples) add(['criterion-sample', sample.findingIds.join('; '), sample.occurrenceIds.join('; '), '', sample.sampleName, sample.outcome, '', criterion.id, sample.sampleId, sample.stateId, sample.url, '', '', '', '', data.timestamp, JSON.stringify(sample)])
    }
    for (const item of evaluationReview.issueTypes) add(['issue-type', item.findingIds.join('; '), item.occurrenceIds.join('; '), '', '', '', item.issueType, item.criteria.join('; '), item.sampleIds.join('; '), '', '', '', '', '', '', data.timestamp, JSON.stringify(item)])
  }
  const occurrenceOf = new Map<string, { findingId: string, occurrenceId: string, sampleId: string, stateId: string }>()
  for (const finding of data.report.findings) {
    add(['finding', finding.id, '', '', finding.title, finding.outcome, finding.issueType, finding.criteria.join('; '), '', '', '', '', finding.sources.join('; '), finding.engines.join('; '), '', data.timestamp, JSON.stringify({ occurrences: finding.occurrences.length, affectedSamples: finding.affectedSamples, engineImpacts: finding.impacts, interpretation: finding.interpretation, ...(finding.combined && { combinedBy: finding.combined.id, cause: finding.combined.cause }) })])
    for (const occurrence of finding.occurrences) {
      add(['occurrence', finding.id, occurrence.id, '', '', finding.outcome, finding.issueType, '', occurrence.sampleId, occurrence.stateId, occurrence.url, occurrence.selector, '', '', '', data.timestamp, occurrence.state])
      for (const observation of occurrence.observations) occurrenceOf.set(observation.id, { findingId: finding.id, occurrenceId: occurrence.id, sampleId: occurrence.sampleId, stateId: occurrence.stateId })
    }
  }
  const runs = new Map(data.evidence.runs.map(run => [run.id, run]))
  for (const observation of data.evidence.observations) {
    const run = runs.get(observation.runId)!
    const member = occurrenceOf.get(observation.id)
    add(['observation', member?.findingId ?? '', member?.occurrenceId ?? '', observation.id, observation.title, observation.outcome, '', '', run.sampleId, run.stateId, run.resolvedUrl, formatLocator(observation.element), formatSource(run), run.engine, observation.ruleId, run.completedAt, JSON.stringify(observation.evidence)])
  }
  for (const review of data.report.reviews) add(['review', review.findingIds.join('; '), review.occurrenceIds.join('; '), review.observations.map(item => item.id).join('; '), review.reason, review.resolved ? 'reviewed' : 'pending', '', '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify(review)])
  for (const review of data.report.findingReviews) add(['finding-review', data.report.findings.filter(finding => finding.interpretation.reviewIds.includes(review.id)).map(finding => finding.id).join('; '), review.occurrences.map(item => item.id).join('; '), review.occurrences.flatMap(item => item.observationIds).join('; '), review.title, review.status, review.issueType, '', [...new Set(review.occurrences.map(item => item.sampleId))].join('; '), [...new Set(review.occurrences.map(item => item.stateId))].join('; '), '', '', review.reviewer, '', '', review.reviewedAt, JSON.stringify(review)])
  for (const item of data.report.candidates) add(['grouping-suggestion', item.findingIds.join('; '), item.occurrenceIds.join('; '), '', item.title, item.reason, item.issueType, '', item.sampleIds.join('; '), '', '', item.shared, '', '', '', data.timestamp, ''])
  for (const item of data.report.equivalences) add(['rule-equivalence', '', data.report.findings.flatMap(finding => finding.occurrences.filter(occurrence => occurrence.equivalences?.includes(item.id)).map(occurrence => occurrence.id)).join('; '), '', item.id, '', item.issueType, '', '', '', '', '', '', '', '', data.timestamp, JSON.stringify({ reason: item.reason, versions: item.versions })])
  for (const item of data.report.repairs) add(['repair-recommendation', item.findingIds.join('; '), item.occurrences.map(occurrence => occurrence.id).join('; '), '', item.title, '', [...new Set(item.occurrences.map(occurrence => occurrence.issueType))].join('; '), '', item.sampleIds.join('; '), '', '', '', item.reviewer, '', '', item.recordedAt, JSON.stringify({ recommendation: item.recommendation, retest: item.retest, missing: item.missing, versions: item.versions })])
  for (const item of data.report.manualProblems) {
    for (const place of item.places) add(['evaluator-problem', '', '', '', item.title, place.status, '', item.criteria.join('; '), place.sampleId, place.stateId, '', item.location, item.reviewer, '', '', item.recordedAt, JSON.stringify({ problemId: item.problemId, description: item.description, impact: item.impact, recommendation: item.recommendation, retest: item.retest, priority: item.priority, environment: item.environment, methods: item.methods, stale: item.staleSampleIds.includes(place.sampleId), versions: item.versions })])
  }
  // The problems of the short report, with its references, so that each can be traced to the records above.
  for (const [conclusion, items] of [['confirmed', data.report.working.confirmed], ['unresolved', data.report.working.unresolved]] as const) {
    for (const item of items) add(['report-problem', item.origin === 'finding' ? item.id : '', '', '', item.title, conclusion, item.issueType ?? '', item.criteria.join('; '), [...new Set(item.places.map(place => data.report.working.samples.find(sample => sample.ref === place.sample)?.id ?? place.sample))].join('; '), '', '', '', '', '', '', data.timestamp, JSON.stringify({ reference: item.ref, origin: item.origin, id: item.id, priority: item.priority, places: item.places, impacts: item.impacts, recommendations: item.recommendations })])
  }
  for (const item of data.report.retests) {
    for (const place of item.occurrences) add(['retest', '', place.id, '', item.title, place.reviewOutdated ? 'retest' : place.reviewStatus, item.issueType, '', place.sampleId, place.stateId, place.url, place.selector, '', '', '', data.timestamp, JSON.stringify({ reviewIds: item.reviewIds })])
  }
  for (const decision of data.report.decisions) add(['decision', '', decision.occurrenceIds.join('; '), '', decision.reason, decision.action, '', '', '', '', '', '', '', '', '', decision.timestamp, JSON.stringify(decision)])
  return rows.map(row => row.map((cell) => {
    // Quoting alone does not prevent spreadsheet formula execution.
    const value = /^[\t\r\n ]*[=+\-@]/.test(cell) ? '\'' + cell : cell
    return '"' + value.replace(/"/g, '""') + '"'
  }).join(',')).join('\n')
}

export type ExportTask = 'json' | 'csv' | 'pdf'
type ExportPayload = { task: 'json' | 'csv', results: DeepReadonly<AccessibilityCheckResults> } | { task: 'pdf', body: unknown }

export function serializeExport(task: ExportTask, payload: ExportPayload): Blob {
  if (payload.task === 'pdf') return new Blob([JSON.stringify(payload.body)], { type: 'application/json' })
  const data = prepareExportData(payload.results)
  return task === 'json' ? new Blob([generateJSONContent(data)], { type: 'application/json' }) : new Blob([generateCSVContent(data)], { type: 'text/csv;charset=utf-8' })
}

// Serializes in a worker; where workers are unavailable or the data cannot be handed over, it runs here instead.
async function serializeInBackground(task: ExportTask, payload: ExportPayload): Promise<Blob> {
  if (typeof Worker === 'undefined') return serializeExport(task, payload)
  const raw = payload.task === 'pdf' ? { task: 'pdf', body: rawCopy(payload.body) } : { task: payload.task, results: toRaw(payload.results) }
  const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise<Blob>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<{ blob?: Blob, error?: string }>) => event.data.blob ? resolve(event.data.blob) : reject(new Error(event.data.error || 'Export failed'))
      worker.onerror = (event) => {
        event.preventDefault()
        reject(new Error('Export worker failed: ' + (event.message || 'unknown error')))
      }
      try {
        worker.postMessage({ task, payload: raw })
      } catch {
        resolve(serializeExport(task, payload))
      }
    })
  } finally {
    worker.terminate()
  }
}
// Reactive proxies cannot be sent to a worker; their plain objects can.
const rawCopy = (value: unknown): unknown => value && typeof value === 'object' ? Object.fromEntries(Object.entries(toRaw(value)).map(([key, item]) => [key, item && typeof item === 'object' ? toRaw(item) : item])) : value

export function downloadFile(content: string | ArrayBuffer | Blob, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Some browsers start reading a large file only after the click has been handled.
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function generateFilename(format: 'json' | 'csv' | 'pdf', timestamp: string, kind?: PDFReportKind): string {
  return 'accessibility-' + (kind === 'working' ? 'working-report' : kind === 'complete' ? 'complete-evidence' : 'report') + '-' + new Date(timestamp).toISOString().slice(0, 10) + '.' + format
}

export async function exportAccessibilityReport(format: 'json' | 'csv', results: DeepReadonly<AccessibilityCheckResults>): Promise<string> {
  const filename = generateFilename(format, results.timestamp)
  const blob = await serializeInBackground(format, { task: format, results })
  if (!blob.size) throw new Error('The export was empty')
  downloadFile(blob, filename, blob.type)
  return filename
}

const PDF_FAILED = 'The PDF could not be generated. Your evaluation is unchanged; try again or download the JSON export.'

// Only a complete PDF is offered as a download: an error page, an empty body or a cut-off file is reported instead.
export async function generatePDFReport(results: DeepReadonly<AccessibilityCheckResults>, kind: PDFReportKind): Promise<string> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  // Captured now, so edits made while the PDF is generated never change what this file is labelled as.
  const body = await serializeInBackground('pdf', { task: 'pdf', body: { results, timeZone, kind } })
  const filename = generateFilename('pdf', results.timestamp, kind)
  let response: Response
  try {
    response = await fetch('/api/generate-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
  } catch {
    throw new Error('The server could not be reached, so no PDF was created. Your evaluation is unchanged.')
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    throw new Error(apiErrorMessage(problem, PDF_FAILED))
  }
  let buffer: ArrayBuffer
  try {
    buffer = await response.arrayBuffer()
  } catch {
    throw new Error('The PDF download was interrupted. Your evaluation is unchanged; try again.')
  }
  if (!isCompletePDF(buffer, response.headers.get('content-type'), response.headers.get('content-length'))) throw new Error('The PDF received was incomplete. Your evaluation is unchanged; try again.')
  downloadFile(buffer, filename, 'application/pdf')
  return filename
}

export function isCompletePDF(buffer: ArrayBuffer, contentType: string | null, contentLength: string | null): boolean {
  const bytes = new Uint8Array(buffer)
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  return !!contentType?.startsWith('application/pdf') && bytes.length >= 64
    && (contentLength === null || Number(contentLength) === bytes.length)
    && text(0, 5) === '%PDF-' && text(Math.max(0, bytes.length - 1024), bytes.length).includes('%%EOF')
}

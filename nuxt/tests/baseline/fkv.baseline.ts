import { writeFileSync } from 'node:fs'
import { parse } from 'csv-parse/sync'
import type { DeepReadonly } from 'vue'
import { beforeAll, describe, expect, it } from 'vitest'
import type { AccessibilityCheckResults, ExportData } from '~~/shared/types/accessibility'
import type { SavedEvaluation } from '~~/shared/types/savedEvaluation'
import { generateCSVContent, generateJSONContent, prepareExportData } from '~~/app/utils/exportReport'
import { groupScanEvidence } from '~~/server/services/findingGroupingService'
import { createFindingReview } from '~~/shared/utils/findingReviews'
import { buildGroupedReport } from '~~/shared/utils/reportPresentation'
import { continueWithoutHistory, MAX_WORKSPACE_BYTES, parseSavedEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '~~/shared/utils/savedEvaluation'
import { bytes, captureJson, captureResults, readCapture, rescanned, sha256, subset, workspace, reviewedCapture } from './capture'

type Summary = ExportData['summary']
interface CapturedSummary { before: Summary, after: Summary, counts: Record<string, number>, manual: Record<string, number>, assessments: number, decisions: number, scanTasks: number, criteria: number }
const tally = (items: { outcome: string }[]) => items.reduce<Record<string, number>>((counts, item) => ({ ...counts, [item.outcome]: (counts[item.outcome] ?? 0) + 1 }), {})
// Plain objects keep Vue proxy overhead out of the measurements.
const immutable = (value: AccessibilityCheckResults) => value as unknown as DeepReadonly<AccessibilityCheckResults>
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))

let data: ExportData
let results: AccessibilityCheckResults
let expected: CapturedSummary
beforeAll(() => {
  data = captureJson<ExportData>('fkv-report.json')
  results = captureResults(data)
  expected = captureJson<CapturedSummary>('summary.json')
})

describe('fkv.pl capture of 24 October 2026', () => {
  it('has unchanged evidence files', () => {
    const manifest = captureJson<{ files: { path: string, bytes: number, sha256: string }[] }>('manifest.json')
    const local = manifest.files.filter(file => file.path.startsWith('output/fkv-2026-10-24/'))
    expect(local).toHaveLength(11)
    for (const file of local) {
      const content = readCapture(file.path.split('/').pop()!)
      expect([file.path, content.byteLength, sha256(content)]).toEqual([file.path, file.bytes, file.sha256])
    }
  })

  it('keeps every observation, run, sample and occurrence reference valid', () => {
    const { runs, observations, samples, grouping } = results.evidence
    const runIds = new Set(runs.map(run => run.id))
    const observationIds = new Set(observations.map(item => item.id))
    const sampleStates = new Set(samples!.map(sample => sample.id + ':' + sample.state.id))
    expect([runIds.size, observationIds.size, sampleStates.size]).toEqual([45, 8386, 15])
    expect(observations.filter(item => !runIds.has(item.runId))).toEqual([])
    expect(runs.filter(run => !sampleStates.has(run.sampleId + ':' + run.stateId))).toEqual([])
    // Every actionable observation belongs to exactly one occurrence.
    const members = grouping!.occurrences.flatMap(item => item.observationIds)
    expect(members).toHaveLength(expected.after.actionableObservations)
    expect(new Set(members).size).toBe(members.length)
    expect(members.filter(id => !observationIds.has(id))).toEqual([])
    const assessments = results.evidence.evaluation!.manualAssessments!
    expect(assessments.flatMap(item => item.observationIds).filter(id => !observationIds.has(id))).toEqual([])
  })

  it('reproduces the recorded totals before and after grouping decisions', () => {
    const before = groupScanEvidence(results.evidence)
    expect(before.summary).toEqual(expected.before)
    expect(tally(before.findings).violation).toBe(587)
    const after = groupScanEvidence(results.evidence, results.evidence.grouping!.decisions)
    expect(after.summary).toEqual(expected.after)
    expect(tally(after.findings)).toEqual(expected.counts)
    expect(plain(after)).toEqual(plain(results.evidence.grouping))
    const report = buildGroupedReport(immutable(results))
    expect(report.manual!.counts).toEqual(expected.manual)
    expect(report.decisions).toHaveLength(expected.decisions)
  })

  it('reproduces the captured JSON and CSV exports apart from review information added later', () => {
    const exported = prepareExportData(immutable(results))
    expect(exported.report.findingReviews).toEqual([])
    const added = new Set(['checklist', 'findingReviews', 'interpretation', 'impacts', 'reviewStatus', 'reviewOutdated', 'automated', 'byCriterion', 'contrast', 'combined', 'equivalences', 'retests', 'repairs', 'manualProblems', 'working', 'engineLimits'])
    const earlier = JSON.parse(JSON.stringify({ ...exported.report, counts: undefined, candidates: undefined }), (key, value) => added.has(key) ? undefined : value)
    expect(sha256(generateJSONContent({ ...exported, report: earlier }))).toBe(sha256(readCapture('fkv-report.json')))
    // Compare records, not text: new fields are removed from the details column and everything else must be identical.
    const rows = (text: string) => (parse(text) as string[][]).filter(row => !['count', 'checklist-item', 'grouping-suggestion'].includes(row[0]!)).map(row => row.map((cell, index) => {
      if (index !== 16 || !cell.startsWith('{') || row[0] === 'observation') return cell
      return JSON.stringify(JSON.parse(cell, (key, value) => added.has(key) || ['engineImpacts', 'combinedBy', 'cause'].includes(key) ? undefined : value))
    }))
    const captured = rows(readCapture('fkv-report.csv').toString('utf8'))
    expect(captured.length).toBeGreaterThan(16000)
    expect(sha256(JSON.stringify(rows(generateCSVContent(exported))))).toBe(sha256(JSON.stringify(captured)))
  })

  it('separates tool results by type without turning any of them into a conclusion', () => {
    const { counts, findings, checklist } = buildGroupedReport(immutable(results))
    // Grouping turned 587 failure messages into 13 findings; neither number counts confirmed problems.
    expect(counts.evidence['detected-failure']).toMatchObject({ findings: 13, occurrences: 587 })
    expect([counts.evidence['undecided-check'].findings, counts.evidence['manual-prompt'].findings]).toEqual([206, 1319])
    expect([counts.reviews.confirmed.findings, counts.reviews.awaiting.findings]).toEqual([0, 219])
    expect(counts.criteria).toMatchObject({ pairs: 825, outcomes: expected.manual })
    expect([checklist.length, checklist.flatMap(item => item.findingIds).length]).toEqual([40, 1319])
    expect(findings.filter(item => item.outcome === 'notice').every(item => item.interpretation.evidence === 'manual-prompt')).toBe(true)
  })

  it('turns thousands of similar pairs into a short list of possible shared problems', () => {
    const decided = buildGroupedReport(immutable(results))
    const undecided = buildGroupedReport(immutable({ ...results, evidence: { ...results.evidence, grouping: groupScanEvidence(results.evidence) } }))
    expect([decided.reviews.length, decided.candidates.length]).toEqual([3330, 32])
    // The shared accent colour appears as one suggestion before anyone has combined it.
    expect(undecided.candidates.find(item => item.reason === 'same-text-colour' && item.shared === '#ff4d2e')!.occurrenceIds).toHaveLength(262)
  })

  it('matches Axe and HTMLCS contrast failures once engine versions are recorded', () => {
    const runs = results.evidence.runs.map(run => run.engine === 'htmlcs' ? { ...run, engineVersion: '2.6.0' } : run)
    const grouped = groupScanEvidence({ runs, observations: results.evidence.observations })
    const matched = grouped.occurrences.filter(item => item.equivalences?.includes('contrast-measurement'))
    expect(matched).toHaveLength(262)
    expect(grouped.summary.observedOccurrences).toBe(expected.before.observedOccurrences - 262)
    expect(grouped.occurrences.flatMap(item => item.observationIds)).toHaveLength(expected.before.actionableObservations)
    // The five failures that Axe could not decide stay separate.
    expect(grouped.occurrences.filter(item => /G18\.Fail$/.test(item.issueType))).toHaveLength(5)
  })

  it.each([
    ['chart semantics', 'finding-35ac3450', 48], ['pointer targets', 'finding-fd0e26cf', 6], ['pagination structure', 'finding-2d838ff7', undefined],
  ])('keeps the engine result for %s when its impact is recorded as unresolved', (_label, id, size) => {
    const report = buildGroupedReport(immutable(results))
    const finding = report.findings.find(item => item.id.startsWith(id))!
    if (size) expect(finding.occurrences).toHaveLength(size)
    const review = createFindingReview('review', { status: 'unresolved', rationale: 'User impact or an exception still needs examination', reviewer: 'Baseline check', environment: 'Captured data only', methods: ['browser-check'] }, finding, finding.occurrences.map(item => item.sampleId), report.evaluation!, report.runs)
    const reviewed = { ...results, evidence: { ...results.evidence, evaluation: { ...results.evidence.evaluation!, findingReviews: [review] } } }
    const after = buildGroupedReport(immutable(reviewed))
    expect(after.findings.find(item => item.id === finding.id)).toEqual({ ...finding, occurrences: finding.occurrences.map(item => ({ ...item, reviewStatus: 'unresolved' })), interpretation: { ...finding.interpretation, status: 'unresolved', methods: ['browser-check'], occurrences: { awaiting: 0, confirmed: 0, unresolved: finding.occurrences.length, rejected: 0, fixed: 0 }, reviewIds: ['review'] } })
    expect(finding.outcome).toBe('violation')
    expect(after.manual!.counts).toEqual(report.manual!.counts)
    expect([after.counts.reviews.unresolved.findings, after.counts.reviews.awaiting.findings]).toEqual([1, 218])
  })
})

it.each([0, 1, 4])('keeps the complete evaluation through a backup after %i full rescans', (times) => {
  const saved = validateSavedEvaluation(rescanned(workspace(results), times))
  const { text } = serializeSavedEvaluation(saved)
  const restored = parseSavedEvaluation(text)
  // Vitest's deep equality is far too slow here; serialized comparison is also stricter.
  expect(sha256(JSON.stringify(restored))).toBe(sha256(JSON.stringify(saved)))
  expect([restored.report!.evidence.observations.length, restored.assessments.length, restored.report!.evidence.grouping!.decisions.length]).toEqual([8386, 67, 6])
  expect([restored.scanHistory.length, restored.reportHistory.length]).toEqual([times * 15, times])
}, 120000)

// Which records are marked as outdated, and everything the working report says about them.
const flags = (report: AccessibilityCheckResults) => {
  const grouped = buildGroupedReport(immutable(report))
  return JSON.stringify({
    assessments: grouped.manual!.records.map(item => [item.id, item.outcome, item.stale]), reviews: grouped.findingReviews.map(item => [item.id, item.staleSampleIds]),
    problems: grouped.manualProblems.map(item => [item.id, item.staleSampleIds]), working: grouped.working, counts: grouped.counts,
  })
}
it('keeps assessment revisions, outdated flags and conclusions through a backup and a copy without history', () => {
  const original = reviewedCapture(results)
  const before = rescanned(workspace(original), 1)
  // The report for new scans carries the same evaluator records, which were based on the earlier scans.
  before.report!.evidence.evaluation = original.evidence.evaluation
  before.assessmentHistory = before.assessments.map(item => ({ ...item, outcome: 'needs-review' as const, justification: 'Earlier revision' }))
  const saved = validateSavedEvaluation(before)
  const restored = parseSavedEvaluation(serializeSavedEvaluation(saved).text)
  const fresh = buildGroupedReport(immutable(reviewedCapture(results)))
  const current = buildGroupedReport(immutable(restored.report!))
  expect(restored.assessmentHistory).toHaveLength(67)
  expect(sha256(JSON.stringify(restored.assessmentHistory))).toBe(sha256(JSON.stringify(saved.assessmentHistory)))
  expect([fresh.manual!.stale, current.manual!.stale]).toEqual([0, 67])
  expect([fresh.working.confirmed.length, current.working.confirmed.length]).toEqual([3, 0])
  expect(flags(restored.report!)).toBe(flags(saved.report!))
  // The earlier report still shows its own conclusions exactly as captured.
  expect(flags(restored.reportHistory[0]!)).toBe(flags(saved.reportHistory[0]!))
  expect(buildGroupedReport(immutable(restored.reportHistory[0]!)).working.confirmed).toHaveLength(3)
  const copy = parseSavedEvaluation(serializeSavedEvaluation(validateSavedEvaluation(continueWithoutHistory(restored, 'copy'))).text)
  expect(flags(copy.report!)).toBe(flags(saved.report!))
  expect(copy.assessments).toEqual(saved.assessments)
  expect(copy.continuedFrom).toMatchObject({ scans: 15, reports: 1, assessments: 67 })
}, 120000)

it('records size and processing measurements', () => {
  const time = <T>(action: () => T): [T, number] => {
    const start = performance.now()
    const value = action()
    return [value, Math.round(performance.now() - start)]
  }
  const size = (saved: SavedEvaluation): number | string => {
    try {
      return serializeSavedEvaluation(validateSavedEvaluation(saved)).bytes
    } catch (error) {
      return (error as Error).message
    }
  }
  const rows = [1, 5, 10, 15].map((count) => {
    const report = count === 15 ? results : subset(results, count)
    const saved = workspace(report)
    const [grouping, groupMs] = time(() => groupScanEvidence(report.evidence, report.evidence.grouping!.decisions))
    const [exported, presentMs] = time(() => prepareExportData(immutable(report)))
    const [json, jsonMs] = time(() => generateJSONContent(exported))
    const [csv, csvMs] = time(() => generateCSVContent(exported))
    const [outcome, validateMs] = time(() => size(saved))
    return {
      samples: count, observations: grouping.summary.rawObservations, findings: grouping.summary.uniqueFindings, reviews: grouping.reviews.length,
      groupMs, presentMs, jsonMs, csvMs, validateMs,
      jsonBytes: bytes(json), csvBytes: bytes(csv), scansBytes: bytes(JSON.stringify(saved.scans)), reportBytes: bytes(JSON.stringify(saved.report)),
      unpackedBytes: bytes(JSON.stringify(saved)), workspaceBytes: outcome, afterRescanBytes: [1, 2, 3, 4].map(times => size(rescanned(saved, times))),
    }
  })
  const output = { limitBytes: MAX_WORKSPACE_BYTES, node: process.version, rows }
  if (process.env.WCAGGER_BASELINE_OUTPUT) writeFileSync(process.env.WCAGGER_BASELINE_OUTPUT, JSON.stringify(output, null, 2))
  console.log(JSON.stringify(output, null, 1))
})

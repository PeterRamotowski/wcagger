import type { DeepReadonly } from 'vue'
import type { ReviewLevel } from '../types/findingReview'
import type { AssessmentOutcome } from '../types/manualAssessment'
import type { GroupedReport, ReportOccurrence } from '../types/report'
import type { ScanSample } from '../types/scanEvidence'
import type { WorkingAction, WorkingExample, WorkingPending, WorkingProblem, WorkingRecommendation, WorkingReport, WorkingSample, WorkingStatus } from '../types/workingReport'
import { ASSESSMENT_METHODS, ASSESSMENT_OUTCOMES } from './manualAssessments'
import { REVIEW_LEVELS } from './findingReviews'

const MAX_EXAMPLES = 3
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

export function buildWorkingReport(report: Omit<GroupedReport, 'working'>): WorkingReport {
  const { evaluation, evaluationReview: review } = report
  const shown: (DeepReadonly<ScanSample> & { name?: string })[] = evaluation
    ? [...evaluation.samples]
    : unique(report.runs.map(run => run.sampleId)).map((id) => {
        const run = report.runs.find(item => item.sampleId === id)!
        const place = report.findings.flatMap(item => item.occurrences).find(item => item.sampleId === id)
        return { id, url: run.resolvedUrl, state: { id: run.stateId, description: place?.state ?? '' } }
      })
  const samples: WorkingSample[] = shown.map((item, index) => {
    const sample = evaluation?.samples.find(entry => entry.id === item.id)
    return {
      ref: 'S' + String(index + 1).padStart(2, '0'), id: item.id, name: item.name || item.url, url: item.url, state: item.state.description, reason: sample?.selectionReason ?? '',
      ...(evaluation && { selection: sample?.selection?.kind === 'random' ? 'random' as const : 'structured' as const }),
      scan: !evaluation || evaluation.scannedSampleIds.includes(item.id) ? 'scanned' : evaluation.partiallyScannedSampleIds?.includes(item.id) ? 'partial' : sample?.preparation === 'manual' ? 'manual' : 'unscanned',
    }
  })
  const refs = new Map(samples.map(item => [item.id, item.ref]))
  const position = new Map(samples.map((item, index) => [item.ref, index]))
  const sorted = (values: string[]) => unique(values).sort((a, b) => (position.get(a) ?? 99) - (position.get(b) ?? 99))
  const refsOf = (ids: readonly string[]) => sorted(ids.map(id => refs.get(id) ?? id))

  const exampleOf = (item: ReportOccurrence): WorkingExample => {
    const contrast = item.observations.find(observation => observation.contrast)?.contrast
    return { sample: refs.get(item.sampleId) ?? item.sampleId, selector: item.selector, ...(contrast && { contrast }) }
  }
  // Prefer examples that differ in what was measured or where, instead of repeating the first one.
  const examplesOf = (items: readonly ReportOccurrence[]): WorkingExample[] => {
    const key = (item: WorkingExample) => item.contrast ? JSON.stringify([item.contrast.foreground, item.contrast.background, item.contrast.required]) : item.selector
    const found = new Map<string, WorkingExample>()
    for (const item of items) {
      const example = exampleOf(item)
      if (example.selector && !found.has(key(example))) found.set(key(example), example)
      if (found.size === MAX_EXAMPLES) break
    }
    return [...found.values()]
  }
  const placesOf = (items: readonly ReportOccurrence[]): WorkingProblem['places'] => {
    const places = new Map<string, WorkingProblem['places'][number]>()
    for (const item of items) {
      const sample = refs.get(item.sampleId) ?? item.sampleId
      const status: WorkingStatus = item.reviewOutdated ? 'outdated' : item.reviewStatus
      const place = places.get(sample + ':' + status) ?? { sample, status, occurrences: 0 }
      place.occurrences++
      places.set(sample + ':' + status, place)
    }
    return sorted([...places.values()].map(item => item.sample)).flatMap(sample => [...places.values()].filter(item => item.sample === sample))
  }
  // Places that tools no longer report have no criteria of their own, so take them from the rule.
  const criteriaOf = (issueType: string) => {
    const code = /\.(\d)_(\d)_(\d+)\./.exec(issueType)
    return code ? [code.slice(1).join('.')] : unique(report.findings.filter(item => item.issueType === issueType).flatMap(item => item.criteria))
  }
  const has = (items: readonly ReportOccurrence[], status: string) => items.some(item => item.reviewStatus === status)
  const covered = new Map(report.findingReviews.map(item => [item.id, new Set(item.occurrences.map(place => place.id))]))
  // Only reviews that still decide at least one of these places speak for the problem.
  const currentReviews = (items: readonly ReportOccurrence[], ids: readonly string[]) => {
    const related = report.findingReviews.filter(item => ids.includes(item.id))
    const latest = new Set(items.filter(item => item.reviewStatus !== 'awaiting').flatMap(item => related.filter(review => covered.get(review.id)!.has(item.id)).slice(-1)))
    return related.filter(item => latest.has(item))
  }
  const reviewed = (items: readonly ReportOccurrence[], ids: readonly string[]) => {
    const current = currentReviews(items, ids)
    const methods = unique(current.flatMap(item => item.methods))
    return {
      statements: current.map(item => ({ text: item.rationale, reviewer: item.reviewer, recordedAt: item.reviewedAt, samples: refsOf(item.occurrences.map(place => place.sampleId)) })),
      impacts: unique(current.map(item => item.impact?.trim() ?? '').filter(Boolean)), methods: ASSESSMENT_METHODS.filter(method => methods.includes(method)), browserOnly: current.length > 0 && current.every(item => item.browserOnly),
      priority: REVIEW_LEVELS.find(level => current.some(item => item.priority === level)),
    }
  }

  type Entry = Omit<WorkingProblem, 'ref' | 'recommendations' | 'undecided'> & { conclusion: 'confirmed' | 'unresolved', repairIds: string[], own?: WorkingRecommendation }
  const entries: Entry[] = []
  const fixed: WorkingReport['fixed'] = []
  for (const finding of report.findings) {
    const items = finding.occurrences
    if (has(items, 'confirmed') || has(items, 'unresolved')) {
      const repairs = report.repairs.filter(item => item.findingIds.includes(finding.id))
      const named = repairs.filter(item => item.findingIds.length === 1)
      const { priority, ...details } = reviewed(items, finding.interpretation.reviewIds)
      entries.push({
        origin: 'finding', id: finding.id, conclusion: has(items, 'confirmed') ? 'confirmed' : 'unresolved', title: named.length === 1 ? named[0]!.title : finding.title, ...(named.length === 1 && { toolTitle: finding.title }),
        issueType: finding.issueType, criteria: finding.criteria, ...(priority && { priority }), places: placesOf(items), occurrences: items.length, examples: examplesOf(items.filter(item => ['confirmed', 'unresolved'].includes(item.reviewStatus))), ...details, stale: [],
        ...(finding.combined?.cause && { cause: { ...finding.combined.cause, reason: finding.combined.reason } }), repairIds: repairs.map(item => item.repairId),
      })
    } else if (has(items, 'fixed')) fixed.push({ id: finding.id, title: finding.title, samples: refsOf(items.filter(item => item.reviewStatus === 'fixed').map(item => item.sampleId)) })
  }
  for (const item of report.retests) {
    const places = item.occurrences
    if (has(places, 'confirmed') || has(places, 'unresolved')) {
      const { priority, ...details } = reviewed(places, item.reviewIds)
      entries.push({ origin: 'retest', id: item.id, conclusion: has(places, 'confirmed') ? 'confirmed' : 'unresolved', title: item.title, issueType: item.issueType, criteria: criteriaOf(item.issueType), ...(priority && { priority }), places: placesOf(places).map(place => place.status === 'outdated' ? { ...place, status: 'retest' as const } : place), occurrences: places.length, examples: examplesOf(places), ...details, stale: [], repairIds: report.repairs.filter(repair => repair.occurrences.some(linked => places.some(place => place.id === linked.id))).map(repair => repair.repairId) })
    } else if (has(places, 'fixed')) fixed.push({ id: item.id, title: item.title, samples: refsOf(places.filter(place => place.reviewStatus === 'fixed').map(place => place.sampleId)) })
  }
  for (const item of report.manualProblems) {
    const open = item.places.filter(place => place.status !== 'fixed')
    const refOf = (place: typeof item.places[number]) => refs.get(place.sampleId) ?? place.label
    if (!open.length) {
      fixed.push({ id: item.problemId, title: item.title, samples: sorted(item.places.map(refOf)) })
      continue
    }
    entries.push({
      origin: 'evaluator', id: item.problemId, conclusion: item.places.some(place => place.status === 'confirmed') ? 'confirmed' : 'unresolved', title: item.title, criteria: [...item.criteria], ...(item.priority && { priority: item.priority }),
      places: item.places.map(place => ({ sample: refOf(place), status: place.status, occurrences: 1 })).sort((a, b) => (position.get(a.sample) ?? 99) - (position.get(b.sample) ?? 99)), occurrences: item.places.length, examples: [], ...(item.location.trim() && { location: item.location }),
      statements: [{ text: item.description, reviewer: item.reviewer, recordedAt: item.recordedAt, samples: sorted(item.places.map(refOf)) }], impacts: item.impact.trim() ? [item.impact] : [], methods: [...item.methods], browserOnly: item.methods.length > 0 && item.methods.every(method => method === 'browser-check'),
      stale: refsOf(item.staleSampleIds), repairIds: [], ...((item.recommendation.trim() || item.retest.trim()) && { own: { text: item.recommendation, retest: item.retest, sharedWith: [] } }),
    })
  }
  // Problems without a priority come before those deliberately set to low.
  const rank = (level?: ReviewLevel) => level ? { high: 0, medium: 1, low: 3 }[level] : 2
  entries.sort((a, b) => (a.conclusion === b.conclusion ? 0 : a.conclusion === 'confirmed' ? -1 : 1) || rank(a.priority) - rank(b.priority) || new Set(b.places.map(item => item.sample)).size - new Set(a.places.map(item => item.sample)).size || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))

  const refOf = new Map(entries.map((item, index) => [item, (item.conclusion === 'confirmed' ? 'P' : 'C') + (item.conclusion === 'confirmed' ? index + 1 : index + 1 - entries.filter(entry => entry.conclusion === 'confirmed').length)]))
  const cells = new Map(review?.criteria.flatMap(criterion => criterion.samples.map(sample => [criterion.id + ':' + refs.get(sample.sampleId), sample.outcome] as const)))
  const problems = entries.map((entry) => {
    const { conclusion, repairIds, own, ...item } = entry
    const confirmedOn = sorted(item.places.filter(place => place.status === 'confirmed').map(place => place.sample))
    const undecided = conclusion === 'confirmed' ? item.criteria.map(criterionId => ({ criterionId, samples: confirmedOn.filter(sample => cells.has(criterionId + ':' + sample) && cells.get(criterionId + ':' + sample) !== 'failed') })).filter(gap => gap.samples.length) : []
    const recommendations: WorkingRecommendation[] = [...(own ? [own] : []), ...repairIds.map((id) => {
      const repair = report.repairs.find(value => value.repairId === id)!
      return { title: repair.title, text: repair.recommendation, retest: repair.retest, sharedWith: entries.filter(other => other !== entry && other.repairIds.includes(id)).map(other => refOf.get(other)!) }
    })]
    return { conclusion, problem: { ref: refOf.get(entry)!, ...item, undecided, recommendations } satisfies WorkingProblem }
  })
  const confirmed = problems.filter(item => item.conclusion === 'confirmed').map(item => item.problem)
  const unresolved = problems.filter(item => item.conclusion === 'unresolved').map(item => item.problem)

  const pending = (evidence: string): WorkingPending[] => {
    const rows = new Map<string, { row: WorkingPending, items: ReportOccurrence[] }>()
    for (const finding of report.findings) {
      if (finding.interpretation.evidence !== evidence) continue
      const items = finding.occurrences.filter(item => item.reviewStatus === 'awaiting' && !item.reviewOutdated)
      if (!items.length) continue
      const entry = rows.get(finding.issueType) ?? { row: { issueType: finding.issueType, title: finding.title, criteria: [], findings: 0, occurrences: 0, samples: [], examples: [] }, items: [] }
      entry.row.findings++
      entry.row.criteria = unique([...entry.row.criteria, ...finding.criteria]).sort()
      entry.items.push(...items)
      rows.set(finding.issueType, entry)
    }
    return [...rows.values()].map(({ row, items }) => ({ ...row, occurrences: items.length, samples: refsOf(items.map(item => item.sampleId)), examples: examplesOf(items) })).sort((a, b) => b.samples.length - a.samples.length || b.occurrences - a.occurrences || a.issueType.localeCompare(b.issueType))
  }
  const detected = pending('detected-failure')
  const undecided = pending('undecided-check')
  const earlier = (items: readonly { id: string, title: string, issueType: string, occurrences: ReportOccurrence[] }[], include: (item: ReportOccurrence) => boolean) => items.flatMap((item) => {
    const places = item.occurrences.filter(include)
    return places.length ? [{ id: item.id, title: item.title, issueType: item.issueType, samples: refsOf(places.map(place => place.sampleId)), occurrences: places.length }] : []
  })
  const renew = earlier(report.findings, item => item.reviewOutdated)
  const retests = earlier(report.retests, item => item.reviewStatus === 'awaiting')

  const explained = new Set(confirmed.flatMap(item => item.criteria.flatMap(criterionId => item.places.filter(place => place.status === 'confirmed').map(place => criterionId + ':' + place.sample))))
  const unexplained = (review?.criteria ?? []).flatMap((criterion) => {
    const failed = criterion.samples.filter(sample => sample.outcome === 'failed' && !explained.has(criterion.id + ':' + refs.get(sample.sampleId)))
    return failed.length ? [{ criterionId: criterion.id, title: criterion.title, samples: refsOf(failed.map(sample => sample.sampleId)), justifications: unique(failed.map(sample => report.manual?.records.find(record => record.id === sample.assessmentId)?.justification.trim() ?? '').filter(Boolean)) }] : []
  })
  const criteria = (review?.criteria ?? []).map((criterion) => {
    const on = (outcome: AssessmentOutcome) => criterion.samples.filter(sample => sample.outcome === outcome).map(sample => sample.sampleId)
    return { id: criterion.id, title: criterion.title, level: criterion.level, counts: Object.fromEntries(ASSESSMENT_OUTCOMES.map(outcome => [outcome, on(outcome).length])) as Record<AssessmentOutcome, number>, failed: refsOf(on('failed')), review: refsOf(on('needs-review')) }
  })
  const openPrompts = report.checklist.filter(item => !evaluation || item.openSampleIds.length)
  const promptsFor = (criterionId: string) => openPrompts.filter(item => criterionId ? item.criteria.includes(criterionId) : !item.criteria.length)
  const byCriterion = [...unique(openPrompts.flatMap(item => item.criteria)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), ''].filter(criterionId => promptsFor(criterionId).length).map(criterionId => ({ criterionId, samples: refsOf(promptsFor(criterionId).flatMap(item => evaluation ? item.openSampleIds : item.sampleIds)) }))
  const prompts = unique(byCriterion.map(item => item.samples.join())).map(key => byCriterion.filter(item => item.samples.join() === key)).map(items => ({ criteria: items.map(item => item.criterionId), samples: items[0]!.samples }))
  const work: WorkingReport['work'] = []
  for (const item of review?.unresolved ?? []) {
    const known = work.find(entry => entry.code === item.code && entry.severity === item.severity)
    if (known) {
      known.count += item.count
      known.samples = sorted([...known.samples, ...refsOf(item.sampleIds)])
    // Suggestions summarize the thousands of similar pairs behind this task.
    } else work.push({ code: item.code, stage: item.stage, severity: item.severity, count: item.code === 'grouping-candidates' ? report.candidates.length : item.count, samples: refsOf(item.sampleIds) })
  }

  const records = [...report.findingReviews, ...(report.manual?.records ?? []), ...report.manualProblems]
  const methods = unique(records.flatMap(item => [...item.methods]))
  const times = report.runs.map(run => run.completedAt).sort()
  const recorded = [...report.findingReviews.map(item => item.reviewedAt), ...(report.manual?.records ?? []).map(item => item.reviewedAt), ...report.manualProblems.map(item => item.recordedAt), ...report.repairs.map(item => item.recordedAt), ...report.decisions.map(item => item.timestamp), ...(review?.notes.reviews ?? []).map(item => item.reviewedAt)].sort((a, b) => Date.parse(a) - Date.parse(b))
  const total = (items: readonly { occurrences?: number, findings?: number, items?: number, count?: number }[], key: 'occurrences' | 'findings' | 'items' | 'count') => items.reduce((sum, item) => sum + (item[key] ?? 0), 0)
  const open = criteria.reduce((sum, item) => sum + item.counts['not-tested'] + item.counts['needs-review'], 0)
  const actions: WorkingAction[] = ([
    { code: 'repair', count: confirmed.length, refs: confirmed.map(item => item.ref) },
    { code: 'retest', count: retests.length, refs: [] },
    { code: 'renew', count: renew.length, refs: [] },
    { code: 'examine', count: unresolved.length, refs: unresolved.map(item => item.ref) },
    { code: 'link', count: unexplained.length, refs: unexplained.map(item => item.criterionId) },
    { code: 'detected', count: total(detected, 'findings'), refs: [] },
    { code: 'undecided', count: total(undecided, 'findings'), refs: [] },
    { code: 'prompts', count: openPrompts.length, refs: [] },
    { code: 'criteria', count: open, refs: [] },
    { code: 'workflow', count: work.filter(item => item.severity === 'blocking' && !['manual-coverage', 'earlier-stages'].includes(item.code)).length, refs: [] },
  ] satisfies WorkingAction[]).filter(item => item.count)
  const used = new Set(entries.flatMap(item => item.repairIds))
  return {
    captured: { reportedAt: report.timestamp, ...(times.length && { firstScan: report.runs.map(run => run.startedAt).sort()[0], lastScan: times[times.length - 1] }), ...(recorded.length && { lastRecord: recorded[recorded.length - 1] }), runs: report.runs.length, ...(evaluation?.execution && { execution: evaluation.execution.status }) },
    samples, confirmed, unresolved, fixed, renew, retests, detected, undecided, unexplained,
    otherRecommendations: report.repairs.filter(item => !used.has(item.repairId)).map(item => ({ title: item.title, text: item.recommendation, retest: item.retest, sharedWith: [], samples: refsOf(item.sampleIds) })),
    criteria: criteria.filter(item => item.counts['not-tested'] < samples.length), untested: criteria.filter(item => item.counts['not-tested'] === samples.length).map(item => item.id), prompts, work,
    processes: (report.processes ?? []).map(item => ({ name: item.name, paths: item.paths.length, steps: item.paths.reduce((sum, path) => sum + path.steps.length, 0), gaps: item.gapCount })),
    environment: {
      engines: unique(report.runs.flatMap(run => [[run.tool === 'axe' ? 'Axe' : 'Pa11y / ' + (run.engine === 'htmlcs' ? 'HTMLCS' : run.engine === 'axe' ? 'Axe' : run.runner ?? run.engine), run.engineVersion].filter(Boolean).join(' '), run.configuration.browser?.replace('/', ' ') ?? '', run.configuration.wcagger ? 'WCAGger ' + run.configuration.wcagger : '']).filter(Boolean)).sort(),
      viewports: unique(report.runs.flatMap(run => run.configuration.viewport ? [run.configuration.viewport.width + ' × ' + run.configuration.viewport.height] : [])),
      tested: unique(records.map(item => item.environment.trim()).filter(Boolean)), methods: ASSESSMENT_METHODS.filter(method => methods.includes(method)),
    },
    actions,
    omitted: {
      observations: report.counts.observations.total, findings: report.findings.length, occurrences: report.findings.reduce((sum, item) => sum + item.occurrences.length, 0), rejected: report.counts.reviews.rejected.findings,
      prompts: report.checklist.reduce((sum, item) => sum + item.occurrenceIds.length, 0), pairs: report.counts.criteria?.pairs ?? 0, reviews: report.findingReviews.length, decisions: report.decisions.length, attempts: evaluation?.execution?.tasks.reduce((sum, item) => sum + item.attempts.length, 0) ?? 0,
    },
  }
}

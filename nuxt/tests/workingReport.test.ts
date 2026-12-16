// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { parse } from 'csv-parse/sync'
import { createEvent } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import ExportReportSection from '../app/components/ExportReportSection.vue'
import GroupedAccessibility from '../app/components/Report/GroupedAccessibility.vue'
import ManualProblemPanel from '../app/components/Report/ManualProblemPanel.vue'
import WorkingReport from '../app/components/Report/WorkingReport.vue'
import { generateCSVContent, generateFilename, prepareExportData } from '../app/utils/exportReport'
import { groupScanEvidence } from '../server/services/findingGroupingService'
import { generateGroupedReportHTML } from '../server/utils/pdf/groupedReportTemplate'
import { generateWorkingReportHTML } from '../server/utils/pdf/workingReportTemplate'
import type { FindingReview } from '../shared/types/findingReview'
import type { ManualProblem, ManualProblemStatus } from '../shared/types/manualProblem'
import { newEvaluation, newEvaluationSample } from '../shared/utils/evaluation'
import { createFindingReview } from '../shared/utils/findingReviews'
import { emptyEvaluationReport } from '../shared/utils/manualAssessments'
import { createManualProblem, normalizeManualProblems } from '../shared/utils/manualProblems'
import { normalizeRepairs, repairOccurrences } from '../shared/utils/repairs'
import { buildGroupedReport, engineLimits } from '../shared/utils/reportPresentation'
import { parseSavedEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '../shared/utils/savedEvaluation'
import { sampleRanges } from '../shared/utils/workingReportHtml'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import pl from '../i18n/locales/pl.json'
import { completeReviewFixture, sharedFindingReviewFixture } from './fixtures/evaluationReview'
import { reportFixture } from './fixtures/groupedReport'
import { savedFixture } from './fixtures/savedEvaluation'

type Results = ReturnType<typeof sharedFindingReviewFixture>
const t = (key: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [name, value]) => text.replace('{' + name + '}', String(value)), (en as Record<string, string>)[key] ?? key)
const global = { mocks: { $t: t, $i18n: { locale: 'en' } } }
const working = (results: Results) => buildGroupedReport(results).working
const pdf = (results: Results, locale = 'en') => {
  const request = new IncomingMessage(new Socket())
  request.headers.cookie = 'i18n_detected=' + locale
  return generateWorkingReportHTML(createEvent(request, new ServerResponse(request)), buildGroupedReport(results))
}
const finding = (results: Results, type: string) => buildGroupedReport(results).findings.find(item => item.issueType === type)!
function review(results: Results, type: string, samples: number[], change: Partial<FindingReview> = {}) {
  const evaluation = results.evidence.evaluation!
  const value = createFindingReview('review-' + (evaluation.findingReviews?.length ?? 0), { status: 'confirmed', rationale: 'The button has no name', reviewer: 'Evaluator', environment: 'Firefox with NVDA', methods: ['assistive-technology'], ...change }, finding(results, type), samples.map(index => evaluation.samples[index]!.id), evaluation, results.evidence.runs)
  evaluation.findingReviews = [...(evaluation.findingReviews ?? []), value]
}
function repair(results: Results, types: string[], title = 'Name the header button') {
  const evaluation = results.evidence.evaluation!
  const id = 'repair-' + (evaluation.repairs?.length ?? 0)
  evaluation.repairs = normalizeRepairs([...(evaluation.repairs ?? []), { schemaVersion: 1, id, repairId: id, title, recommendation: 'Give the control a name', retest: 'Listen to it', reviewer: 'Evaluator', recordedAt: '2026-10-24T13:00:00Z', withdrawn: false, occurrences: repairOccurrences(buildGroupedReport(results).findings.filter(item => types.includes(item.issueType))) }])
}
function problem(results: Results, statuses: ManualProblemStatus[], change: Partial<ManualProblem> = {}) {
  const evaluation = results.evidence.evaluation!
  const value = createManualProblem('problem-' + (evaluation.manualProblems?.length ?? 0), { title: 'Focus jumps to the footer', description: 'After closing the menu, focus moves to the footer', location: 'Main menu', impact: 'Keyboard users lose their place', recommendation: 'Return focus to the menu button', retest: 'Close the menu with Escape', criteria: ['2.4.3'], reviewer: 'Evaluator', environment: 'Firefox', methods: ['keyboard'], ...change }, Object.fromEntries(statuses.map((status, index) => [evaluation.samples[index]!.id, status])), evaluation, evaluation.manualProblems?.find(item => item.problemId === change.problemId))
  evaluation.manualProblems = [...(evaluation.manualProblems ?? []), value]
  return value
}

describe('working report contents', () => {
  it('says what Pa11y does not record and which engine versions are unknown, in every report', () => {
    const results = sharedFindingReviewFixture()
    const [axe] = results.evidence.runs
    results.evidence.runs = results.evidence.runs.map(run => ({ ...run, engineVersion: run.engineVersion ?? '1.0.0' }))
    results.evidence.runs.push({ ...structuredClone(axe!), id: 'old-run', tool: 'pa11y', runner: 'htmlcs', engine: 'htmlcs', engineVersion: undefined })
    const report = buildGroupedReport(results)
    expect(report.engineLimits).toMatchObject({ problemsOnly: expect.arrayContaining(['Pa11y / HTMLCS']), unknownVersion: { engines: ['Pa11y / HTMLCS'], runs: 1 } })
    const request = new IncomingMessage(new Socket())
    const complete = generateGroupedReportHTML(createEvent(request, new ServerResponse(request)), report)
    for (const html of [pdf(results), complete]) {
      expect(html).toContain('Pa11y records only problems and open questions')
      expect(html).toContain('Older scans without an engine version: 1 (Pa11y / HTMLCS)')
      expect(html).toContain('(version not recorded)')
    }
    expect(generateCSVContent(prepareExportData(results))).toContain('engineLimits')
    // Scans that recorded everything need no such note.
    expect(engineLimits([{ ...axe!, tool: 'axe', engine: 'axe', engineVersion: '4.11.4' }])).toEqual({ problemsOnly: [], unknownVersion: { engines: [], runs: 0 } })
    results.evidence.runs.pop()
    expect(pdf(results)).not.toContain('without an engine version')
  })
  it('lists a confirmed problem once with its places, impact, repair and retest', () => {
    const results = sharedFindingReviewFixture()
    review(results, 'axe:button-name', [0, 1], { impact: 'Screen reader users cannot tell what it does', priority: 'high' })
    repair(results, ['axe:button-name'])
    const report = working(results)
    expect(report.confirmed).toHaveLength(1)
    expect(report.confirmed[0]).toMatchObject({ ref: 'P1', title: 'Name the header button', toolTitle: finding(results, 'axe:button-name').title, priority: 'high', impacts: ['Screen reader users cannot tell what it does'], recommendations: [{ text: 'Give the control a name', retest: 'Listen to it' }], cause: { kind: 'component', reference: 'Site header' } })
    expect(report.confirmed[0]!.places).toEqual([{ sample: 'S01', status: 'confirmed', occurrences: 1 }, { sample: 'S02', status: 'confirmed', occurrences: 1 }])
    // The first sample was recorded as passed, so the decision and the problem disagree.
    expect(report.confirmed[0]!.undecided).toEqual([{ criterionId: '4.1.2', samples: ['S01'] }])
    expect(report.detected.some(item => item.issueType === 'axe:button-name')).toBe(false)
  })
  it('never drops a confirmed problem, whatever its priority or the number of problems', () => {
    const results = sharedFindingReviewFixture()
    review(results, 'axe:button-name', [0], { priority: 'low' })
    for (let index = 0; index < 60; index++) problem(results, ['confirmed'], { title: 'Problem ' + index, ...(index % 2 && { priority: 'medium' as const }) })
    const report = working(results)
    expect(report.confirmed).toHaveLength(61)
    expect(report.confirmed.at(-1)).toMatchObject({ ref: 'P61', priority: 'low', origin: 'finding' })
    const html = pdf(results)
    for (const item of report.confirmed) expect(html).toContain('id="wr-' + item.ref + '"')
    expect(report.omitted.findings).toBe(buildGroupedReport(results).findings.length)
  })
  it('keeps different conclusions for different samples visible', () => {
    const results = sharedFindingReviewFixture()
    review(results, 'axe:button-name', [0], { status: 'confirmed' })
    expect(working(results).confirmed[0]!.places.map(place => place.status)).toEqual(['confirmed', 'awaiting'])
    expect(working(results).detected.find(item => item.issueType === 'axe:button-name')).toMatchObject({ findings: 1, occurrences: 1, samples: ['S02'] })
    review(results, 'axe:button-name', [0], { status: 'fixed', rationale: 'Retested' })
    expect(working(results).confirmed).toEqual([])
    expect(working(results).fixed).toMatchObject([{ samples: ['S01'] }])
    review(results, 'axe:button-name', [1], { status: 'rejected' })
    expect(working(results).omitted.rejected).toBe(1)
  })
  it('writes a shared recommendation once and keeps advice for unreviewed results', () => {
    const results = sharedFindingReviewFixture()
    review(results, 'axe:button-name', [0, 1])
    problem(results, ['confirmed'], { priority: 'high', recommendation: '', retest: '' })
    repair(results, ['axe:button-name', 'axe:image-alt'], 'Name everything')
    const report = working(results)
    expect(report.confirmed[1]!.recommendations).toMatchObject([{ title: 'Name everything', sharedWith: [] }])
    expect(report.otherRecommendations).toEqual([])
    results.evidence.evaluation!.findingReviews = []
    expect(working(results).otherRecommendations).toMatchObject([{ title: 'Name everything' }])
    expect(pdf(results)).toContain('Name everything')
  })
  it('lists earlier problems that need a retest or a new review instead of hiding them', () => {
    const results = sharedFindingReviewFixture()
    review(results, 'axe:button-name', [0, 1])
    const { evidence } = results
    const firstRuns = new Set(evidence.runs.filter(run => run.sampleId === evidence.evaluation!.samples[0]!.id).map(run => run.id))
    evidence.observations = evidence.observations.filter(item => item.ruleId !== 'button-name' || firstRuns.has(item.runId)).map(item => ({ ...item, id: 'new-' + item.id, runId: 'new-' + item.runId }))
    evidence.runs = evidence.runs.map(run => ({ ...run, id: 'new-' + run.id }))
    evidence.grouping = groupScanEvidence(evidence)
    const report = working(results)
    expect(report.confirmed).toEqual([])
    expect(report.renew).toMatchObject([{ samples: ['S01'] }])
    expect(report.retests).toMatchObject([{ samples: ['S02'] }])
    expect(report.actions.map(item => item.code)).toEqual(expect.arrayContaining(['retest', 'renew']))
  })
  it('points out a criterion assessed as failed that no problem explains', () => {
    const results = completeReviewFixture() as Results
    expect(working(results).unexplained).toMatchObject([{ criterionId: '1.1.1', samples: ['S02'], justifications: ['Evaluator checked this criterion in the captured state'] }])
    problem(results, ['fixed', 'confirmed'], { criteria: ['1.1.1'] })
    expect(working(results).unexplained).toEqual([])
  })
  it('summarizes prompts and the criterion matrix and says what was left out', () => {
    const results = sharedFindingReviewFixture()
    const report = buildGroupedReport(results)
    const html = pdf(results)
    const prompts = report.findings.filter(item => item.interpretation.evidence === 'manual-prompt')
    for (const item of prompts) expect(html).not.toContain(item.id)
    expect(html).toContain('It is not the complete evidence')
    expect(html).toContain('(' + report.counts.criteria!.pairs + ')')
    expect(report.working.criteria.length + report.working.untested.length).toBe(report.evaluationReview!.criteria.length)
    expect(html.slice(html.indexOf('<main>'))).not.toMatch(/\d\s*%/)
  })
})

describe('problems recorded by an evaluator', () => {
  it('works without any scan and stays separate from criterion decisions', () => {
    const evaluation = newEvaluation()
    evaluation.targetStandard = 'WCAG22AA'
    evaluation.samples = [newEvaluationSample('https://example.test/start')]
    const results = emptyEvaluationReport(evaluation) as Results
    expect(pdf(results)).toContain('No confirmed problems have been recorded')
    problem(results, ['confirmed'])
    const report = buildGroupedReport(results)
    expect(report.working.confirmed).toMatchObject([{ ref: 'P1', origin: 'evaluator', impacts: ['Keyboard users lose their place'], undecided: [{ criterionId: '2.4.3', samples: ['S01'] }] }])
    expect(report.counts.manualProblems.confirmed).toEqual({ problems: 1, samples: 1 })
    expect(report.counts.criteria!.outcomes.failed).toBe(0)
    expect(pdf(results)).toContain('No automated scans')
  })
  it('closes only the samples that were retested', () => {
    const results = sharedFindingReviewFixture()
    problem(results, ['confirmed', 'confirmed'])
    problem(results, ['fixed', 'confirmed'], { problemId: 'problem-0' })
    expect(buildGroupedReport(results).manualProblems).toMatchObject([{ versions: 2 }])
    expect(working(results).confirmed[0]!.places.map(place => place.status)).toEqual(['fixed', 'confirmed'])
    problem(results, ['fixed', 'fixed'], { problemId: 'problem-0' })
    expect([working(results).confirmed.length, working(results).fixed.length]).toEqual([0, 1])
    results.evidence.evaluation!.manualProblems!.push({ ...results.evidence.evaluation!.manualProblems!.at(-1)!, id: 'withdrawn', withdrawn: true })
    expect(working(results).fixed).toEqual([])
  })
  it('flags a changed sample but keeps the problem, and ignores a mere rescan', () => {
    const results = sharedFindingReviewFixture()
    problem(results, ['confirmed', 'unresolved'])
    results.evidence.runs = results.evidence.runs.map(run => ({ ...run, startedAt: '2026-11-01T00:00:00Z' }))
    expect(working(results).confirmed[0]!.stale).toEqual([])
    results.evidence.evaluation!.samples[0]!.state.description = 'Menu open'
    expect(working(results).confirmed[0]!.stale).toEqual(['S01'])
  })
  it('requires a tested environment and valid references', () => {
    const results = sharedFindingReviewFixture()
    expect(() => problem(results, ['confirmed'], { methods: [] })).toThrow('method')
    expect(() => problem(results, ['unresolved'], { methods: [], environment: '' })).not.toThrow()
    expect(() => problem(results, [])).toThrow('sample')
    expect(() => problem(results, ['confirmed'], { title: ' ' })).toThrow('title')
    expect(() => problem(results, ['confirmed'], { criteria: ['9.9.9'] })).toThrow('criteria')
    expect(normalizeManualProblems(undefined)).toEqual([])
  })
  it('survives saving, backup and reopening together with user impact', () => {
    const workspace = savedFixture()
    const results = workspace.report! as Results
    problem(results, ['confirmed'])
    review(results, 'axe:button-name', [0], { impact: 'Nobody can tell' })
    workspace.manualProblems = results.evidence.evaluation!.manualProblems
    workspace.findingReviews = results.evidence.evaluation!.findingReviews
    const restored = parseSavedEvaluation(serializeSavedEvaluation(validateSavedEvaluation(workspace)).text)
    expect(restored.manualProblems).toEqual(workspace.manualProblems)
    expect(working(restored.report! as Results)).toEqual(working(results))
    workspace.manualProblems = [{ ...workspace.manualProblems![0]!, places: [] }]
    expect(() => validateSavedEvaluation(workspace)).toThrow('problem')
  })
  it('records a problem through the form', async () => {
    const results = sharedFindingReviewFixture()
    const wrapper = mount(ManualProblemPanel, { props: { report: buildGroupedReport(results), busy: false, disabled: false, defaults: { reviewer: '', environment: '' } }, global })
    const field = (key: string) => wrapper.get('[data-problem-field="' + key + '"]')
    await field('title').setValue('No visible focus')
    expect(wrapper.emitted('pending')!.at(-1)).toEqual([true])
    await wrapper.get('[data-record-problem]').trigger('click')
    expect(wrapper.get('[role=alert]').text()).toContain('at least one sample')
    await field('description').setValue('Links show no focus outline')
    await field('reviewer').setValue('Evaluator')
    const select = wrapper.findAll('[data-problem-sample]')[1]!
    // A new problem cannot start as fixed.
    expect(select.text()).not.toContain('Fixed and retested')
    await select.setValue('confirmed')
    await wrapper.get('[data-record-problem]').trigger('click')
    expect(wrapper.get('[role=alert]').text()).toContain('testing environment')
    await field('environment').setValue('Firefox')
    await wrapper.get('input[value=keyboard]').setValue(true)
    await wrapper.get('[data-record-problem]').trigger('click')
    const value = wrapper.emitted('problem')![0]![0] as ManualProblem
    expect(value.places).toMatchObject([{ sampleId: results.evidence.evaluation!.samples[1]!.id, status: 'confirmed' }])
    expect(wrapper.emitted('pending')!.at(-1)).toEqual([false])
    wrapper.unmount()
  })
})

describe('working report formats', () => {
  const reviewed = () => {
    const results = sharedFindingReviewFixture()
    review(results, 'axe:button-name', [0, 1], { impact: 'Nobody can tell what it does' })
    problem(results, ['unresolved'])
    return results
  }
  it('uses the same problems, references and counts in the interface, PDF, JSON and CSV', () => {
    const results = reviewed()
    const data = prepareExportData(results)
    const json = JSON.parse(JSON.stringify(data.report))
    const wrapper = mount(WorkingReport, { props: { results }, global })
    const html = document.createElement('div')
    html.innerHTML = pdf(results)
    const problems = (root: Element) => [...root.querySelectorAll('.wr-problem')].map(item => [...item.querySelectorAll('h2, h3, h4, dt, dd')].map(node => node.textContent!.replace(/Show evidence.*$/, '').trim()))
    expect(problems(wrapper.element)).toEqual(problems(html))
    expect(wrapper.get('.wr-numbers').text()).toBe(html.querySelector('.wr-numbers')!.textContent)
    const rows = (parse(generateCSVContent(data), { columns: true }) as Record<string, string>[]).filter(row => row['Record type'] === 'report-problem')
    expect(rows.map(row => [JSON.parse(row.Details!).reference, row.Title, row.Outcome])).toEqual([...json.working.confirmed, ...json.working.unresolved].map((item: { ref: string, title: string }) => [item.ref, item.title, item.ref.startsWith('P') ? 'confirmed' : 'unresolved']))
    expect(json.working.confirmed).toHaveLength(json.counts.reviews.confirmed.findings + json.counts.manualProblems.confirmed.problems)
    wrapper.unmount()
  })
  it('puts evaluator problems and impact into the complete evidence too', () => {
    const request = new IncomingMessage(new Socket())
    const html = generateGroupedReportHTML(createEvent(request, new ServerResponse(request)), buildGroupedReport(reviewed()))
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('Focus jumps to the footer')
    expect(html).toContain('Nobody can tell what it does')
  })
  it.each([['en', 'Confirmed problems'], ['nl', 'Bevestigde problemen'], ['pl', 'Potwierdzone problemy']])('has a language, one main heading and no skipped levels (%s)', (locale, label) => {
    const html = pdf(reviewed(), locale)
    expect(html).toContain('<html lang="' + locale + '">')
    expect(html).toContain(label)
    const levels = [...html.matchAll(/<h(\d)/g)].map(match => Number(match[1]))
    expect(levels.filter(level => level === 1)).toHaveLength(1)
    for (const [index, level] of levels.entries()) if (index) expect(level - levels[index - 1]!).toBeLessThanOrEqual(1)
    // Every internal link leads somewhere.
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain('id="' + id + '"')
    expect(html).not.toMatch(/>(?:report|problem|finding|count|wf|manual|planning)_[\w-]+/)
    expect(html).not.toMatch(/\{\w+\}/)
  })
  it('escapes captured and entered text', () => {
    const results = sharedFindingReviewFixture()
    const attack = '<img src=x onerror="alert(1)">'
    results.evidence.evaluation!.name = attack
    results.evidence.evaluation!.samples[0]!.url = 'javascript:alert(1)'
    results.evidence.evaluation!.samples[0]!.name = attack
    problem(results, ['confirmed', 'confirmed'], { title: attack, description: attack, location: attack, impact: attack, recommendation: attack, retest: attack, reviewer: attack, environment: attack })
    const html = pdf(results)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('href="javascript:')
  })
  it('shows long text and unusual addresses without losing anything', () => {
    const results = sharedFindingReviewFixture()
    const long = 'Bardzo długi opis żółtej łodzi '.repeat(300).trim()
    problem(results, ['confirmed'], { description: long })
    expect(pdf(results)).toContain(long)
  })
  it('opens the complete evidence of one finding from the report', async () => {
    const results = reviewed()
    const report = mount(WorkingReport, { props: { results }, global })
    await report.get('[data-show-finding]').trigger('click')
    const findingId = report.emitted('inspect')![0]![0] as string
    expect(findingId).toBe(finding(results, 'axe:button-name').id)
    const detail = mount(GroupedAccessibility, { props: { results, busy: false, inspect: null }, global: { ...global, components: { ReportGroupedFindingCard: (await import('../app/components/Report/GroupedFindingCard.vue')).default } } })
    await detail.setProps({ inspect: { findingId } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(detail.findAll('[data-finding-id]').map(item => item.attributes('data-finding-id'))).toEqual([findingId])
    await detail.get('[data-only-finding] button').trigger('click')
    expect(detail.findAll('[data-finding-id]').length).toBeGreaterThan(1)
    report.unmount()
    detail.unmount()
  })
  it('summarizes a quick scan without claiming a review', () => {
    const html = pdf(reportFixture() as unknown as Results)
    expect(html).toContain('nobody has reviewed these results')
    expect(html).not.toContain('Confirmed problems')
  })
  it('offers the short report first and names the files differently', async () => {
    const wrapper = mount(ExportReportSection, { global })
    await wrapper.get('[data-generate-pdf]').trigger('click')
    await wrapper.get('input[value=complete]').setValue(true)
    await wrapper.get('[data-generate-pdf]').trigger('click')
    expect(wrapper.emitted('generatePdf')).toEqual([['working'], ['complete']])
    expect([generateFilename('pdf', '2026-10-24T12:00:00Z', 'working'), generateFilename('pdf', '2026-10-24T12:00:00Z', 'complete')]).toEqual(['accessibility-working-report-2026-10-24.pdf', 'accessibility-complete-evidence-2026-10-24.pdf'])
    wrapper.unmount()
  })
  it('shortens runs of sample references', () => {
    expect(sampleRanges(['S01', 'S02', 'S03', 'S05', 'S06', 'Removed page'])).toBe('S01–S03, S05, S06, Removed page')
  })
  it('has every new text in all three languages with the same placeholders', () => {
    const marks = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort()
    for (const [key, text] of Object.entries(en as Record<string, string>).filter(([key]) => /^(report|problem|export)_|^finding_impact|^count_manual/.test(key))) {
      for (const locale of [nl, pl] as Record<string, string>[]) expect([key, marks(locale[key] ?? '')]).toEqual([key, marks(text)])
    }
  })
})

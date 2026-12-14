// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { parse } from 'csv-parse/sync'
import { createEvent } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import GroupedAccessibility from '../app/components/Report/GroupedAccessibility.vue'
import GroupedFindingCard from '../app/components/Report/GroupedFindingCard.vue'
import { generateCSVContent, prepareExportData } from '../app/utils/exportReport'
import { groupScanEvidence } from '../server/services/findingGroupingService'
import { reviewGrouping } from '../server/services/groupingReviewService'
import { PA11Y_ENGINE_VERSIONS } from '../server/services/scanEvidenceService'
import { generateGroupedReportHTML } from '../server/utils/pdf/groupedReportTemplate'
import type { FindingReview } from '../shared/types/findingReview'
import type { RepairRecommendation } from '../shared/types/repair'
import type { EngineRun, FindingGroupingDecision, ScanObservation } from '../shared/types/scanEvidence'
import { createFindingReview } from '../shared/utils/findingReviews'
import { normalizeRepairs, repairOccurrences } from '../shared/utils/repairs'
import { buildGroupedReport } from '../shared/utils/reportPresentation'
import { RULE_EQUIVALENCES } from '../shared/utils/ruleEquivalence'
import { parseSavedEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '../shared/utils/savedEvaluation'
import { savedFixture } from './fixtures/savedEvaluation'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import pl from '../i18n/locales/pl.json'
import { sharedFindingReviewFixture } from './fixtures/evaluationReview'
import { openDetails } from './fixtures/openDetails'
import { axeNode, axeRule, pa11yIssue, runContext } from './fixtures/scanResults'

type Results = ReturnType<typeof sharedFindingReviewFixture>
const t = (key: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [name, value]) => text.replace('{' + name + '}', String(value)), (en as Record<string, string>)[key] ?? key)

function contrast(change: { ratio?: string, axeOutcome?: 'violation' | 'incomplete', element?: string, fingerprint?: string, version?: string } = {}) {
  const run = (id: string, value: Partial<EngineRun>): EngineRun => ({ id, sampleId: 'sample', stateId: 'state', tool: 'axe', engine: 'axe', engineVersion: '4.11.4', status: 'completed', startedAt: runContext.startedAt, completedAt: runContext.completedAt, requestedUrl: runContext.url, resolvedUrl: runContext.url, standard: 'WCAG22AA', configuration: {}, capture: { documentId: 'document', fingerprint: 'same', stable: true }, ...value })
  const element = (id: string): ScanObservation['element'] => ({ documentId: 'document', locator: { kind: 'css-selector', selector: '#' + id }, identity: { documentId: 'document', elementId: id, signature: id } })
  const { nodes: _nodes, ...rule } = axeRule({ id: 'color-contrast', tags: ['wcag143'] })
  const node = { ...axeNode(), any: [{ id: 'color-contrast', impact: 'serious', message: '', data: { fgColor: '#ff4d2e', bgColor: '#fbf9f4', contrastRatio: 3.14, expectedContrastRatio: '4.5:1' } }] }
  const ruleId = 'WCAG2AA.Principle1.Guideline1_4.1_4_3.G18.Fail'
  return {
    runs: [run('axe', {}), run('htmlcs', { tool: 'pa11y', engine: 'htmlcs', runner: 'htmlcs', engineVersion: 'version' in change ? change.version : '2.6.0', capture: { documentId: 'document', fingerprint: change.fingerprint ?? 'same', stable: true } })],
    observations: [
      { id: 'one', runId: 'axe', ruleId: 'color-contrast', outcome: change.axeOutcome ?? 'violation', title: 'Contrast', tags: ['wcag143'], element: element('link'), evidence: { kind: 'axe', rule, node } },
      { id: 'two', runId: 'htmlcs', ruleId, outcome: 'violation', title: 'Contrast', tags: [], element: element(change.element ?? 'link'), evidence: { kind: 'pa11y', issue: pa11yIssue({ code: ruleId, runner: 'htmlcs', message: 'Expected a contrast ratio of at least 4.5:1, but text in this element has a contrast ratio of ' + (change.ratio ?? '3.15') + ':1.' }) } },
    ] as ScanObservation[],
  }
}

describe('verified rule matches', () => {
  it('joins the same measured contrast failure once and keeps both original observations', () => {
    const grouped = groupScanEvidence(contrast())
    expect(grouped.occurrences).toHaveLength(1)
    expect(grouped.occurrences[0]).toMatchObject({ issueType: 'axe:color-contrast', observationIds: ['one', 'two'], equivalences: ['contrast-measurement'] })
    expect(grouped.summary.rawObservations).toBe(2)
  })
  it.each([
    ['another measured ratio', { ratio: '3.4' }],
    ['another element', { element: 'other' }],
    ['another page state', { fingerprint: 'changed' }],
    ['an unrecorded engine version', { version: undefined }],
    ['an unchecked engine version', { version: '3.0.0' }],
    ['an engine that could not decide', { axeOutcome: 'incomplete' as const }],
  ])('keeps results separate for %s', (_label, change) => {
    const grouped = groupScanEvidence(contrast(change))
    expect(grouped.findings.map(item => item.issueType).sort()).toEqual(['axe:color-contrast', 'htmlcs:WCAG2AA.Principle1.Guideline1_4.1_4_3.G18.Fail'])
    expect(grouped.occurrences.some(item => item.equivalences)).toBe(false)
  })
  it('covers the installed engine versions, so an upgrade needs a new check', () => {
    for (const { versions, reason } of RULE_EQUIVALENCES) {
      expect(versions.axe).toContain(PA11Y_ENGINE_VERSIONS.axe)
      expect(versions.htmlcs).toContain(PA11Y_ENGINE_VERSIONS.htmlcs)
      expect(reason.length).toBeGreaterThan(40)
    }
  })
})

const decide = (results: Results, value: Partial<FindingGroupingDecision>) => {
  results.evidence.grouping = reviewGrouping({ evidence: results.evidence, decision: { id: 'decision-' + results.evidence.grouping!.decisions.length, action: 'combine', occurrenceIds: [], reviewer: 'Evaluator', timestamp: runContext.completedAt, reason: 'Checked the source', cause: { kind: 'component', reference: 'Photo card' }, ...value } })
}
const occurrencesOf = (results: Results, type: string) => results.evidence.grouping!.occurrences.filter(item => item.issueType === type).map(item => item.id)

describe('recorded causes', () => {
  it('requires a cause for new combinations but still reads older decisions without one', () => {
    const results = sharedFindingReviewFixture()
    const ids = occurrencesOf(results, 'axe:image-alt')
    expect(() => decide(results, { occurrenceIds: ids, cause: undefined })).toThrow('recorded cause')
    expect(() => decide(results, { occurrenceIds: ids, cause: { kind: 'component', reference: ' ' } })).toThrow('Invalid')
    expect(() => decide(results, { occurrenceIds: ids, cause: { kind: 'same-element', reference: 'Photo' } })).toThrow('different samples')
    const old = { ...results.evidence.grouping!.decisions[0]!, cause: undefined }
    expect(groupScanEvidence(results.evidence, [old]).findings.some(item => item.occurrenceIds.length === 2)).toBe(true)
    decide(results, { occurrenceIds: ids })
    const finding = buildGroupedReport(results).findings.find(item => item.issueType === 'axe:image-alt')!
    expect(finding.combined).toMatchObject({ cause: { kind: 'component', reference: 'Photo card' } })
  })
  it('restores the earlier findings and evidence when a combination is undone', () => {
    const results = sharedFindingReviewFixture()
    const evidence = JSON.stringify(results.evidence.observations)
    const before = buildGroupedReport(results)
    const ids = occurrencesOf(results, 'axe:image-alt')
    decide(results, { occurrenceIds: ids })
    expect(buildGroupedReport(results).findings).toHaveLength(before.findings.length - 1)
    decide(results, { action: 'separate', occurrenceIds: ids, cause: undefined })
    const after = buildGroupedReport(results)
    expect(after.findings.map(item => item.id).sort()).toEqual(before.findings.map(item => item.id).sort())
    expect(after.findings.filter(item => item.issueType === 'axe:image-alt').some(item => item.combined)).toBe(false)
    expect(JSON.stringify(results.evidence.observations)).toBe(evidence)
    expect(after.decisions).toHaveLength(3)
  })
  it('offers one suggestion per possible problem and none for decided ones', () => {
    const results = sharedFindingReviewFixture()
    const suggestion = () => buildGroupedReport(results).candidates.filter(item => item.issueType === 'axe:image-alt')
    expect(suggestion()).toMatchObject([{ reason: 'possible-shared-problem', canCombine: true }])
    expect(suggestion()[0]!.sampleIds).toHaveLength(2)
    expect(buildGroupedReport(results).candidates.some(item => item.issueType === 'axe:button-name')).toBe(false)
    decide(results, { action: 'separate', occurrenceIds: occurrencesOf(results, 'axe:image-alt'), cause: undefined })
    expect(suggestion()).toEqual([])
  })
  it('suggests places with the same text colour without combining them', () => {
    const results = sharedFindingReviewFixture()
    const items = results.evidence.observations.filter(item => item.ruleId === 'image-alt')
    for (const [index, item] of items.entries()) {
      item.ruleId = 'color-contrast'
      item.element = { ...item.element!, locator: { kind: 'css-selector', selector: '#text-' + index } }
      if (item.evidence.kind === 'axe') item.evidence.node!.any = [{ id: 'color-contrast', impact: 'serious', message: '', data: { fgColor: '#ff4d2e', bgColor: '#ffffff', contrastRatio: 3.2, expectedContrastRatio: '4.5:1' } }]
      item.outcome = 'violation'
    }
    results.evidence.grouping = groupScanEvidence(results.evidence)
    const report = buildGroupedReport(results)
    expect(report.candidates.find(item => item.reason === 'same-text-colour')).toMatchObject({ shared: '#ff4d2e', canCombine: true })
    expect(report.findings.filter(item => item.issueType === 'axe:color-contrast' && item.outcome === 'violation').length).toBe(2)
  })
})

function addRepair(results: Results, types: string[], change: Partial<RepairRecommendation> = {}) {
  const evaluation = results.evidence.evaluation!
  const id = 'repair-' + (evaluation.repairs?.length ?? 0)
  const findings = buildGroupedReport(results).findings.filter(item => types.includes(item.issueType))
  evaluation.repairs = normalizeRepairs([...(evaluation.repairs ?? []), { schemaVersion: 1, id, repairId: id, title: 'Name header controls', recommendation: 'Give the shared header controls names', retest: 'Check with a screen reader', reviewer: 'Evaluator', recordedAt: runContext.completedAt, withdrawn: false, occurrences: repairOccurrences(findings), ...change }])
}
function addReview(results: Results, samples: number[], change: Partial<FindingReview> = {}) {
  const report = buildGroupedReport(results)
  const evaluation = results.evidence.evaluation!
  const target = report.retests[0] ?? report.findings.find(item => item.issueType === 'axe:button-name')!
  const value = createFindingReview('review-' + (evaluation.findingReviews?.length ?? 0), { status: 'confirmed', rationale: 'Checked', reviewer: 'Evaluator', environment: 'Firefox', methods: ['keyboard'], ...change }, target, samples.map(index => evaluation.samples[index]!.id), report.evaluation!, report.runs)
  evaluation.findingReviews = [...(evaluation.findingReviews ?? []), value]
}
// New IDs for everything, as after a rescan; `keep` decides which tool results are still reported.
function rescan(results: Results, keep: (item: ScanObservation, sample: number) => boolean) {
  const { runs, evaluation } = results.evidence
  const sampleOf = new Map(runs.map(run => [run.id, evaluation!.samples.findIndex(sample => sample.id === run.sampleId)]))
  results.evidence.observations = results.evidence.observations.filter(item => keep(item, sampleOf.get(item.runId)!)).map(item => ({ ...item, id: 'new-' + item.id, runId: 'new-' + item.runId }))
  results.evidence.runs = runs.map(run => ({ ...run, id: 'new-' + run.id }))
  results.evidence.grouping = groupScanEvidence(results.evidence)
}
const notButton = (item: ScanObservation) => item.ruleId !== 'button-name'

describe('repair recommendations', () => {
  it('refers to findings of different types without merging them', () => {
    const results = sharedFindingReviewFixture()
    const before = buildGroupedReport(results)
    addRepair(results, ['axe:button-name', 'axe:image-alt'])
    const after = buildGroupedReport(results)
    expect(after.repairs).toHaveLength(1)
    expect(after.repairs[0]!.findingIds).toHaveLength(3)
    expect(after.findings).toEqual(before.findings)
    expect(after.counts).toEqual(before.counts)
  })
  it('follows places after a rescan and keeps the ones no longer reported', () => {
    const results = sharedFindingReviewFixture()
    addRepair(results, ['axe:button-name'])
    rescan(results, (item, sample) => notButton(item) || sample === 1)
    const report = buildGroupedReport(results)
    expect(report.repairs[0]).toMatchObject({ missing: 1, versions: 1 })
    expect(report.repairs[0]!.findingIds).toEqual([report.findings.find(item => item.issueType === 'axe:button-name')!.id])
  })
  it('keeps recommendations and causes in saved work and backups', () => {
    const workspace = savedFixture()
    const results = sharedFindingReviewFixture()
    workspace.report = results
    decide(results, { occurrenceIds: occurrencesOf(results, 'axe:image-alt') })
    addRepair(results, ['axe:button-name', 'axe:image-alt'])
    workspace.repairs = results.evidence.evaluation!.repairs
    const restored = parseSavedEvaluation(serializeSavedEvaluation(validateSavedEvaluation(workspace)).text)
    expect(restored.repairs).toEqual(workspace.repairs)
    expect(buildGroupedReport(restored.report!).repairs).toEqual(buildGroupedReport(results).repairs)
    expect(restored.report!.evidence.grouping!.decisions.at(-1)!.cause).toEqual({ kind: 'component', reference: 'Photo card' })
    workspace.repairs = [{ ...workspace.repairs![0]!, occurrences: [] }]
    expect(() => validateSavedEvaluation(workspace)).toThrow('repair')
  })
  it('applies only the latest version and hides a withdrawn one', () => {
    const results = sharedFindingReviewFixture()
    addRepair(results, ['axe:button-name'])
    addRepair(results, ['axe:image-alt'], { repairId: 'repair-0', title: 'Describe photos' })
    expect(buildGroupedReport(results).repairs).toMatchObject([{ title: 'Describe photos', versions: 2 }])
    addRepair(results, ['axe:image-alt'], { repairId: 'repair-0', withdrawn: true })
    expect(buildGroupedReport(results).repairs).toEqual([])
    expect(() => addRepair(results, ['missing'])).toThrow('Invalid')
    expect(() => addRepair(results, ['axe:image-alt'], { reviewer: ' ' })).toThrow('reviewer')
  })
})

describe('retests', () => {
  it('keeps a confirmed problem open when tools stop reporting it, and closes only the retested sample', () => {
    const results = sharedFindingReviewFixture()
    addReview(results, [0, 1])
    rescan(results, notButton)
    let report = buildGroupedReport(results)
    expect(report.findings.some(item => item.issueType === 'axe:button-name')).toBe(false)
    expect(report.retests).toMatchObject([{ issueType: 'axe:button-name', open: 2 }])
    expect(report.counts.reviews.retest).toMatchObject({ findings: 1, occurrences: 2 })
    addReview(results, [0], { status: 'fixed' })
    report = buildGroupedReport(results)
    expect(report.retests).toHaveLength(1)
    expect(report.retests[0]!.open).toBe(1)
    expect(report.retests[0]!.occurrences.map(item => item.reviewStatus).sort()).toEqual(['awaiting', 'fixed'])
    addReview(results, [1], { status: 'confirmed' })
    report = buildGroupedReport(results)
    // A problem confirmed by hand still counts although no tool reports it.
    expect(report.counts.reviews.confirmed).toMatchObject({ findings: 1, samples: 1 })
    expect(report.counts.reviews.fixed).toMatchObject({ findings: 1, samples: 1 })
    expect(report.counts.reviews.retest.findings).toBe(0)
  })
  it('opens a fixed problem again when a new scan still reports it', () => {
    const results = sharedFindingReviewFixture()
    addReview(results, [0, 1])
    addReview(results, [0, 1], { status: 'fixed' })
    expect(buildGroupedReport(results).counts.reviews.fixed.samples).toBe(2)
    rescan(results, () => true)
    const report = buildGroupedReport(results)
    expect(report.counts.reviews.fixed.samples).toBe(0)
    expect(report.counts.reviews.outdated.samples).toBe(2)
    expect(report.retests).toEqual([])
  })
  it('accepts a fix only for an earlier problem, with a tested environment', () => {
    const results = sharedFindingReviewFixture()
    expect(() => addReview(results, [0], { status: 'fixed' })).toThrow('earlier')
    addReview(results, [0])
    expect(() => addReview(results, [0, 1], { status: 'fixed' })).toThrow('earlier')
    expect(() => addReview(results, [0], { status: 'fixed', methods: [] })).toThrow('testing method')
    addReview(results, [0], { status: 'fixed' })
  })
})

describe('grouping exports and interface', () => {
  it('carries causes, recommendations and retests into JSON, CSV and PDF', () => {
    const results = sharedFindingReviewFixture()
    addReview(results, [0, 1])
    decide(results, { occurrenceIds: occurrencesOf(results, 'axe:image-alt'), reason: 'Checked <template>' })
    addRepair(results, ['axe:image-alt'], { title: 'Describe <photos>' })
    const { decisions } = results.evidence.grouping!
    const combined = prepareExportData(results)
    const rows = (data = combined) => parse(generateCSVContent(data), { columns: true }) as Record<string, string>[]
    const of = (type: string, data = combined) => rows(data).filter(row => row['Record type'] === type)
    expect(decisions).toHaveLength(2)
    expect(JSON.parse(of('finding').find(row => row['Issue type'] === 'axe:image-alt')!.Details!).cause).toEqual({ kind: 'component', reference: 'Photo card' })
    expect(of('repair-recommendation')).toHaveLength(1)
    const pdf = (data = combined) => generateGroupedReportHTML(createEvent(new IncomingMessage(new Socket()), new ServerResponse(new IncomingMessage(new Socket()))), data.report)
    expect(pdf()).toContain('Same component, Photo card. Checked &lt;template&gt;')
    expect(pdf()).toContain('Describe &lt;photos&gt;')
    rescan(results, notButton)
    const later = prepareExportData(results)
    expect(of('retest', later).map(row => row.Outcome)).toEqual(['retest', 'retest'])
    expect(later.report.retests).toHaveLength(1)
    expect(pdf(later)).toContain('Earlier problems the tools no longer report')
  })
  const render = (results: Results) => mount(GroupedAccessibility, { props: { results, busy: false }, global: { components: { ReportGroupedFindingCard: GroupedFindingCard }, mocks: { $t: t } } })
  it('records a recommendation for selected findings and revises it', async () => {
    const results = sharedFindingReviewFixture()
    const wrapper = render(results)
    await wrapper.findAll('article').find(item => item.text().includes('axe:button-name'))!.find('input').setValue(true)
    for (const [key, value] of [['title', 'Header'], ['recommendation', 'Name the button'], ['reviewer', 'Evaluator']]) await wrapper.get('[data-repair-field="' + key + '"]').setValue(value)
    expect(wrapper.emitted('pending')!.at(-1)).toEqual([true])
    await wrapper.get('[data-record-repair]').trigger('click')
    const repair = wrapper.emitted('repair')![0]![0] as RepairRecommendation
    expect(repair).toMatchObject({ title: 'Header', withdrawn: false })
    expect(repair.occurrences).toHaveLength(2)
    expect(wrapper.emitted('pending')!.at(-1)).toEqual([false])
    results.evidence.evaluation!.repairs = [repair]
    await wrapper.setProps({ results: { ...results } })
    await wrapper.get('[data-repair] button').trigger('click')
    await wrapper.get('[data-repair-field="reviewer"]').setValue('Evaluator')
    await wrapper.get('[data-record-repair]').trigger('click')
    const second = wrapper.emitted('repair')![1]![0] as RepairRecommendation
    expect(second.repairId).toBe(repair.repairId)
    expect(second.occurrences).toEqual(repair.occurrences)
    wrapper.unmount()
  })
  it('lists retests first and records one sample', async () => {
    const results = sharedFindingReviewFixture()
    addReview(results, [0, 1])
    rescan(results, notButton)
    const wrapper = render(results)
    expect(wrapper.get('[data-review-queue]').text()).toContain('Next task: Record a retest')
    const item = wrapper.get('[data-retest-item]')
    await openDetails(item, 'Record a retest')
    const form = item.get('[data-finding-review-form]')
    await form.get('select').setValue('fixed')
    await form.findAll('input[type=checkbox]')[0]!.setValue(true)
    await form.get('[data-review-field=rationale]').setValue('The button now has a name')
    await form.get('[data-review-field=reviewer]').setValue('Evaluator')
    await form.get('[data-review-field=environment]').setValue('Firefox')
    await form.findAll('input[type=checkbox]')[2]!.setValue(true)
    await form.get('[data-record-finding-review]').trigger('click')
    const review = wrapper.emitted('review')![0]![0] as FindingReview
    expect(review.status).toBe('fixed')
    expect(review.occurrences.map(place => place.sampleId)).toEqual([results.evidence.evaluation!.samples[0]!.id])
    wrapper.unmount()
  })
  it('has every new text in all three languages', () => {
    const keys = Object.keys(en).filter(key => /^(cause|equivalence|repair|retest|group)_/.test(key))
    for (const { id } of RULE_EQUIVALENCES) expect(keys).toContain('equivalence_' + id)
    for (const locale of [nl, pl] as Record<string, string>[]) expect(keys.filter(key => !locale[key])).toEqual([])
  })
})

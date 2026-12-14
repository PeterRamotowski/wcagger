// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { parse } from 'csv-parse/sync'
import { createEvent } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import AccessibilitySummary from '../app/components/Report/AccessibilitySummary.vue'
import GroupedAccessibility from '../app/components/Report/GroupedAccessibility.vue'
import GroupedFindingCard from '../app/components/Report/GroupedFindingCard.vue'
import { generateCSVContent, prepareExportData } from '../app/utils/exportReport'
import { generateGroupedReportHTML } from '../server/utils/pdf/groupedReportTemplate'
import { groupScanEvidence } from '../server/services/findingGroupingService'
import type { FindingReview } from '../shared/types/findingReview'
import { createFindingReview } from '../shared/utils/findingReviews'
import { automatedState } from '../shared/utils/reportCounts'
import { reviewQueue } from '../shared/utils/reviewQueue'
import { buildGroupedReport, filterReportFindings } from '../shared/utils/reportPresentation'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import pl from '../i18n/locales/pl.json'
import { sharedFindingReviewFixture } from './fixtures/evaluationReview'
import { openDetails } from './fixtures/openDetails'

// Two samples, each with a button and an image failure, plus contrast messages turned into general notices.
function fixture() {
  const results = sharedFindingReviewFixture()
  for (const item of results.evidence.observations) if (item.ruleId === 'color-contrast') item.outcome = 'notice'
  results.evidence.grouping = groupScanEvidence(results.evidence, results.evidence.grouping!.decisions)
  return results
}
type Results = ReturnType<typeof fixture>
const find = (results: Results, type: string) => buildGroupedReport(results).findings.find(item => item.issueType === type)!
function review(results: Results, type: string, samples: number[], change: Partial<FindingReview>) {
  const report = buildGroupedReport(results)
  const reviews = results.evidence.evaluation!.findingReviews ?? []
  results.evidence.evaluation!.findingReviews = [...reviews, createFindingReview('review-' + reviews.length, { status: 'confirmed', rationale: 'Examined', reviewer: 'Evaluator', environment: 'Firefox', methods: ['keyboard'], ...change }, find(results, type), samples.map(index => report.evaluation!.samples[index]!.id), report.evaluation!, report.runs)]
}
const t = (key: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [name, value]) => text.replace('{' + name + '}', String(value)), (en as Record<string, string>)[key] ?? key)
const render = (results: Results) => mount(GroupedAccessibility, { props: { results, busy: false }, global: { components: { ReportGroupedFindingCard: GroupedFindingCard }, mocks: { $t: t } } })

describe('shared report counts', () => {
  it('separates detected failures, prompts and evaluator conclusions', () => {
    const results = fixture()
    let { counts } = buildGroupedReport(results)
    expect(counts.evidence['detected-failure']).toEqual({ findings: 3, occurrences: 4, issueTypes: 2, samples: 2 })
    expect(counts.evidence['manual-prompt'].samples).toBe(2)
    expect(counts.reviews.confirmed.findings).toBe(0)
    expect(counts.reviews.awaiting).toEqual(counts.evidence['detected-failure'])
    review(results, 'axe:button-name', [0], {})
    counts = buildGroupedReport(results).counts
    // One finding can be confirmed on one sample and still await review on another.
    expect(counts.reviews.confirmed).toEqual({ findings: 1, occurrences: 1, issueTypes: 1, samples: 1 })
    expect(counts.reviews.awaiting).toMatchObject({ findings: 3, occurrences: 3 })
    const findings = buildGroupedReport(results).findings
    for (const status of ['confirmed', 'awaiting', 'rejected'] as const) expect(filterReportFindings(findings, { review: status })).toHaveLength(counts.reviews[status].findings)
  })
  it('never presents an empty or passing automated result as a criterion pass', () => {
    const { counts, evaluationReview } = buildGroupedReport(fixture())
    const criteria = counts.criteria!
    expect(criteria.pairs).toBe(criteria.criteria * criteria.samples)
    expect(Object.values(criteria.outcomes).reduce((sum, value) => sum + value)).toBe(criteria.pairs)
    expect(Object.values(criteria.automated).reduce((sum, value) => sum + value)).toBe(criteria.pairs)
    // The recorded pass conflicts with a detected failure, so it is not counted as passed.
    expect(criteria.outcomes).toMatchObject({ 'passed': 0, 'needs-review': 1, 'failed': 1 })
    const cells = evaluationReview!.criteria.flatMap(item => item.samples)
    expect(cells.filter(cell => ['no-failure-detected', 'not-applicable', 'not-checked'].includes(cell.automated)).every(cell => cell.outcome === 'not-tested')).toBe(true)
    expect([automatedState([], 3, 1), automatedState([], 0, 2), automatedState([], 0, 0), automatedState(['notice'], 0, 0), automatedState(['notice', 'violation'], 5, 0), automatedState(['incomplete'], 5, 0)]).toEqual(['no-failure-detected', 'not-applicable', 'not-checked', 'prompt-only', 'failure-detected', 'undecided'])
  })
  it('shows the same totals in the interface, JSON, CSV and PDF', () => {
    const results = fixture()
    review(results, 'axe:button-name', [0, 1], {})
    const data = prepareExportData(results)
    const { counts } = JSON.parse(JSON.stringify(data.report))
    const rows = parse(generateCSVContent(data), { columns: true }) as Record<string, string>[]
    const row = (name: string) => JSON.parse(rows.find(item => item['Record type'] === 'count' && item.Title === name)!.Details!)
    const event = createEvent(new IncomingMessage(new Socket()), new ServerResponse(new IncomingMessage(new Socket())))
    const html = generateGroupedReportHTML(event, data.report)
    const wrapper = mount(AccessibilitySummary, { props: { results }, global: { mocks: { $t: t } } })
    for (const [label, name, expected] of [
      ...Object.entries(counts.evidence).map(([key, value]) => ['finding_evidence_' + key, 'tool-results/' + key, value] as const),
      ...Object.entries(counts.reviews).map(([key, value]) => ['count_review_' + key, 'evaluator-reviews/' + key, value] as const),
    ]) {
      const values = Object.values(expected as Record<string, number>)
      expect(row(name)).toEqual(expected)
      expect(wrapper.get('[data-count-row="' + label + '"]').findAll('td').map(cell => Number(cell.text()))).toEqual(values)
      expect(html).toContain(t(label) + '</th>' + values.map(value => '<td class="number">' + value + '</td>').join(''))
    }
    expect(row('criterion-decisions')).toEqual({ pairs: counts.criteria.pairs, ...counts.criteria.outcomes })
    expect(wrapper.get('[data-count-criteria]').text()).toContain('“No failure detected” is not a pass')
    expect(wrapper.text()).not.toMatch(/\d\s*%/)
    wrapper.unmount()
  })
})

describe('review queue', () => {
  it('orders open work and drops findings once every occurrence is decided', () => {
    const results = fixture()
    expect(reviewQueue(buildGroupedReport(results).findings).map(group => [group.task, group.findings.length])).toEqual([['review-failure', 3]])
    review(results, 'axe:button-name', [0, 1], { status: 'unresolved', priority: 'high' })
    const { findings } = buildGroupedReport(results)
    expect(reviewQueue(findings).map(group => [group.task, group.findings.length])).toEqual([['review-failure', 2], ['resolve', 1]])
    expect(filterReportFindings(findings, { priority: 'high' })).toHaveLength(1)
    expect(filterReportFindings(findings, { priority: 'none' })).toHaveLength(findings.length - 1)
    expect(filterReportFindings(findings, { method: 'keyboard' })).toHaveLength(1)
    expect(filterReportFindings(findings, { method: 'assistive-technology' })).toHaveLength(0)
    review(results, 'axe:button-name', [0, 1], { status: 'rejected' })
    expect(reviewQueue(buildGroupedReport(results).findings).map(group => group.task)).toEqual(['review-failure'])
    results.evidence.evaluation!.scope.description = 'Changed scope'
    expect(reviewQueue(buildGroupedReport(results).findings)[0]).toMatchObject({ task: 'renew', findings: [{ issueType: 'axe:button-name' }] })
  })
  it('judges a selected sample by its own open work', () => {
    const results = fixture()
    review(results, 'axe:button-name', [0], {})
    const report = buildGroupedReport(results)
    const button = report.findings.find(item => item.issueType === 'axe:button-name')!
    const [first, second] = report.evaluation!.samples.map(sample => report.pages.find(page => page.id.startsWith(sample.id + ':'))!.id)
    const queued = (sample?: string) => reviewQueue(filterReportFindings(report.findings, { sample }), sample).flatMap(group => group.findings).some(item => item.id === button.id)
    expect([queued(), queued(first), queued(second)]).toEqual([true, false, true])
    const confirmed = (sample?: string) => filterReportFindings(report.findings, { review: 'confirmed', sample }).length
    expect([confirmed(), confirmed(first), confirmed(second)]).toEqual([1, 1, 0])
  })
  it('consolidates identical prompts as a checklist without merging or losing findings', () => {
    const results = fixture()
    const report = buildGroupedReport(results)
    const prompts = report.findings.filter(item => item.interpretation.evidence === 'manual-prompt')
    expect(prompts.length).toBeGreaterThan(1)
    expect(report.checklist).toHaveLength(1)
    const item = report.checklist[0]!
    expect([...item.findingIds].sort()).toEqual(prompts.map(prompt => prompt.id).sort())
    expect(item.occurrenceIds).toHaveLength(prompts.flatMap(prompt => prompt.occurrences).length)
    expect(item.openSampleIds).toHaveLength(2)
    // Deciding the related criterion on one sample settles the prompt only there.
    const assessments = results.evidence.evaluation!.manualAssessments!
    assessments.push({ ...assessments[0]!, id: 'contrast', criterionId: '1.4.3', outcome: 'passed' })
    expect(buildGroupedReport(results).checklist[0]!.openSampleIds).toEqual([assessments[1]!.sampleId])
    const rows = parse(generateCSVContent(prepareExportData(results)), { columns: true }) as Record<string, string>[]
    expect(rows.filter(row => row['Record type'] === 'checklist-item')).toHaveLength(1)
    expect(rows.filter(row => row['Record type'] === 'finding')).toHaveLength(report.findings.length)
  })
  it('starts evaluations in the queue, filters by sample and opens the prompts behind a checklist item', async () => {
    const results = fixture()
    const wrapper = render(results)
    expect(wrapper.findAll('article')).toHaveLength(3)
    expect(wrapper.findAll('[data-checklist-item]')).toHaveLength(1)
    await openDetails(wrapper.get('[data-checklist-item]'), 'Show the individual prompts')
    expect(wrapper.findAll('[data-checklist-item] article').length).toBe(buildGroupedReport(results).checklist[0]!.findingIds.length)
    const sample = wrapper.findAll('label').find(item => item.text().startsWith('Sample and state'))!.get('select')
    const page = buildGroupedReport(results).pages[0]!
    await sample.setValue(page.id)
    const button = wrapper.findAll('article').find(item => item.text().includes('axe:button-name'))!
    expect(button.text()).toContain('Occurrences: 1'.replace('Occurrences', t('group_occurrences')))
    wrapper.unmount()
  })
  it('points to untested criteria when no tool results are waiting', () => {
    const results = fixture()
    results.evidence.observations = []
    results.evidence.grouping = groupScanEvidence(results.evidence)
    const text = render(results).get('[data-review-queue]').text()
    expect(text).toContain('No tool results in this selection are waiting')
    expect(text).toMatch(/\d+ of \d+ criterion and sample pairs are not tested/)
  })
  it('has every new text in all three languages', () => {
    const keys = Object.keys(en).filter(key => /^(count|queue|checklist|automated_state)_/.test(key))
    const names = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    for (const locale of [nl, pl] as Record<string, string>[]) for (const key of keys) expect([key, names(locale[key] ?? '')]).toEqual([key, names((en as Record<string, string>)[key]!)])
  })
})

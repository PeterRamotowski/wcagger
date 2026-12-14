// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import GroupedAccessibility from '../app/components/Report/GroupedAccessibility.vue'
import GroupedFindingCard from '../app/components/Report/GroupedFindingCard.vue'
import type { AccessibilityCheckResults } from '../shared/types/accessibility'
import type { FindingReview } from '../shared/types/findingReview'
import { createFindingReview, evidenceKind, normalizeFindingReviews } from '../shared/utils/findingReviews'
import { buildGroupedReport, filterReportFindings } from '../shared/utils/reportPresentation'
import { parseSavedEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '../shared/utils/savedEvaluation'
import { generateCSVContent, prepareExportData } from '../app/utils/exportReport'
import { reviewGrouping } from '../server/services/groupingReviewService'
import { groupScanEvidence } from '../server/services/findingGroupingService'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import pl from '../i18n/locales/pl.json'
import { sharedFindingReviewFixture } from './fixtures/evaluationReview'
import { savedFixture } from './fixtures/savedEvaluation'
import { openDetails } from './fixtures/openDetails'

const draft = { status: 'confirmed' as const, rationale: 'Checked with a screen reader', reviewer: 'Evaluator', environment: 'Firefox and NVDA', methods: ['assistive-technology' as const], priority: 'high' as const }
const button = (results: AccessibilityCheckResults) => buildGroupedReport(results).findings.find(item => item.issueType === 'axe:button-name')!
function review(results: AccessibilityCheckResults, samples: number[], change: Partial<FindingReview> = {}, id = 'review-' + (results.evidence.evaluation!.findingReviews?.length ?? 0)) {
  const report = buildGroupedReport(results)
  const value = createFindingReview(id, { ...draft, ...change }, button(results), samples.map(index => report.evaluation!.samples[index]!.id), report.evaluation!, report.runs)
  results.evidence.evaluation!.findingReviews = [...(results.evidence.evaluation!.findingReviews ?? []), value]
  return value
}

describe('evaluator conclusions about tool results', () => {
  it('keeps tool outcomes, finding reviews and criterion outcomes separate', () => {
    const results = sharedFindingReviewFixture()
    const before = buildGroupedReport(results)
    expect(button(results).interpretation).toMatchObject({ evidence: 'detected-failure', status: 'awaiting', outdated: 0 })
    review(results, [0])
    const after = buildGroupedReport(results)
    expect(button(results)).toMatchObject({ outcome: 'violation', interpretation: { evidence: 'detected-failure', status: 'mixed', occurrences: { confirmed: 1, awaiting: 1 } } })
    expect(after.manual).toEqual(before.manual)
    expect(after.evaluationReview!.criteria).toEqual(before.evaluationReview!.criteria)
    review(results, [1])
    expect(button(results).interpretation.status).toBe('confirmed')
  })
  it('retains the evidence and the earlier decision when an interpretation is rejected', () => {
    const results = sharedFindingReviewFixture()
    const evidence = JSON.stringify(results.evidence.observations)
    review(results, [0, 1])
    review(results, [0, 1], { status: 'rejected', rationale: 'The button has a name in the tested browser' })
    const report = buildGroupedReport(results)
    const finding = button(results)
    expect(finding).toMatchObject({ outcome: 'violation', interpretation: { status: 'rejected', reviewIds: ['review-0', 'review-1'] } })
    expect(finding.occurrences).toHaveLength(2)
    expect(JSON.stringify(results.evidence.observations)).toBe(evidence)
    expect(report.findingReviews.map(item => item.status)).toEqual(['confirmed', 'rejected'])
    expect(filterReportFindings(report.findings, { review: 'rejected' }).map(item => item.id)).toEqual([finding.id])
    expect(report.summary).toEqual(results.evidence.grouping!.summary)
  })
  it('classifies notices as prompts and never as detected failures', () => {
    expect(['violation', 'incomplete', 'warning', 'unknown', 'notice'].map(outcome => evidenceKind(outcome as 'notice'))).toEqual(['detected-failure', 'undecided-check', 'undecided-check', 'undecided-check', 'manual-prompt'])
  })
  it('flags a review when the scope or tested state changes, only for the affected sample', () => {
    const results = sharedFindingReviewFixture()
    review(results, [0, 1])
    results.evidence.evaluation!.samples[0]!.state.description = 'Menu open'
    expect(button(results).interpretation).toMatchObject({ status: 'mixed', outdated: 1, occurrences: { confirmed: 1, awaiting: 1 } })
    results.evidence.evaluation!.scope.description = 'Wider scope'
    const report = buildGroupedReport(results)
    expect(button(results).interpretation).toMatchObject({ status: 'awaiting', outdated: 2 })
    expect(report.findingReviews[0]!.staleSampleIds).toHaveLength(2)
    expect(report.counts.reviews.outdated).toMatchObject({ findings: 1, occurrences: 2, samples: 2 })
  })
  it('recognizes earlier reviews after a rescan, when every evidence ID is new', () => {
    const results = sharedFindingReviewFixture()
    const earlier = review(results, [0, 1])
    const ids = new Set([...results.evidence.runs, ...results.evidence.observations].map(item => item.id))
    const { runs, observations } = JSON.parse(JSON.stringify({ runs: results.evidence.runs, observations: results.evidence.observations }), (_key, value) => ids.has(value) ? 'rescan-' + value : value)
    Object.assign(results.evidence, { runs, observations, grouping: groupScanEvidence({ runs, observations }) })
    const findings = buildGroupedReport(results).findings.filter(item => item.issueType === 'axe:button-name')
    expect(findings).toHaveLength(2)
    for (const finding of findings) {
      expect(finding.interpretation).toMatchObject({ status: 'awaiting', outdated: 1, reviewIds: [earlier.id] })
      expect(earlier.occurrences.some(item => item.id === finding.occurrences[0]!.id)).toBe(false)
    }
    expect(buildGroupedReport(results).findings.filter(item => item.issueType !== 'axe:button-name').every(item => !item.interpretation.reviewIds.length)).toBe(true)
  })
  it('follows occurrences when findings are regrouped', () => {
    const results = sharedFindingReviewFixture()
    const value = review(results, [0])
    results.evidence.grouping = reviewGrouping({ evidence: results.evidence, decision: { id: 'split', action: 'separate', occurrenceIds: value.occurrences.map(item => item.id), reviewer: 'Evaluator', timestamp: '2026-10-25T12:00:00Z', reason: 'Separate cause' } })
    expect(buildGroupedReport(results).findings.filter(item => item.issueType === 'axe:button-name').map(item => item.interpretation.status).sort()).toEqual(['awaiting', 'confirmed'])
  })
  it('requires an accountable review and labels browser-only checks', () => {
    const results = sharedFindingReviewFixture()
    expect(() => review(results, [0], { rationale: ' ' })).toThrow('rationale')
    expect(() => review(results, [0], { reviewer: '' })).toThrow('reviewer')
    expect(() => review(results, [])).toThrow('sample')
    expect(() => review(results, [0], { methods: [] })).toThrow('method')
    expect(() => review(results, [0], { environment: '' })).toThrow('environment')
    const value = review(results, [0], { methods: ['browser-check'] })
    expect(buildGroupedReport(results).findingReviews[0]!.browserOnly).toBe(true)
    expect(() => normalizeFindingReviews([value, value])).toThrow('duplicate')
    expect(() => normalizeFindingReviews([{ ...value, basis: { ...value.basis, samples: [] } }])).toThrow('context')
    expect(normalizeFindingReviews(undefined)).toEqual([])
  })
  it('keeps reviews in saved work, backups and exports', () => {
    const workspace = savedFixture()
    const results = workspace.report!
    const value = review(results, [0], { status: 'unresolved', rationale: 'Needs a screen reader check' })
    workspace.findingReviews = [value]
    const restored = parseSavedEvaluation(serializeSavedEvaluation(validateSavedEvaluation(workspace)).text)
    expect(restored.findingReviews).toEqual([value])
    expect(button(restored.report!).interpretation.status).toBe('unresolved')
    const csv = generateCSVContent(prepareExportData(results))
    expect(csv.split('\n').filter(row => row.startsWith('"finding-review"'))).toHaveLength(1)
    expect(csv).toContain('Needs a screen reader check')
  })
  it('has every review text in all three languages', () => {
    const keys = Object.keys(en).filter(key => key.startsWith('finding_'))
    expect(keys.length).toBeGreaterThan(40)
    for (const locale of [nl, pl] as Record<string, string>[]) expect(keys.filter(key => !locale[key] || locale[key] === (en as Record<string, string>)[key])).toEqual([])
  })
})

describe('finding review interface', () => {
  it('records a review for the chosen sample only and blocks filters while a draft is open', async () => {
    const results = sharedFindingReviewFixture()
    const wrapper = mount(GroupedAccessibility, { props: { results, busy: false }, global: { components: { ReportGroupedFindingCard: GroupedFindingCard }, mocks: { $t: (key: string) => (en as Record<string, string>)[key] ?? key } } })
    const card = () => wrapper.findAll('article').find(item => item.text().includes('axe:button-name'))!
    expect(wrapper.get('[data-review-queue]').text()).toContain('Next task: Review detected failures')
    expect(card().get('[data-finding-status]').text()).toContain('Awaiting review')
    await openDetails(card(), 'Record a review')
    const form = card().get('[data-finding-review-form]')
    await form.get('select').setValue('confirmed')
    expect(wrapper.emitted('pending')!.at(-1)).toEqual([true])
    expect(wrapper.findAll('fieldset').some(item => item.text().includes('Filter findings') && item.attributes('disabled') !== undefined)).toBe(true)
    await form.get('[data-record-finding-review]').trigger('click')
    expect(form.get('[role=alert]').text()).toContain('at least one sample')
    await form.findAll('input[type=checkbox]')[0]!.setValue(true)
    const fields = ['rationale', 'reviewer', 'environment'].map(key => form.get('[data-review-field=' + key + ']'))
    await fields[0]!.setValue('Confirmed with keyboard')
    await fields[1]!.setValue('Evaluator')
    await form.get('[data-record-finding-review]').trigger('click')
    expect(form.get('[role=alert]').text()).toContain('testing environment')
    await fields[2]!.setValue('Firefox')
    await form.get('input[value=keyboard]').setValue(true)
    await form.get('[data-record-finding-review]').trigger('click')
    const value = wrapper.emitted('review')![0]![0] as FindingReview
    expect(value).toMatchObject({ status: 'confirmed', reviewer: 'Evaluator', methods: ['keyboard'] })
    expect(value.occurrences).toHaveLength(1)
    expect(wrapper.emitted('pending')!.at(-1)).toEqual([false])
    const evaluation = { ...results.evidence.evaluation!, findingReviews: [value] }
    await wrapper.setProps({ results: { ...results, evidence: { ...results.evidence, evaluation } } })
    expect(card().get('[data-finding-status]').text()).toContain('Partly reviewed')
    await openDetails(card(), 'Review history')
    expect(card().get('[data-finding-review-id]').text()).toContain('Confirmed with keyboard')
    wrapper.unmount()
  })
})

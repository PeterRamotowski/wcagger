import { generateEvaluationReviewHTML } from './evaluationReviewTemplate'
import { generateAssessmentsHTML } from './assessmentTemplate'
import { generateProcessesHTML } from './processTemplate'
import { generatePlanningHTML } from './planningTemplate'
import { getCookie } from 'h3'
import type { H3Event } from 'h3'
import type { CountRow } from '~~/shared/types/reportCounts'
import { AUTOMATED_STATES, REVIEW_COUNTS } from '~~/shared/utils/reportCounts'
import { EVIDENCE_KINDS } from '~~/shared/utils/findingReviews'
import { ASSESSMENT_OUTCOMES } from '~~/shared/utils/manualAssessments'
import type { GroupedReport } from '~~/shared/types/report'
import { escapeReportHTML } from '~~/shared/utils/workingReportHtml'
import { getTranslatedString } from '~~/server/utils/localeHelper'

export function generateGroupedReportHTML(event: H3Event, report: GroupedReport, timeZone = 'UTC'): string {
  const t = (key: string) => escapeReportHTML(getTranslatedString(event, key))
  const e = escapeReportHTML
  const locale = getCookie(event, 'i18n_detected')
  const dateLocale = locale && ['en', 'nl', 'pl'].includes(locale) ? locale : 'en'
  let date: string
  try {
    date = new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium', timeStyle: 'long', timeZone }).format(new Date(report.timestamp))
  } catch {
    date = report.timestamp
  }
  const columns = ['findings', 'occurrences', 'issueTypes', 'samples'] as const
  const table = (id: string, rows: [string, CountRow][]) => '<h3>' + t('finding_summary_' + id) + '</h3><p class="meta">' + t('count_help_' + id) + '</p><table><thead><tr><th>' + t('count_result') + '</th>' + columns.map(key => '<th class="number">' + t('count_' + key) + '</th>').join('') + '</tr></thead><tbody>'
    + rows.map(([label, row]) => '<tr><th>' + t(label) + '</th>' + columns.map(key => '<td class="number">' + row[key] + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
  const pairs = report.counts.criteria
  const list = (title: string, rows: [string, number][]) => '<h3>' + t(title) + '</h3><table><tbody>' + rows.map(([label, count]) => '<tr><th>' + t(label) + '</th><td class="number">' + count + '</td></tr>').join('') + '</tbody></table>'
  const fill = (key: string, values: Record<string, string | number>) => Object.entries(values).reduce((text, [name, value]) => text.replace('{' + name + '}', () => e(value)), t(key))
  const counts = '<h2>' + t('count_title') + '</h2>'
    + (report.evaluation ? table('reviews', REVIEW_COUNTS.map(key => ['count_review_' + key, report.counts.reviews[key]])) + '<p>' + fill('count_manual_problems', { confirmed: report.counts.manualProblems.confirmed.problems, unresolved: report.counts.manualProblems.unresolved.problems, fixed: report.counts.manualProblems.fixed.problems }) + '</p>' : '')
    + table('tools', EVIDENCE_KINDS.map(key => ['finding_evidence_' + key, report.counts.evidence[key]]))
    + '<p class="meta">' + fill('count_observation_split', report.counts.observations) + '</p>'
    + (pairs ? '<p class="note">' + fill('count_criteria_help', { criteria: pairs.criteria, samples: pairs.samples, pairs: pairs.pairs }) + '</p>' + list('count_criteria_assessed', ASSESSMENT_OUTCOMES.map(key => ['count_outcome_' + key, pairs.outcomes[key]])) + list('count_criteria_automated', AUTOMATED_STATES.map(key => ['automated_state_' + key, pairs.automated[key]])) + '<p class="meta">' + t('automated_state_help') + '</p>' : '')
  const checklist = report.checklist.map(item => '<div class="observation"><h3>' + e(item.title) + '</h3><p>' + e(item.issueType) + (item.criteria.length ? ' | WCAG: ' + e(item.criteria.join(', ')) : '') + '</p><p>' + fill('checklist_references', { count: item.occurrenceIds.length, samples: item.sampleIds.length }) + '</p>'
    + (report.evaluation ? '<p>' + (item.openSampleIds.length ? t('checklist_open') + ': ' + e(report.evaluation.samples.filter(sample => item.openSampleIds.includes(sample.id)).map(sample => sample.name || sample.url).join(', ')) : t('checklist_done')) + '</p>' : '') + '</div>').join('')
  const cause = (item: GroupedReport['decisions'][number]) => item.cause ? t('cause_kind_' + item.cause.kind) + ', ' + e(item.cause.reference) + '. ' : ''
  const findings = report.findings.map(finding => '<section class="finding">'
    + '<div class="finding-lead"><h3>' + e(finding.title) + '</h3><p class="meta">' + e(finding.issueType) + ' | ' + t('finding_evidence_' + finding.interpretation.evidence) + ' | ' + t('group_outcome_' + finding.outcome) + '</p>'
    + '<p class="meta">' + t('wf_finding_reference') + ': ' + e(finding.id) + '</p>'
    + '<p>' + t('group_occurrences') + ': ' + finding.occurrences.length + ' | ' + t('group_sampled_pages') + ': ' + finding.affectedSamples + ' | ' + t('group_known_engines') + ': ' + finding.engines.length + '</p>'
    + '<p>' + e(finding.sources.join(' | ')) + (finding.criteria.length ? ' | WCAG: ' + e(finding.criteria.join(', ')) : '') + '</p>'
    + (finding.impacts.length ? '<p>' + t('finding_engine_impact') + ': ' + e(finding.impacts.join(', ')) + '</p>' : '')
    + (report.evaluation ? '<p><strong>' + t('finding_review') + ': ' + t('finding_status_' + finding.interpretation.status) + '</strong>' + (finding.interpretation.outdated ? ' | ' + t('finding_review_outdated') : '') + '</p>' : '')
    + (finding.combined ? '<p>' + t('cause_title') + ': ' + cause(finding.combined) + e(finding.combined.reason) + '</p>' : '')
    + '</div>' + finding.occurrences.map(occurrence => '<div class="occurrence"><div class="occurrence-lead"><h4>' + e(occurrence.sampleName || occurrence.url) + '</h4><p>' + e(occurrence.url) + '</p><p>' + t('group_state') + ': ' + e(occurrence.state) + '</p>'
      + (occurrence.selector ? '<pre>' + e(occurrence.selector) + '</pre>' : '<p>' + t('group_no_locator') + '</p>')
      + (occurrence.equivalences ?? []).map(id => '<p>' + t('equivalence_title') + ': ' + t('equivalence_' + id) + '</p>').join('')
      + '</div>' + occurrence.observations.map(observation => '<div class="observation"><h5>' + e(observation.source) + ' | ' + e(observation.ruleId) + ' | ' + t('group_outcome_' + observation.outcome) + '</h5>'
        + '<p>' + e(observation.title) + '</p>' + (observation.description ? '<p>' + e(observation.description) + '</p>' : '')
        + '<p class="meta">' + e(observation.completedAt) + '</p>'
        + (observation.selector ? '<pre>' + e(observation.selector) + '</pre>' : '')
        + (observation.html ? '<pre>' + e(observation.html) + '</pre>' : '')
        + (observation.helpUrl ? '<p class="meta">' + e(observation.helpUrl) + '</p>' : '') + '</div>').join('') + '</div>').join('') + '</section>').join('')
  const names = (ids: string[]) => e((report.evaluation?.samples ?? []).filter(sample => ids.includes(sample.id)).map(sample => sample.name || sample.url).join(', '))
  const reviews = report.candidates.map(item => '<div class="observation"><h3>' + t('group_review_' + item.reason.replaceAll('-', '_')) + '</h3><p>' + e(item.title) + ' | ' + e(item.issueType) + ' | ' + t('group_outcome_' + item.outcome) + '</p>'
    + '<p>' + t('group_findings') + ': ' + item.findingIds.length + ' | ' + t('group_occurrences') + ': ' + item.occurrenceIds.length + ' | ' + t('group_sampled_pages') + ': ' + item.sampleIds.length + '</p>' + (item.shared ? '<pre>' + e(item.shared) + '</pre>' : '') + '</div>').join('')
  const repairs = report.repairs.map(item => '<div class="observation"><h3>' + e(item.title) + '</h3><p>' + e(item.recommendation) + '</p>' + (item.retest ? '<p>' + t('repair_retest') + ': ' + e(item.retest) + '</p>' : '')
    + '<p>' + t('repair_linked') + ': ' + item.findingIds.length + '</p>' + item.findingIds.map(id => report.findings.find(finding => finding.id === id)!).map(finding => '<p>' + e(finding.title) + ' | ' + e(finding.issueType) + ' | ' + t('finding_status_' + finding.interpretation.status) + ' | ' + e(finding.id) + '</p>').join('')
    + '<p>' + t('group_sampled_pages') + ': ' + names(item.sampleIds) + '</p>' + (item.missing ? '<p>' + fill('repair_missing', { count: item.missing }) + '</p>' : '') + '<p class="meta">' + e(item.reviewer) + ' | ' + e(item.recordedAt) + '</p></div>').join('')
  const problems = report.manualProblems.map(item => '<div class="observation"><h3>' + e(item.title) + '</h3><p>' + e(item.description) + '</p>'
    + ([['problem_location', item.location], ['finding_impact', item.impact], ['repair_recommendation', item.recommendation], ['repair_retest', item.retest], ['manual_environment', item.environment]] as const).map(([key, value]) => value.trim() ? '<p>' + t(key) + ': ' + e(value) + '</p>' : '').join('')
    + '<p>WCAG: ' + e(item.criteria.join(', ') || '—') + (item.priority ? ' | ' + t('finding_priority') + ': ' + t('finding_level_' + item.priority) : '') + '</p>'
    + item.places.map(place => '<p>' + e(report.evaluation?.samples.find(sample => sample.id === place.sampleId)?.name || place.label) + ': ' + t('finding_status_' + place.status) + '</p>').join('')
    + (item.staleSampleIds.length ? '<p>' + fill('problem_stale', { count: item.staleSampleIds.length }) + '</p>' : '')
    + '<p>' + t('manual_methods') + ': ' + (item.methods.map(method => t('manual_method_' + method)).join(', ') || '—') + '</p><p class="meta">' + e(item.reviewer) + ' | ' + e(item.recordedAt) + ' | ' + e(item.problemId) + '</p></div>').join('')
  const retests = report.retests.map(item => '<div class="observation"><h3>' + e(item.title) + '</h3><p>' + e(item.issueType) + '</p>'
    + (['retest', 'confirmed', 'unresolved', 'fixed'] as const).map((status) => {
      const places = item.occurrences.filter(place => (place.reviewOutdated ? 'retest' : place.reviewStatus) === status)
      return places.length ? '<p>' + t('finding_status_' + status) + ': ' + names(places.map(place => place.sampleId)) + ' | ' + t('group_occurrences') + ': ' + places.length + '</p>' : ''
    }).join('') + '</div>').join('')
  const history = report.decisions.map(item => '<div class="observation"><h3>' + e(item.reviewer) + ' | ' + t('group_action_' + item.action) + '</h3><p>' + e(item.timestamp) + '</p><p>' + cause(item) + e(item.reason) + '</p><pre>' + e(item.occurrenceIds.join('\n')) + '</pre></div>').join('')
  const findingReviews = report.findingReviews.map(review => '<div class="observation"><h3>' + e(review.title) + ' | ' + t('finding_status_' + review.status) + '</h3>'
    + (review.staleSampleIds.length ? '<p class="note">' + t('finding_review_outdated') + ': ' + e(review.staleSampleIds.map(id => report.evaluation?.samples.find(sample => sample.id === id)?.name || id).join(', ')) + '</p>' : '')
    + '<p>' + e(review.reviewer) + ' | ' + e(review.reviewedAt) + '</p><p>' + e(review.rationale) + '</p>' + (review.impact ? '<p>' + t('finding_impact') + ': ' + e(review.impact) + '</p>' : '')
    + '<p>' + t('finding_review_samples') + ': ' + e([...new Set(review.occurrences.map(item => item.sampleId))].map(id => report.evaluation?.samples.find(sample => sample.id === id)?.name || id).join(', ')) + ' | ' + t('group_occurrences') + ': ' + review.occurrences.length + '</p>'
    + '<p>' + t('manual_methods') + ': ' + (review.methods.map(method => t('manual_method_' + method)).join(', ') || '—') + (review.browserOnly ? ' | ' + t('finding_browser_only') : '') + '</p>'
    + '<p>' + t('manual_environment') + ': ' + e(review.environment || '—') + '</p>'
    + (['priority', 'confidence'] as const).map(key => review[key] ? '<p>' + t('finding_' + key) + ': ' + t('finding_level_' + review[key]) + '</p>' : '').join('') + '</div>').join('')
  const configuration = report.runs.map(run => '<div class="observation"><h3>' + e(run.tool) + ' / ' + e(run.engine) + ' ' + (run.engineVersion ? e(run.engineVersion) : '(' + t('report_version_unknown') + ')') + ' | ' + e(run.standard) + '</h3><p>' + e(run.startedAt) + ' - ' + e(run.completedAt) + '</p><pre>' + e(JSON.stringify(run.configuration, null, 2)) + '</pre></div>').join('')
  const { problemsOnly, unknownVersion } = report.engineLimits
  const limits = (problemsOnly.length ? '<p class="note">' + fill('report_limit_problems_only', { engines: problemsOnly.join(', ') }) + '</p>' : '')
    + (unknownVersion.runs ? '<p class="note">' + fill('report_limit_version', { engines: unknownVersion.engines.join(', '), count: unknownVersion.runs }) + '</p>' : '')
  const evaluation = report.evaluation
  const inventory = evaluation
    ? '<h2>' + t('eval_sample_inventory') + '</h2><h3>' + e(evaluation.name) + '</h3><p>' + e(evaluation.scope.description) + '</p><p>' + t('eval_scan_coverage').replace('{scanned}', String(evaluation.scannedSampleIds.length)).replace('{total}', String(evaluation.samples.length)) + '</p>'
    + evaluation.samples.map(sample => '<div class="observation"><h3>' + e(sample.name || sample.url) + '</h3><p>' + e(sample.url) + '</p><p>' + t('planning_selection_kind') + ': ' + t(sample.selection?.kind === 'random' ? 'planning_random' : 'planning_structured') + '</p><p>' + t('planning_selection_source') + ': ' + e(sample.selection?.source || '—') + '</p><p>' + t('planning_selection_method') + ': ' + e(sample.selection?.method || '—') + '</p><p>' + t('planning_sample_links') + ': ' + e(evaluation.inventory?.filter(entry => sample.inventoryIds?.includes(entry.id)).map(entry => entry.name).join(', ') || '—') + '</p><p>' + t('eval_types') + ': ' + e(sample.typeTags.join(', ')) + '</p><p>' + t('eval_selection_reason') + ': ' + e(sample.selectionReason) + '</p><p>' + t('eval_state') + ': ' + e(sample.state.description) + '</p><p>' + t(evaluation.scannedSampleIds.includes(sample.id) ? 'eval_status_scanned' : evaluation.partiallyScannedSampleIds?.includes(sample.id) ? 'eval_status_partial' : sample.preparation === 'manual' ? 'eval_status_manual' : 'eval_status_unscanned') + '</p></div>').join('')
    : ''
  const execution = evaluation?.execution
  const attempts = execution
    ? '<h2>' + t('batch_engine_details') + '</h2><p class="note">' + t('batch_status_' + execution.status) + '</p>'
    + execution.tasks.map(task => '<div class="observation"><h3>' + e(evaluation!.samples.find(sample => sample.id === task.sampleId)?.name || evaluation!.samples.find(sample => sample.id === task.sampleId)?.url) + ' | ' + e(task.key) + '</h3>' + task.attempts.map((attempt, index) => '<p>' + t('batch_attempt') + ' ' + (index + 1) + ': ' + t('batch_work_' + attempt.status) + '</p><p>' + e(attempt.completedAt || attempt.startedAt) + '</p>' + (attempt.error ? '<p>' + e(attempt.error) + '</p>' : '')).join('') + '</div>').join('')
    : ''
  return '<!doctype html><html lang="' + dateLocale + '"><head><meta charset="utf-8"><title>' + t('wcag_accessibility_report') + '</title><style>'
    + '@page{size:A4}*{box-sizing:border-box}body{font:11px/1.5 Arial,sans-serif;color:#172033;margin:0}h1{font-size:24px;line-height:1.2;margin:0 0 10px}h2{font-size:17px;border-bottom:2px solid #cbd5e1;padding-bottom:5px;margin-top:24px}h3{font-size:13px;margin:12px 0 5px}h4,h5{font-size:11px;margin:8px 0 4px}h1,h2,h3,h4,h5{break-after:avoid}p{margin:5px 0;overflow-wrap:anywhere}.meta{color:#475569;font-size:10px}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top}.number{text-align:right}.finding-lead,.occurrence-lead{break-inside:avoid;break-after:avoid}.finding{margin:18px 0;padding-top:5px;border-top:1px solid #94a3b8}.occurrence{margin:10px 0;padding-left:12px;border-left:3px solid #cbd5e1}.observation{margin:10px 0;padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;break-inside:avoid}pre{font:9px/1.45 monospace;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-all;margin:6px 0;padding:6px;background:#edf2f7}.note{padding:10px;background:#f1f5f9;border-radius:6px} .process-step{margin:10px 0;padding:8px 10px;border-left:3px solid #cbd5e1;white-space:pre-wrap} .section{break-before:auto}'
    + '</style></head><body><header><h1>' + t('wcag_accessibility_report') + '</h1><p>' + e(report.url) + '</p><p>' + t('scan_date') + ': ' + e(date) + '</p><p>' + t('wcag_standard') + ': ' + e(report.standards.join(', ')) + ' | ' + t('tools_used') + ': ' + e(report.tools.join(', ')) + '</p></header>'
    + counts
    + '<p class="note">' + t('group_report_note') + ' ' + t('group_not_conformance') + '</p>'
    + (execution ? '<p class="note">' + t('batch_status_' + execution.status) + '</p>' : '')
    + generateEvaluationReviewHTML(report, t, e)
    + generatePlanningHTML(report, t, e)
    + generateProcessesHTML(report, t, e)
    + inventory
    + attempts
    + (problems ? '<h2>' + t('problem_title') + '</h2><p class="note">' + t('problem_help') + '</p>' + problems : '')
    + (repairs ? '<h2>' + t('repair_title') + '</h2><p class="note">' + t('repair_help') + '</p>' + repairs : '')
    + (checklist ? '<h2>' + t('checklist_title') + '</h2><p class="note">' + t('checklist_help') + '</p>' + checklist : '')
    + '<h2>' + t('group_findings') + '</h2>' + (findings || '<p>' + t('group_no_findings') + '</p>')
    + (retests ? '<h2>' + t('retest_title') + '</h2><p class="note">' + t('retest_help') + '</p>' + retests : '')
    + (findingReviews ? '<h2>' + t('finding_review_history') + '</h2><p class="note">' + t('finding_review_help') + '</p>' + findingReviews : '')
    + generateAssessmentsHTML(report, t, e)
    + generateEvaluationReviewHTML(report, t, e, 'indexes')
    + (reviews ? '<h2>' + t('group_review_grouping') + '</h2>' + reviews : '')
    + (history ? '<h2>' + t('group_decision_history') + '</h2>' + history : '')
    + '<h2>' + t('group_configuration') + '</h2><p>' + t('group_automated_passes') + ': ' + report.automatedChecks.passedObservations + ' | ' + t('group_inapplicable') + ': ' + report.automatedChecks.inapplicableObservations + '</p>' + limits + configuration + '</body></html>'
}

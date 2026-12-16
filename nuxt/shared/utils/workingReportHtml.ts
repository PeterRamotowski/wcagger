import type { GroupedReport } from '../types/report'
import type { WorkingExample, WorkingPending, WorkingProblem, WorkingRecommendation } from '../types/workingReport'

export function escapeReportHTML(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[character]!)
}
export interface WorkingReportOptions {
  // Returns plain text; everything is escaped here.
  translate: (key: string, values?: Record<string, string | number>) => string
  locale: string
  timeZone?: string
  // Level of the report's main heading, so that it fits the page it is shown on.
  level?: number
  // Offers a button that opens the complete evidence of a finding.
  interactive?: boolean
}
// S01, S02, S03, S05 becomes S01–S03, S05.
export function sampleRanges(refs: readonly string[]): string {
  const parts: string[][] = []
  for (const ref of refs) {
    const last = parts[parts.length - 1]
    const number = /^S(\d+)$/.exec(ref)
    const previous = last && /^S(\d+)$/.exec(last[last.length - 1]!)
    if (number && previous && Number(number[1]) === Number(previous[1]) + 1) last.push(ref)
    else parts.push([ref])
  }
  return parts.flatMap(part => part.length > 2 ? [part[0] + '–' + part[part.length - 1]] : part).join(', ')
}

// The interface and the PDF both use this text, so they cannot disagree. All captured text is escaped.
export function renderWorkingReport(report: GroupedReport, options: WorkingReportOptions): string {
  const { working, evaluation, evaluationReview: review } = report
  const { level = 1 } = options
  const e = escapeReportHTML
  const t = (key: string, values?: Record<string, string | number>) => e(options.translate(key, values))
  const h = (depth: number, content: string, id = '') => {
    const tag = 'h' + Math.min(6, level + depth)
    return '<' + tag + (id ? ' id="' + id + '"' : '') + '>' + content + '</' + tag + '>'
  }
  const formatted = (value?: string) => {
    if (!value) return '—'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return e(value)
    // A date without a time is shown as entered, whatever the reader's time zone is.
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
    const format = (timeZone?: string) => new Intl.DateTimeFormat(options.locale, dateOnly ? { dateStyle: 'medium', timeZone: 'UTC' } : { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date)
    try {
      return e(format(options.timeZone))
    } catch { return e(format('UTC')) }
  }
  const text = (value: string) => '<span class="wr-text">' + e(value.trim()) + '</span>'
  // Engine messages are always English.
  const engine = (value: string) => '<span lang="en">' + e(value) + '</span>'
  const link = (url: string) => /^https?:\/\//i.test(url) ? '<a href="' + e(url) + '">' + e(url) + '</a>' : e(url)
  const row = (key: string, value: string) => '<div><dt>' + t(key) + '</dt><dd>' + value + '</dd></div>'
  const facts = (rows: string[]) => rows.some(Boolean) ? '<dl>' + rows.join('') + '</dl>' : ''
  const table = (caption: string, columns: string[], rows: string[][]) => '<table role="table"><caption>' + t(caption) + '</caption><thead role="rowgroup"><tr role="row">' + columns.map(key => '<th scope="col" role="columnheader">' + t(key) + '</th>').join('') + '</tr></thead><tbody role="rowgroup">'
    + rows.map(cells => '<tr role="row">' + cells.map((cell, index) => index ? '<td role="cell" data-label="' + t(columns[index]!) + '">' + cell + '</td>' : '<th scope="row" role="rowheader">' + cell + '</th>').join('') + '</tr>').join('') + '</tbody></table>'
  const criterion = new Map(review?.criteria.map(item => [item.id, item]))
  const wcag = (ids: string[]) => ids.map((id) => {
    const item = criterion.get(id)
    return item ? '<a href="' + e(item.url) + '">' + e(id) + '</a> <span lang="en">' + e(item.title) + '</span> (' + e(item.level) + ')' : e(id)
  }).join('; ') || '—'
  const refs = (values: string[]) => e(sampleRanges(values)) || '—'
  const problemLinks = (values: string[]) => values.map(ref => '<a href="#wr-' + e(ref) + '">' + e(ref) + '</a>').join(', ')
  const example = (item: WorkingExample) => '<li>' + e(item.sample) + ': <code>' + e(item.selector.length > 300 ? item.selector.slice(0, 300) + '…' : item.selector) + '</code>'
    + (item.contrast ? ' – ' + t('report_contrast', { ratio: item.contrast.ratio, required: item.contrast.required }) + (item.contrast.foreground && item.contrast.background ? ' (' + e(item.contrast.foreground + ' / ' + item.contrast.background) + ')' : '') : '') + '</li>'
  const advice = (item: WorkingRecommendation, title?: string) => row('repair_recommendation', (item.title && item.title !== title ? '<strong>' + e(item.title) + '.</strong> ' : '') + (item.text.trim() ? text(item.text) : t('report_not_recorded')) + (item.sharedWith.length ? ' ' + t('report_shared_repair') + ' ' + problemLinks(item.sharedWith) + '.' : ''))
    + row('repair_retest', item.retest.trim() ? text(item.retest) : t('report_not_recorded'))

  // Missing information is pointed out for confirmed problems only; a concern may never need a repair.
  const problem = (item: WorkingProblem) => {
    const confirmed = item.places.some(place => place.status === 'confirmed')
    const statuses = [...new Set(item.places.map(place => place.status))]
    const places = statuses.map((status) => {
      const members = item.places.filter(place => place.status === status)
      return t('finding_status_' + status) + ': ' + refs(members.map(place => place.sample)) + (item.origin === 'evaluator' ? '' : ' (' + t('report_places', { count: members.reduce((sum, place) => sum + place.occurrences, 0) }) + ')')
    }).join('<br>')
    // A recommendation shared by several problems is written out once.
    const numbered = [...working.confirmed, ...working.unresolved].map(entry => entry.ref)
    const recommendations = item.recommendations.map((value) => {
      const first = value.sharedWith.find(ref => numbered.indexOf(ref) < numbered.indexOf(item.ref))
      return first ? row('repair_recommendation', t('report_see_repair') + ' ' + problemLinks([first]) + ': ' + e(value.title ?? '')) : advice(value, item.title)
    })
    return '<section class="wr-problem">' + h(2, e(item.ref) + '. ' + (item.origin !== 'evaluator' && !item.toolTitle ? engine(item.title) : e(item.title)), 'wr-' + e(item.ref)) + facts([
      item.priority ? row('finding_priority', t('finding_level_' + item.priority)) : '',
      row('report_criteria', wcag(item.criteria)),
      row('report_where', places),
      item.location ? row('problem_location', text(item.location)) : '',
      item.examples.length ? row('report_examples', '<ul>' + item.examples.map(example).join('') + '</ul>' + (item.occurrences > item.examples.length ? '<span>' + t('report_examples_more', { count: item.occurrences }) + '</span>' : '')) : '',
      row('report_evidence', (item.origin === 'evaluator' ? t('report_origin_evaluator') : (item.toolTitle ? engine(item.toolTitle) + ' – ' : '') + e(item.issueType ?? '') + (item.origin === 'retest' ? '. ' + t('report_origin_retest') : '')) + '. ' + (item.browserOnly ? '<strong>' + t('finding_browser_only') + '</strong>' : t('manual_methods') + ': ' + (item.methods.map(method => t('manual_method_' + method)).join(', ') || t('report_not_recorded')))),
      item.cause ? row('cause_title', t('cause_kind_' + item.cause.kind) + ': ' + e(item.cause.reference) + '. ' + text(item.cause.reason)) : '',
      row('report_conclusion', item.statements.map(entry => text(entry.text) + ' <span class="wr-meta">(' + e(entry.reviewer) + ', ' + formatted(entry.recordedAt) + (item.statements.length > 1 ? ', ' + refs(entry.samples) : '') + ')</span>').join('<br>')),
      item.impacts.length || confirmed ? row('finding_impact', item.impacts.map(text).join('<br>') || t('report_not_recorded')) : '',
      ...(recommendations.length || !confirmed ? recommendations : [row('repair_recommendation', t('report_not_recorded'))]),
      item.stale.length ? row('report_check', t('report_stale_samples') + ': ' + refs(item.stale)) : '',
      item.undecided.length ? row('report_check', item.undecided.map(gap => t('report_not_failed', { criterion: gap.criterionId, samples: sampleRanges(gap.samples) })).join('<br>')) : '',
      row('report_reference', '<code>' + e(item.id) + '</code>' + (options.interactive && item.origin === 'finding' ? ' <button type="button" data-show-finding="' + e(item.id) + '">' + t('report_show_evidence') + '<span class="sr-only">: ' + e(item.ref) + '</span></button>' : '')),
    ]) + '</section>'
  }
  const pending = (caption: string, items: WorkingPending[], examples: boolean) => items.length
    ? table(caption, ['count_result', 'report_criteria_short', 'count_findings', 'count_occurrences', 'count_samples'], items.map(item => [
        engine(item.title) + '<br><code>' + e(item.issueType) + '</code>' + (examples && item.examples.length ? '<ul>' + item.examples.slice(0, evaluation ? 1 : 3).map(example).join('') + '</ul>' : ''),
        e(item.criteria.join(', ')) || '—', String(item.findings), String(item.occurrences), refs(item.samples),
      ]))
    : ''
  const earlier = (caption: string, items: typeof working.renew) => items.length ? table(caption, ['count_result', 'count_occurrences', 'count_samples'], items.map(item => [engine(item.title) + '<br><code>' + e(item.issueType) + '</code>', String(item.occurrences), refs(item.samples)])) : ''
  const note = (key: 'conclusion' | 'limitations' | 'additionalRequirements' | 'explorationNotes' | 'processNotes' | 'conformanceNotes') => review?.notes[key].trim() ? text(review.notes[key]) : ''
  const scope = evaluation?.scope
  const { captured, environment, omitted } = working
  const { problemsOnly, unknownVersion } = report.engineLimits
  const title = evaluation?.name.trim() || scope?.productName?.trim() || report.url

  const summary = '<p class="wr-status"><strong>' + t('report_status') + ':</strong> ' + t(review ? 'wf_overall_' + review.status : 'report_status_scan') + '. '
    + (captured.execution && captured.execution !== 'completed' ? t('batch_status_' + captured.execution) + ' ' : '') + t('report_not_conformance') + '</p>'
    + (note('conclusion') ? '<p>' + note('conclusion') + '</p>' : evaluation ? '<p>' + t('report_no_conclusion') + '</p>' : '')
    + '<ul class="wr-numbers">' + [
    ...(evaluation ? [[working.confirmed.length, 'count_review_confirmed'], [working.unresolved.length, 'count_review_unresolved']] as const : []),
    [working.detected.reduce((sum, item) => sum + item.findings, 0), evaluation ? 'report_detected_open' : 'finding_evidence_detected-failure'] as const, [working.samples.length, 'count_samples'] as const,
  ].map(([count, key]) => '<li><strong>' + count + '</strong> ' + t(key) + '</li>').join('') + '</ul>'
  + (working.confirmed.length ? table('report_overview', ['report_problem', 'finding_priority', 'report_criteria_short', 'count_samples'], working.confirmed.map(item => [problemLinks([item.ref]) + ' ' + (item.origin !== 'evaluator' && !item.toolTitle ? engine(item.title) + (item.examples[0] ? '<br><code>' + e(item.examples[0].selector.slice(0, 150)) + '</code>' : '') : e(item.title)), t('finding_level_' + (item.priority ?? 'none')), e(item.criteria.join(', ')) || '—', refs(item.places.filter(place => place.status === 'confirmed').map(place => place.sample))])) : '')
  + (working.actions.length ? h(2, t('report_next')) + '<ol>' + working.actions.map(item => '<li>' + t('report_action_' + item.code, { count: item.count }) + (item.refs.length ? ': ' + (['repair', 'examine'].includes(item.code) ? problemLinks(item.refs) : e(item.refs.join(', '))) : '') + '</li>').join('') + '</ol>' : '')
  const section = (key: string, content: string, help = '') => content ? '<section>' + h(1, t(key)) + (help ? '<p class="wr-meta">' + t(help) + '</p>' : '') + content + '</section>' : ''
  const confirmed = working.confirmed.map(problem).join('') || '<p>' + t('report_none_confirmed') + '</p>'
  const fixed = working.fixed.length ? h(2, t('count_review_fixed')) + '<ul>' + working.fixed.map(item => '<li>' + e(item.title) + ' (' + refs(item.samples) + ')</li>').join('') + '</ul>' : ''
  const unexplained = working.unexplained.length ? h(2, t('report_unexplained')) + '<p class="wr-meta">' + t('report_unexplained_help') + '</p><ul>' + working.unexplained.map(item => '<li>' + wcag([item.criterionId]) + ': ' + refs(item.samples) + (item.justifications.length ? '<br>' + item.justifications.map(text).join('<br>') : '') + '</li>').join('') + '</ul>' : ''
  const others = working.otherRecommendations.length ? working.otherRecommendations.map(item => facts([advice(item), row('count_samples', refs(item.samples))])).join('') : ''
  const waiting = earlier('retest_title', working.retests) + earlier('finding_status_outdated', working.renew) + pending('report_detected_open', working.detected, true) + pending('finding_evidence_undecided-check', working.undecided, false)
  const pairs = report.counts.criteria
  const remaining = (pairs
    ? '<p>' + t('count_criteria_help', { criteria: pairs.criteria, samples: pairs.samples, pairs: pairs.pairs }) + '</p>'
    + (working.criteria.length
      ? table('report_coverage', ['report_criterion', 'manual_outcome_failed', 'manual_outcome_needs-review', 'manual_outcome_passed', 'manual_outcome_not-present', 'manual_outcome_not-tested'], [
          ...working.criteria.map(item => [wcag([item.id]), item.counts.failed ? item.counts.failed + ' (' + refs(item.failed) + ')' : '0', item.counts['needs-review'] ? item.counts['needs-review'] + ' (' + refs(item.review) + ')' : '0', ...(['passed', 'not-present', 'not-tested'] as const).map(key => String(item.counts[key]))]),
          [t('report_all_criteria'), ...(['failed', 'needs-review', 'passed', 'not-present', 'not-tested'] as const).map(key => String(pairs.outcomes[key]))],
        ])
      : '')
    + (working.untested.length ? '<p><strong>' + t('report_untested', { count: working.untested.length }) + ':</strong> ' + e(working.untested.join(', ')) + '</p>' : '') + '<p class="wr-meta">' + t('report_no_score') + '</p>'
    : '')
  + (working.prompts.length ? table('report_prompts', ['checklist_open', 'report_criteria_short'], working.prompts.map(item => [refs(item.samples), item.criteria.map(id => id ? e(id) : t('report_no_criterion')).join(', ')])) + '<p class="wr-meta">' + t('report_prompts_help') + '</p>' : '')
  + (working.work.length ? table('report_work', ['report_task', 'wf_stage_label', 'report_count', 'count_samples'], working.work.map(item => [t('wf_work_' + item.code), t('wf_stage_' + item.stage) + (item.severity === 'limitation' ? ' – ' + t('wf_severity_limitation') : ''), String(item.count), refs(item.samples)])) : '')
  const planning = evaluation?.sampling
  const coverage = report.planning?.coverage
  const scopeSection = (evaluation && scope
    ? facts([
        ...([['eval_scope', scope.description], ['planning_productName', scope.productName], ['planning_boundaries', scope.boundaries], ['planning_commissioner', scope.commissioner], ['planning_evaluator', scope.evaluator]] as const).map(([key, value]) => value?.trim() ? row(key, text(value)) : ''),
        scope.productUrl?.trim() ? row('planning_productUrl', link(scope.productUrl.trim())) : '', row('wcag_standard', e(report.standards.join(', '))),
        scope.startDate || scope.endDate ? row('report_period', formatted(scope.startDate) + (scope.endDate === scope.startDate ? '' : ' – ' + formatted(scope.endDate))) : '',
        note('additionalRequirements') ? row('report_note_requirements', note('additionalRequirements')) : '', note('explorationNotes') ? row('report_note_exploration', note('explorationNotes')) : '',
        planning?.rationale.trim() ? row('planning_rationale', text(planning.rationale)) : '', planning?.source.trim() ? row('planning_source', text(planning.source)) : '',
        planning ? row('planning_pool_coverage', t('planning_coverage_' + planning.coverage) + (planning.coverageNotes.trim() ? '. ' + text(planning.coverageNotes) : '')) : '',
        coverage ? row('planning_random', t('planning_random_counts', { structured: coverage.structured, random: coverage.random, required: coverage.requiredRandom, missing: coverage.missingRandom })) : '',
        planning?.comparisonNotes.trim() ? row('report_note_comparison', text(planning.comparisonNotes)) : '',
      ])
    : facts([row('wcag_standard', e(report.standards.join(', ')))]))
  + table('report_samples', evaluation ? ['eval_sample', 'report_address', 'eval_selection_reason', 'report_scan'] : ['eval_sample', 'report_address', 'report_scan'], working.samples.map(item => ['<strong>' + e(item.ref) + '</strong> ' + (item.name === item.url ? '' : e(item.name)), link(item.url) + (item.state ? '<br>' + e(item.state) : ''), ...(evaluation ? [t(item.selection === 'random' ? 'planning_random' : 'planning_structured') + (item.reason.trim() ? ': ' + text(item.reason) : '')] : []), t('eval_status_' + item.scan)]))
  + (working.processes.length ? table('process_title', ['process_name', 'report_paths', 'report_steps', 'report_gaps'], working.processes.map(item => [e(item.name) || t('process_gap_name'), String(item.paths), String(item.steps), String(item.gaps)])) + '<p class="wr-meta">' + t('wf_limit_manual-processes') + '</p>' : '') + (note('processNotes') ? facts([row('report_note_processes', note('processNotes'))]) : '')
  const environmentSection = facts([
    scope?.supportBaseline?.trim() ? row('planning_supportBaseline', text(scope.supportBaseline)) : '',
    evaluation ? row('report_tested', environment.tested.length ? '<ul>' + environment.tested.map(item => '<li>' + text(item) + '</li>').join('') + '</ul>' : t('report_not_recorded')) : '',
    evaluation ? row('manual_methods', environment.methods.map(method => t('manual_method_' + method)).join(', ') || t('report_not_recorded')) : '',
    row('tools_used', environment.engines.map(name => e(name) + (unknownVersion.engines.includes(name) ? ' (' + t('report_version_unknown') + ')' : '')).join('; ') || t('report_no_tools')), environment.viewports.length ? row('report_viewport', e(environment.viewports.join('; '))) : '',
    note('conformanceNotes') ? row('report_note_conformance', note('conformanceNotes')) : '',
  ])
  const limitations = (note('limitations') ? '<p>' + note('limitations') + '</p>' : '') + '<ul>' + ['sample-only', ...(evaluation ? ['human-judgment'] : [])].map(key => '<li>' + t('wf_limit_' + key) + '</li>').join('') + '<li>' + t('automated_state_help') + '</li>'
    + (problemsOnly.length ? '<li>' + t('report_limit_problems_only', { engines: problemsOnly.join(', ') }) + '</li>' : '')
    + (unknownVersion.runs ? '<li>' + t('report_limit_version', { engines: unknownVersion.engines.join(', '), count: unknownVersion.runs }) + '</li>' : '') + '</ul>'
  const about = '<p>' + t(evaluation ? 'report_complete_confirmed' : 'report_complete_scan', { count: working.confirmed.length }) + ' ' + t('report_left_out') + '</p><ul>' + ([
    ['report_omitted_evidence', { findings: omitted.findings, occurrences: omitted.occurrences, observations: omitted.observations }, omitted.findings],
    ['report_omitted_rejected', { count: omitted.rejected }, omitted.rejected], ['report_omitted_prompts', { count: omitted.prompts }, omitted.prompts], ['report_omitted_pairs', { count: omitted.pairs }, omitted.pairs],
    ['report_omitted_history', { reviews: omitted.reviews, decisions: omitted.decisions, attempts: omitted.attempts }, omitted.reviews + omitted.decisions + omitted.attempts],
  ] as const).filter(([, , shown]) => shown).map(([key, values]) => '<li>' + t(key, values) + '</li>').join('') + '</ul><p>' + t('report_get_complete') + '</p>'
  + facts([row('report_captured', formatted(captured.reportedAt)), captured.firstScan ? row('report_scans', formatted(captured.firstScan) + ' – ' + formatted(captured.lastScan) + ' (' + t('report_runs', { count: captured.runs }) + ')') : '', captured.lastRecord ? row('report_last_record', formatted(captured.lastRecord)) : '', evaluation ? row('report_reference', '<code>' + e(evaluation.id) + '</code>') : ''])

  return '<div class="working-report">' + h(0, t('report_title') + ': ' + e(title)) + '<p class="wr-meta">' + t('report_captured') + ': ' + formatted(captured.reportedAt) + ' | ' + t('wcag_standard') + ': ' + e(report.standards.join(', ')) + '</p>'
    + section('report_summary', summary)
    + (evaluation ? section('count_review_confirmed', confirmed + unexplained + fixed) + section('count_review_unresolved', working.unresolved.map(problem).join(''), 'report_unresolved_help') + section('report_other_repairs', others) : '')
    + section('report_waiting', waiting, 'report_waiting_help')
    + section('report_remaining', remaining)
    + section('report_scope', scopeSection)
    + section('report_environment', environmentSection)
    + section('report_limitations', limitations)
    + section('report_about', about) + '</div>'
}

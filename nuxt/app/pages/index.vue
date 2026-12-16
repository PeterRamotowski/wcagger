<script setup lang="ts">
import { engineLabel } from '~~/shared/utils/apiProblem'
import type { ManualAssessment } from '~~/shared/types/manualAssessment'
import type { FindingReview } from '~~/shared/types/findingReview'
import type { RepairRecommendation } from '~~/shared/types/repair'
import type { ManualProblem } from '~~/shared/types/manualProblem'
import type { AccessibilityCheckResults, PDFReportKind } from '~~/shared/types/accessibility'
import type { EvaluationSnapshot } from '~~/shared/types/evaluation'
import { newReportingNotes, normalizeReportingNotes } from '~~/shared/utils/reportingNotes'
import { HISTORY_FULL } from '~~/app/composables/useEvaluation'
import { scanMatchesSample, validateEvaluation, newEvaluation } from '~~/shared/utils/evaluation'
import { MAX_FINDING_REVIEWS, normalizeFindingReviews } from '~~/shared/utils/findingReviews'
import { MAX_REPAIRS, normalizeRepairs } from '~~/shared/utils/repairs'
import { MAX_MANUAL_PROBLEMS, normalizeManualProblems } from '~~/shared/utils/manualProblems'
import { normalizeAssessments } from '~~/shared/utils/manualAssessments'
import { groupedReport } from '~~/app/utils/groupedReport'
import { MAX_REPORT_HISTORY, MAX_ASSESSMENT_HISTORY } from '~~/shared/utils/savedEvaluation'
import { EVALUATION_STEPS } from '~~/app/utils/evaluationSteps'
import type { EvaluationStep } from '~~/app/utils/evaluationSteps'
import { ExclamationTriangleIcon } from '@heroicons/vue/24/outline'

const { isLoading, loadingStep, results, error, partialFailures, checkAccessibility, applyGroupingDecision, isGrouping, groupingError, setResults, resetTest } = useAccessibilityCheck()
const { url, selectedTools, selectedRunners, wcagLevel, handleFormSubmit, exportReport, handlePDFGeneration } = useAccessibilityForm()
const mode = ref('quick')
// A full evaluation is shown one step at a time. Hidden steps keep their drafts.
const step = ref<EvaluationStep>('plan')
const reviewView = ref<'findings' | 'criteria'>('findings')
const reportView = ref<'preview' | 'notes' | 'details'>('preview')
const mainContent = ref<HTMLElement | null>(null)
const stepHeading = ref<HTMLElement | null>(null)
const goTo = async (value: EvaluationStep) => {
  step.value = value
  await nextTick()
  stepHeading.value?.focus()
}
const inStep = (value: EvaluationStep) => mode.value === 'evaluation' && step.value === value
const nextStep = computed(() => EVALUATION_STEPS[EVALUATION_STEPS.indexOf(step.value) + 1])
const { scanHistory, detachBatch, forgetBatch, rememberedBatch, reconnectBatch, currentRunIds, batchJob, batchReport, batchError, batchMatches, startBatch, retryBatch, refreshBatch, drawSamples, evaluation, scans, busySampleId, busy: evaluationBusy, error: evaluationError, sampleErrors, currentScan, scanSample, buildReport } = useEvaluation()
const assessments = ref<ManualAssessment[]>([])
const assessmentHistory = ref<ManualAssessment[]>([])
const reportHistory = ref<AccessibilityCheckResults[]>([])
const evaluationReport = ref<AccessibilityCheckResults | null>(null)
const reporting = ref(newReportingNotes())
const reviewPending = ref(false)
const manualPending = ref(false)
const findingReviews = ref<FindingReview[]>([])
const repairs = ref<RepairRecommendation[]>([])
const manualProblems = ref<ManualProblem[]>([])
const findingPending = ref(false)
const pendingEdits = computed(() => manualPending.value || reviewPending.value || findingPending.value)
const savedDetached = ref(false)
const workspaceError = ref<string | null>(null)
const saved = useSavedEvaluations(() => ({ evaluation: evaluation.value, reporting: reporting.value, assessments: assessments.value, assessmentHistory: assessmentHistory.value, findingReviews: findingReviews.value, repairs: repairs.value, manualProblems: manualProblems.value, sampleErrors: sampleErrors.value, scans: scans.value, scanHistory: scanHistory.value, report: evaluationReport.value, reportHistory: reportHistory.value, tools: selectedTools.value, runners: selectedRunners.value }), (value) => {
  detachBatch()
  evaluation.value = value.evaluation
  sampleErrors.value = value.sampleErrors ?? {}
  scans.value = value.scans
  scanHistory.value = value.scanHistory
  reporting.value = normalizeReportingNotes(value.reporting)
  assessments.value = value.assessments
  assessmentHistory.value = value.assessmentHistory
  findingReviews.value = value.findingReviews ?? []
  repairs.value = value.repairs ?? []
  manualProblems.value = value.manualProblems ?? []
  reportHistory.value = value.reportHistory
  evaluationReport.value = value.report
  selectedTools.value = value.tools
  selectedRunners.value = value.runners
  savedDetached.value = true
  mode.value = 'evaluation'
  resetTest()
  if (value.report) setResults(value.report)
  reviewView.value = 'findings'
  reportView.value = 'preview'
  void goTo(value.report ? 'review' : 'samples')
}, () => {
  detachBatch()
  evaluation.value = newEvaluation()
  sampleErrors.value = {}
  scans.value = {}
  scanHistory.value = []
  reporting.value = newReportingNotes()
  reviewPending.value = false
  assessments.value = []
  assessmentHistory.value = []
  findingReviews.value = []
  repairs.value = []
  manualProblems.value = []
  findingPending.value = false
  reportHistory.value = []
  evaluationReport.value = null
  manualPending.value = false
  workspaceError.value = null
  resetTest()
  reviewView.value = 'findings'
  reportView.value = 'preview'
  void goTo('plan')
})
// Closing or reloading the tab must not silently discard work that was never saved.
const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
  if (saved.dirty.value || pendingEdits.value || saved.busy.value) event.preventDefault()
}
onMounted(async () => {
  window.addEventListener('beforeunload', warnBeforeLeaving)
  // Opening an evaluation forgets the scan job, so read it first. A job that is still remembered is newer than the saved copy.
  const job = rememberedBatch()
  const reopened = await saved.reopen()
  if (job) await reconnectBatch(job, reopened)
})
const saveEvaluation = async () => {
  await saved.save()
  if (saved.status.value === 'saved') forgetBatch()
}
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnBeforeLeaving))
const explain = (message: string | null) => message === HISTORY_FULL ? $t('saved_history_full') : message
const shownSampleErrors = computed(() => Object.fromEntries(Object.entries(sampleErrors.value).map(([id, message]) => [id, explain(message)!])))
const runIdsBySample = computed(() => Object.fromEntries(evaluation.value.samples.map(sample => [sample.id, currentRunIds(sample.id, selectedTools.value, selectedRunners.value)])))
const assessmentReport = computed(() => evaluationReport.value?.evidence.grouping ? groupedReport(readonly(evaluationReport.value)) : null)
const publishEvaluationReport = (report: AccessibilityCheckResults) => {
  const old = evaluationReport.value
  const signature = (report: AccessibilityCheckResults) => report.evidence.runs.map(run => run.id).sort().join(',')
  if (old && signature(old) !== signature(report)) {
    if (reportHistory.value.length >= MAX_REPORT_HISTORY) {
      workspaceError.value = $t('saved_history_full')
      return
    }
    reportHistory.value.push(JSON.parse(JSON.stringify(old)))
  }
  const next = JSON.parse(JSON.stringify(report)) as AccessibilityCheckResults
  if (next.evidence.evaluation) {
    next.evidence.evaluation.manualAssessments = normalizeAssessments(assessments.value)
    next.evidence.evaluation.findingReviews = normalizeFindingReviews(findingReviews.value)
    next.evidence.evaluation.repairs = normalizeRepairs(repairs.value)
    next.evidence.evaluation.manualProblems = normalizeManualProblems(manualProblems.value)
    next.evidence.evaluation.reporting = normalizeReportingNotes(reporting.value)
  }
  evaluationReport.value = next
  setResults(next)
}
// Reviews and recommendations are appended to their history and applied to the open report at once; its evidence is not changed.
const applyToReport = (change: Pick<EvaluationSnapshot, 'findingReviews' | 'repairs' | 'manualProblems'>) => {
  const current = toRaw(evaluationReport.value)!
  const next = { ...current, evidence: { ...current.evidence, evaluation: { ...current.evidence.evaluation!, ...change } } }
  evaluationReport.value = next
  setResults(next)
}
const recordFindingReview = (review: FindingReview) => {
  workspaceError.value = null
  if (!evaluationReport.value?.evidence.evaluation) return
  if (findingReviews.value.length >= MAX_FINDING_REVIEWS) {
    workspaceError.value = $t('finding_review_full')
    return
  }
  findingReviews.value = [...findingReviews.value, review]
  applyToReport({ findingReviews: normalizeFindingReviews(findingReviews.value) })
}
const recordRepair = (repair: RepairRecommendation) => {
  workspaceError.value = null
  if (!evaluationReport.value?.evidence.evaluation) return
  if (repairs.value.length >= MAX_REPAIRS) {
    workspaceError.value = $t('repair_full')
    return
  }
  repairs.value = [...repairs.value, repair]
  applyToReport({ repairs: normalizeRepairs(repairs.value) })
}
const recordManualProblem = (problem: ManualProblem) => {
  workspaceError.value = null
  if (!evaluationReport.value?.evidence.evaluation) return
  if (manualProblems.value.length >= MAX_MANUAL_PROBLEMS) {
    workspaceError.value = $t('problem_full')
    return
  }
  manualProblems.value = [...manualProblems.value, problem]
  applyToReport({ manualProblems: normalizeManualProblems(manualProblems.value) })
}
const historyReady = () => {
  workspaceError.value = null
  if (reportHistory.value.length >= MAX_REPORT_HISTORY) {
    workspaceError.value = $t('saved_history_full')
    return false
  }
  return true
}
const jobProgress = ref<{ focus: () => void } | null>(null)
const startEvaluationBatch = async () => {
  if (!historyReady()) return
  const previous = batchJob.value?.id
  const started = startBatch(selectedTools.value, selectedRunners.value)
  // The progress appears above the list, so bring it into view as soon as there is something to show.
  const stop = watch([() => batchJob.value?.id, batchError], async ([id, problem]) => {
    if (id === previous && !problem) return
    await nextTick()
    jobProgress.value?.focus()
  })
  await started
  stop()
}
const startSampleScan = (id: string) => {
  if (historyReady()) void scanSample(id, selectedTools.value, selectedRunners.value)
}
const sampleStatuses = computed(() => Object.fromEntries(evaluation.value.samples.map((sample) => {
  if (batchJob.value && batchMatches(selectedTools.value, selectedRunners.value)) {
    const statuses = batchJob.value.tasks.filter(task => task.sampleId === sample.id).map(task => task.attempts[task.attempts.length - 1]!.status)
    const found = batchJob.value.tasks.filter(task => task.sampleId === sample.id).reduce((total, task) => total + (task.attempts[task.attempts.length - 1]!.violations ?? 1), 0)
    const status = statuses.includes('running') ? 'scanning' : statuses.includes('queued') ? 'queued' : statuses.every(status => status === 'completed') ? (found ? 'scanned' : 'scanned_clean') : statuses.includes('completed') ? 'partial' : statuses.includes('failed') ? 'failed' : 'manual'
    return [sample.id, status]
  }
  return [sample.id, busySampleId.value === sample.id ? 'scanning' : currentScan(sample, selectedTools.value, selectedRunners.value) ? (scans.value[sample.id]!.results.evidence.observations.some(item => item.outcome === 'violation') ? 'scanned' : 'scanned_clean') : scans.value[sample.id]?.status === 'partial' && scanMatchesSample(scans.value[sample.id], sample, evaluation.value.targetStandard, selectedTools.value, selectedRunners.value) ? 'partial' : scans.value[sample.id] ? 'stale' : sampleErrors.value[sample.id] || failureReasons.value[sample.id]!.length ? 'failed' : sample.preparation === 'manual' ? 'manual' : 'unscanned']
})))
// The scan attempts that explain a failed or partial sample: from the running job, or from the open report after reopening.
const failureReasons = computed(() => {
  const report = evaluationReport.value?.evidence.evaluation
  const live = batchJob.value && batchMatches(selectedTools.value, selectedRunners.value)
  const tasks = live ? batchJob.value!.tasks : report?.execution?.tasks ?? []
  return Object.fromEntries(evaluation.value.samples.map((sample) => {
    const scanned = live || report?.samples.some(item => item.id === sample.id && item.url === sample.url.trim() && item.state.id === sample.state.id)
    const failed = !scanned || sampleErrors.value[sample.id] || currentScan(sample, selectedTools.value, selectedRunners.value)
      ? []
      : tasks.filter(task => task.sampleId === sample.id).flatMap((task) => {
          const attempt = task.attempts[task.attempts.length - 1]!
          return attempt.status === 'failed' ? [{ engine: engineLabel(task.key), text: $t('scan_failure_' + (attempt.failure ?? 'engine')) + (attempt.error ? ' (' + attempt.error + ')' : '') }] : []
        })
    const all = failed.length === tasks.filter(task => task.sampleId === sample.id).length
    const texts = [...new Set(failed.map(item => item.text))]
    // One cause for every engine needs no engine names.
    return [sample.id, all && texts.length === 1 ? texts : failed.map(item => item.engine + ': ' + item.text)]
  }))
})
const nothingScanned = computed(() => !!results.value?.evidence.evaluation && !results.value.evidence.runs.length)
const canBuildEvaluation = computed(() => {
  try {
    validateEvaluation(evaluation.value)
    return true
  } catch { return false }
})
const workflowReviewReady = computed(() => {
  const report = evaluationReport.value
  if (!report?.evidence.evaluation) return false
  try {
    return JSON.stringify(validateEvaluation(evaluation.value)) === JSON.stringify(validateEvaluation(report.evidence.evaluation))
      && JSON.stringify(normalizeAssessments(assessments.value)) === JSON.stringify(normalizeAssessments(report.evidence.evaluation.manualAssessments))
      && JSON.stringify(Object.values(runIdsBySample.value).flat().sort()) === JSON.stringify(report.evidence.runs.map(run => run.id).sort())
  } catch { return false }
})
// The open report is a snapshot. Say so when the evaluation has moved on since it was built.
const reportOutdated = computed(() => {
  if (!results.value?.evidence.evaluation || results.value.evidence.evaluation.id !== evaluation.value.id) return false
  try {
    return !workflowReviewReady.value || JSON.stringify(normalizeReportingNotes(reporting.value)) !== JSON.stringify(normalizeReportingNotes(results.value.evidence.evaluation.reporting))
  } catch { return true }
})
const inspected = ref<{ findingId: string } | null>(null)
// The finding itself takes the focus, so its step must be visible first.
const inspectFinding = async (findingId: string) => {
  step.value = 'review'
  reviewView.value = 'findings'
  await nextTick()
  inspected.value = { findingId }
}
const scanSettings = computed(() => [selectedTools.value.includes('axe') ? 'Axe-core' : '', selectedTools.value.includes('pa11y') ? 'Pa11y (' + selectedRunners.value.map(runner => runner === 'htmlcs' ? 'HTML CodeSniffer' : 'Axe-core').join(', ') + ')' : ''].filter(Boolean).join(', ') || '—')
const stepHints = computed(() => {
  const statuses = Object.values(sampleStatuses.value)
  const count = statuses.filter(status => ['scanned', 'scanned_clean'].includes(status)).length
  return {
    samples: statuses.some(status => ['scanning', 'queued'].includes(status)) ? $t('step_scanning') : evaluation.value.samples.some(sample => sample.url) ? $t('step_scanned', { count, total: statuses.length }) : '',
    review: manualPending.value || findingPending.value ? $t('step_draft') : '',
    report: reviewPending.value ? $t('step_draft') : reportOutdated.value ? $t('step_outdated') : '',
  }
})
const buildEvaluationReport = async () => {
  if (!historyReady()) return
  const report = await buildReport(selectedTools.value, selectedRunners.value, evaluationReport.value ? readonly(evaluationReport.value) : null)
  if (!report) return
  publishEvaluationReport(report)
  if (step.value === 'samples') await goTo('review')
}
watch(mode, (value) => {
  resetTest()
  if (value === 'evaluation' && evaluationReport.value) setResults(evaluationReport.value)
}, { flush: 'sync' })
watch(results, (value) => {
  if (value?.evidence.evaluation?.id === evaluation.value.id && toRaw(value) !== toRaw(evaluationReport.value)) evaluationReport.value = toRaw(value) as AccessibilityCheckResults
})
watch(batchReport, (report) => {
  if (report)
    publishEvaluationReport(report)
})
watch(() => batchJob.value?.id, () => {
  if (!batchJob.value)
    return
  savedDetached.value = false
  selectedTools.value = [...batchJob.value.tools]
  selectedRunners.value = [...batchJob.value.runners]
  mode.value = 'evaluation'
  step.value = 'samples'
})
useHead({
  title: () => $t('page_title'),
  meta: [
    { name: 'description', content: () => $t('page_description') },
  ],
})
interface SelectedError {
  violation: CombinedResultItem
  node: ViolationNode
  toolName: string
}
const selectedError = ref<SelectedError | null>(null)
const onFormSubmit = () => {
  handleFormSubmit((url, tools, standard, runners) => checkAccessibility(url, tools, standard, runners))
}
const exportError = ref<string | null>(null)
const exportDone = ref<string | null>(null)
// One export at a time; the file is built in the background, so the editor stays usable meanwhile.
const exportBusy = ref<'json' | 'csv' | 'pdf' | null>(null)
const runExport = async (kind: 'json' | 'csv' | 'pdf', create: () => Promise<string | null>, fallback: string) => {
  if (exportBusy.value) return
  exportBusy.value = kind
  exportError.value = null
  exportDone.value = null
  try {
    exportDone.value = await create()
  } catch (cause) {
    console.error('Export error:', cause)
    exportError.value = kind === 'pdf' && cause instanceof Error && cause.message ? cause.message : fallback
  } finally {
    exportBusy.value = null
  }
}
const onExportReport = (format: 'json' | 'csv') => runExport(format, () => exportReport(format, results.value), $t('export_data_error'))
const onPDFGeneration = (kind: PDFReportKind) => runExport('pdf', () => handlePDFGeneration(results.value, kind), $t('pdf_generation_error'))
// Buttons are disabled while work runs, which drops the keyboard focus. Give it back when nothing else has taken it.
const working = computed(() => isLoading.value || evaluationBusy.value || isGrouping.value || saved.busy.value || !!exportBusy.value)
let focusBefore: HTMLElement | null = null
watch(working, async (busy) => {
  if (busy) {
    focusBefore = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    return
  }
  const previous = focusBefore
  focusBefore = null
  // The browser drops the focus of a disabled button when it draws the page, which can be after short work has ended.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  if (document.activeElement === document.body && previous?.isConnected) previous.focus({ preventScroll: true })
}, { flush: 'sync' })
// Provide error selection method to child components
const selectError = (errorData: SelectedError) => {
  selectedError.value = errorData
}
provide('selectError', selectError)
</script>

<template>
  <div class="min-h-screen bg-gradient-to-br from-blue-50 via-white to-indigo-50">
    <a
      href="#main"
      class="fixed left-4 top-4 z-[60] -translate-y-24 rounded bg-white px-4 py-2 font-semibold text-indigo-800 shadow-lg focus:translate-y-0"
      data-skip-link
      @click.prevent="mainContent?.focus()"
    >{{ $t('skip_to_content') }}</a>
    <header class="bg-white/80 backdrop-blur-md border-b border-gray-200 sticky top-0 z-50">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex flex-wrap items-center justify-between gap-2 py-4">
          <div class="flex items-center space-x-3">
            <div
              aria-hidden="true"
              class="w-10 h-10 bg-gradient-to-r from-blue-700 to-indigo-700 rounded-lg flex items-center justify-center"
            >
              <span class="text-white font-bold text-lg">W</span>
            </div>
            <div>
              <h1 class="text-xl font-bold text-gray-900">
                {{ $t('wcag_checker') }}
              </h1>
              <p class="text-sm text-gray-600">
                {{ $t('accessibility_compliance_audit') }}
              </p>
            </div>
          </div>
          <LanguageSwitcher />
        </div>
      </div>
    </header>

    <main
      id="main"
      ref="mainContent"
      tabindex="-1"
      class="scroll-mt-28 focus:outline-none max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8"
    >
      <fieldset
        class="mb-5 flex flex-wrap gap-4"
        :disabled="isLoading || evaluationBusy || isGrouping || pendingEdits || saved.busy.value"
      >
        <legend class="sr-only">
          {{ $t('eval_mode') }}
        </legend>
        <label class="flex items-center gap-2"><input
          v-model="mode"
          type="radio"
          value="quick"
        >{{ $t('eval_quick') }}</label>
        <label class="flex items-center gap-2"><input
          v-model="mode"
          type="radio"
          value="evaluation"
        >{{ $t('eval_title') }}</label>
      </fieldset>
      <EvaluationSavedProgress
        v-if="mode === 'evaluation'"
        :name="evaluation.name"
        :entries="saved.entries.value"
        :bytes="saved.bytes.value"
        :busy="evaluationBusy || isGrouping || saved.busy.value"
        :dirty="saved.dirty.value"
        :error="saved.error.value"
        :status="saved.status.value"
        :pending="pendingEdits"
        :secured="saved.secured.value"
        :continued-from="saved.continuedFrom.value"
        :samples="evaluation.samples.length"
        :history="{ scans: scanHistory.length, reports: reportHistory.length, assessments: assessmentHistory.length }"
        @refresh="saved.refreshList"
        @save="saveEvaluation"
        @open="saved.load"
        @remove="saved.remove"
        @backup="saved.backup"
        @import="saved.importFile"
        @discard="saved.discard"
        @download="saved.download"
        @continue="saved.continueCopy"
      />
      <p
        v-if="workspaceError"
        role="alert"
        class="mb-4 text-sm text-red-800"
      >
        {{ workspaceError }}
      </p>
      <template v-if="mode === 'evaluation'">
        <EvaluationStepNav
          v-model="step"
          :hints="stepHints"
        />
        <div class="mb-5">
          <h2
            ref="stepHeading"
            tabindex="-1"
            class="scroll-mt-28 text-2xl font-bold text-gray-900"
            data-step-heading
          >
            {{ $t('step_' + step) }}
          </h2>
          <p class="mt-1 text-gray-700">
            {{ $t('step_help_' + step) }}
          </p>
        </div>
        <EvaluationPlanEditor
          v-show="step === 'plan'"
          v-model="evaluation"
          :busy="evaluationBusy || isGrouping || saved.busy.value || pendingEdits"
        >
          <FormWcagLevelSelector
            v-model="evaluation.targetStandard"
            :disabled="evaluationBusy || isGrouping"
          />
        </EvaluationPlanEditor>
        <EvaluationJobProgress
          v-if="batchJob || batchError"
          v-show="step === 'samples'"
          ref="jobProgress"
          :job="batchJob"
          :error="explain(batchError)"
          :busy="evaluationBusy || isGrouping || saved.busy.value"
          @retry="retryBatch"
          @refresh="refreshBatch"
        />
        <EvaluationSampleEditor
          v-show="step === 'samples'"
          :key="evaluation.id"
          v-model="evaluation"
          :busy="evaluationBusy || isGrouping || saved.busy.value || pendingEdits"
          :busy-sample-id="busySampleId"
          :statuses="sampleStatuses"
          :sample-errors="shownSampleErrors"
          :failures="failureReasons"
          :error="evaluationError"
          :can-build="canBuildEvaluation"
          :settings="scanSettings"
          @scan="startSampleScan"
          @build="buildEvaluationReport"
          @batch="startEvaluationBatch"
          @draw="drawSamples"
        >
          <FormToolSelector
            v-model="selectedTools"
            :selected-runners="selectedRunners"
            :disabled="evaluationBusy || isGrouping"
            @update:selected-runners="selectedRunners = $event"
          />
        </EvaluationSampleEditor>
        <div
          v-if="reportOutdated && ['review', 'report'].includes(step)"
          class="mb-5 space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
          data-report-outdated
        >
          <p>{{ $t('report_outdated') }}</p>
          <button
            type="button"
            :disabled="!canBuildEvaluation || evaluationBusy || isGrouping || saved.busy.value || pendingEdits"
            class="rounded border border-amber-800 bg-white px-3 py-2 font-medium disabled:opacity-50"
            data-update-report
            @click="buildEvaluationReport"
          >
            {{ $t('step_update_report') }}
          </button>
          <p
            v-if="evaluationError"
            role="alert"
            class="text-red-800"
          >
            {{ evaluationError }}
          </p>
        </div>
        <EvaluationViewSwitch
          v-if="step === 'review'"
          v-model="reviewView"
          :views="['findings', 'criteria'] as const"
          :label="$t('step_review')"
        />
        <EvaluationViewSwitch
          v-if="step === 'report'"
          v-model="reportView"
          :views="['preview', 'notes', 'details'] as const"
          :label="$t('step_report')"
        />
        <div
          v-if="(!results || nothingScanned) && (step === 'review' && reviewView === 'findings' || step === 'report' && reportView !== 'notes')"
          class="space-y-3 rounded-xl border border-gray-200 bg-white p-6"
          data-no-results
        >
          <p>{{ $t(results ? 'step_nothing_scanned' : 'step_no_results') }}</p>
          <button
            type="button"
            class="rounded border border-gray-400 px-4 py-2 text-sm"
            @click="goTo('samples')"
          >
            {{ $t('step_go', { step: $t('step_samples') }) }}
          </button>
        </div>
      </template>
      <FormAccessibilityCheck
        v-else
        v-model:url="url"
        v-model:selected-tools="selectedTools"
        v-model:selected-runners="selectedRunners"
        v-model:wcag-level="wcagLevel"
        :is-loading="isLoading"
        @submit="onFormSubmit"
      />

      <EvaluationAssessmentEditor
        v-if="mode === 'evaluation'"
        v-show="step === 'review' && reviewView === 'criteria'"
        :key="evaluation.id"
        v-model="assessments"
        :evaluation="evaluation"
        :run-ids="runIdsBySample"
        :report="assessmentReport"
        :busy="evaluationBusy || isGrouping || saved.busy.value || reviewPending || assessmentHistory.length >= MAX_ASSESSMENT_HISTORY"
        @archive="assessmentHistory.push($event)"
        @pending="manualPending = $event"
      />
      <p
        v-if="inStep('review') && assessmentHistory.length >= MAX_ASSESSMENT_HISTORY"
        class="mt-3 text-sm text-amber-800"
      >
        {{ $t('manual_history_full') }}
      </p>

      <EvaluationReportingEditor
        v-if="mode === 'evaluation'"
        v-show="step === 'report' && reportView === 'notes'"
        :key="evaluation.id"
        v-model="reporting"
        :report="assessmentReport"
        :ready="workflowReviewReady"
        :busy="evaluationBusy || isGrouping || saved.busy.value || manualPending"
        @pending="reviewPending = $event"
      />

      <LoadingIndicator
        v-if="isLoading"
        :step="loadingStep"
      />

      <!-- Results Section -->
      <div
        v-if="results && !isLoading"
        :class="{ 'mt-8': mode === 'quick' }"
      >
        <div
          v-if="partialFailures && !results.evidence.evaluation"
          role="alert"
          class="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"
          data-partial-scan
        >
          <h3 class="font-semibold">
            {{ $t('scan_partial_title') }}
          </h3>
          <p>{{ $t('scan_partial_help') }}</p>
          <p class="mt-2 [overflow-wrap:anywhere]">
            {{ partialFailures }}
          </p>
        </div>
        <ExportReportSection
          v-if="mode === 'evaluation'"
          v-show="step === 'report' && reportView === 'preview'"
          class="mb-6"
          :busy="exportBusy"
          :error="exportError"
          :done="exportDone"
          @export="onExportReport"
          @generate-pdf="onPDFGeneration"
        />
        <ReportWorkingReport
          v-if="results.evidence.evaluation && results.evidence.grouping && inStep('report') && reportView === 'preview'"
          :results="results"
          @inspect="inspectFinding"
        />
        <EvaluationReportScope
          v-if="results.evidence.evaluation && inStep('report') && reportView === 'details'"
          :results="results"
        />
        <ReportAccessibilitySummary
          v-if="mode === 'quick' || inStep('report') && reportView === 'details'"
          :results="results"
        />

        <div
          v-show="mode === 'quick' || step === 'review' && reviewView === 'findings'"
          class="space-y-8"
        >
          <div class="bg-white rounded-xl shadow-sm border border-gray-200">
            <div class="px-6 py-4 border-b border-gray-200">
              <h3 class="text-lg font-semibold text-gray-900 flex items-center">
                <span class="w-2 h-2 bg-purple-500 rounded-full mr-3" />
                {{ $t('accessibility_results') }}
                <span
                  v-if="results.evidence.runs.length"
                  class="ml-2 text-sm text-gray-500 font-normal"
                >
                  ({{ [...new Set(results.evidence.runs.map(run => run.tool))].map(tool => tool.charAt(0).toUpperCase() + tool.slice(1)).join(' + ') }})
                </span>
              </h3>
              <p class="text-sm text-gray-600 mt-1">
                {{ $t('combined_results_description') }}
              </p>
            </div>
            <div class="p-6">
              <ReportGroupedAccessibility
                v-if="results.evidence.grouping"
                :results="results"
                :busy="isGrouping || evaluationBusy"
                :error="groupingError"
                :inspect="inspected"
                @decision="applyGroupingDecision($event, !savedDetached)"
                @review="recordFindingReview"
                @repair="recordRepair"
                @problem="recordManualProblem"
                @pending="findingPending = $event"
              />
              <ReportAccessibility
                v-else
                :violations="results.combined.violations"
                :warnings="results.combined.warnings"
                :passed="results.combined.passed"
              />
            </div>
          </div>

          <ExportReportSection
            v-if="mode === 'quick'"
            :busy="exportBusy"
            :error="exportError"
            :done="exportDone"
            @export="onExportReport"
            @generate-pdf="onPDFGeneration"
          />
        </div>
      </div>

      <button
        v-if="mode === 'evaluation' && nextStep"
        type="button"
        class="mt-6 rounded bg-indigo-700 px-5 py-3 font-semibold text-white"
        data-next-step
        @click="goTo(nextStep)"
      >
        {{ $t('step_next', { step: $t('step_' + nextStep) }) }}
      </button>

      <!-- Error Message -->
      <div
        v-if="error && !isLoading"
        class="mb-8"
      >
        <div class="bg-red-50 border border-red-200 rounded-xl p-6">
          <div class="flex items-center">
            <ExclamationTriangleIcon class="w-6 h-6 text-red-600 mr-3" />
            <div>
              <h3 class="text-lg font-semibold text-red-800">
                {{ $t('error') }}
              </h3>
              <p class="text-red-700">
                {{ error }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </main>

    <footer class="bg-white border-t border-gray-200 mt-16">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div class="text-center text-gray-600">
          <p>&copy; {{ new Date().getFullYear() }} {{ $t('footer_text') }}</p>
        </div>
      </div>
    </footer>

    <ReportErrorDetailModal
      :is-open="selectedError !== null"
      :error="selectedError || undefined"
      @close="selectedError = null"
    />
  </div>
</template>

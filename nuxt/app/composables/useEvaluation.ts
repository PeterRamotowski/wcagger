import { computed, ref, getCurrentScope, onScopeDispose } from 'vue'
import type { DeepReadonly } from 'vue'
import type { ApiResponse, AccessibilityCheckResults } from '~~/shared/types/accessibility'
import type { EvaluationJob } from '~~/shared/types/evaluationJob'
import type { Evaluation, EvaluationSample, SampleScan } from '~~/shared/types/evaluation'
import { MAX_SCAN_HISTORY } from '~~/shared/utils/savedEvaluation'
import { emptyEvaluationReport } from '~~/shared/utils/manualAssessments'
import { newEvaluation, scanMatchesSample, validateEvaluation } from '~~/shared/utils/evaluation'
import { apiErrorMessage, apiProblem, engineFailureText } from '~~/shared/utils/apiProblem'

// The page replaces this marker with a translated explanation.
export const HISTORY_FULL = 'history-full'

export function useEvaluation() {
  const evaluation = ref(newEvaluation())
  const scans = ref<Record<string, SampleScan>>({})
  const scanHistory = ref<SampleScan[]>([])
  const archiveScan = (sampleId: string) => {
    const old = scans.value[sampleId]
    if (!old) return
    const key = (scan: SampleScan) => scan.results.evidence.runs.map(run => run.id).sort().join(',')
    if (!scanHistory.value.some(scan => key(scan) === key(old))) {
      if (scanHistory.value.length >= MAX_SCAN_HISTORY) throw new Error(HISTORY_FULL)
      scanHistory.value.push(JSON.parse(JSON.stringify(old)))
    }
  }
  // The tab finds its scan job again after a reload. A job marked as saved is already part of the saved evaluation, so only new attempts are taken from it.
  const rememberBatch = (id: string, saved = false) => {
    try {
      sessionStorage.setItem('wcagger-evaluation-job', id + (saved ? '|saved' : ''))
    } catch { /* Storage may be disabled. */ }
  }
  const forgetBatch = () => {
    try {
      sessionStorage.removeItem('wcagger-evaluation-job')
    } catch { /* Storage may be disabled. */ }
  }
  const rememberedBatch = () => {
    try {
      return sessionStorage.getItem('wcagger-evaluation-job')
    } catch { return null }
  }
  const detachBatch = () => {
    clearTimeout(pollTimer)
    refreshVersion++
    batchJob.value = null
    batchReport.value = null
    batchError.value = null
    forgetBatch()
  }
  const busySampleId = ref<string | null>(null)
  const isBuilding = ref(false)
  const isSelecting = ref(false)
  const error = ref<string | null>(null)
  const sampleErrors = ref<Record<string, string>>({})
  const batchJob = ref<EvaluationJob | null>(null)
  const batchReport = ref<AccessibilityCheckResults | null>(null)
  const batchError = ref<string | null>(null)
  const startingBatch = ref(false)
  const batchBusy = computed(() => startingBatch.value || (!!batchJob.value && ['queued', 'running'].includes(batchJob.value.status)))
  const busy = computed(() => !!busySampleId.value || isBuilding.value || isSelecting.value || batchBusy.value)
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let refreshVersion = 0
  const batchMatches = (tools: string[], runners: string[]) => !!batchJob.value && evaluation.value.id === batchJob.value.evaluation.id
    && evaluation.value.samples.length === batchJob.value.evaluation.samples.length
    && evaluation.value.samples.every((sample) => {
      const captured = batchJob.value!.evaluation.samples.find(item => item.id === sample.id)
      // Manual states are retained but never treated as scan evidence.
      return captured && sample.preparation === captured.preparation && sample.url.trim() === captured.url && sample.state.id === captured.state.id && sample.state.description.trim() === captured.state.description
    }) && evaluation.value.targetStandard === batchJob.value.evaluation.targetStandard
    && [...tools].sort().join(',') === [...batchJob.value.tools].sort().join(',')
    && (!tools.includes('pa11y') || [...runners].sort().join(',') === [...batchJob.value.runners].sort().join(','))
  const refreshBatch = async () => {
    const id = batchJob.value?.id
    if (!id || disposed)
      return
    clearTimeout(pollTimer)
    const version = ++refreshVersion
    try {
      const job = await $fetch<EvaluationJob>('/api/evaluation-jobs/' + id, { timeout: 15000 })
      if (disposed || batchJob.value?.id !== id || version !== refreshVersion)
        return
      batchJob.value = job
      batchError.value = null
      if (['queued', 'running'].includes(job.status))
        pollTimer = setTimeout(refreshBatch, 1500)
      else {
        const report = await $fetch<AccessibilityCheckResults>('/api/evaluation-jobs/' + id + '/report', { timeout: 15000 })
        if (disposed || batchJob.value?.id !== id || version !== refreshVersion)
          return
        batchReport.value = report
        for (const sample of job.evaluation.samples.filter(sample => report.evidence.evaluation!.scannedSampleIds.includes(sample.id) || report.evidence.evaluation!.partiallyScannedSampleIds?.includes(sample.id))) {
          const runs = report.evidence.runs.filter(run => run.sampleId === sample.id)
          const ids = new Set(runs.map(run => run.id))
          if (scans.value[sample.id] && JSON.stringify(scans.value[sample.id]!.results.evidence.runs.map(run => run.id)) !== JSON.stringify(runs.map(run => run.id))) archiveScan(sample.id)
          scans.value[sample.id] = { status: report.evidence.evaluation!.partiallyScannedSampleIds?.includes(sample.id) ? 'partial' : 'complete', sample: structuredClone(sample), standard: job.evaluation.targetStandard, tools: [...job.tools], runners: [...job.runners], results: { ...report, url: sample.url, evidence: { schemaVersion: 1, sample, runs, observations: report.evidence.observations.filter(item => ids.has(item.runId)) } } }
        }
      }
    } catch (cause) {
      if (disposed || batchJob.value?.id !== id || version !== refreshVersion)
        return
      batchError.value = apiErrorMessage(cause, 'Could not refresh the batch scan')
      if (cause && typeof cause === 'object' && 'statusCode' in cause && [404, 410].includes(Number(cause.statusCode))) {
        batchJob.value = null
        forgetBatch()
        return
      }
      pollTimer = setTimeout(refreshBatch, 5000)
    }
  }
  const startBatch = async (tools: string[], runners: string[]) => {
    if (busy.value)
      return
    startingBatch.value = true
    batchError.value = null
    refreshVersion++
    clearTimeout(pollTimer)
    try {
      const snapshot = validateEvaluation(evaluation.value)
      if (scanHistory.value.length + Object.keys(scans.value).length > MAX_SCAN_HISTORY) throw new Error(HISTORY_FULL)
      const job = await $fetch<EvaluationJob>('/api/evaluation-jobs', { method: 'POST', body: { evaluation: snapshot, tools, runners } })
      batchJob.value = job
      batchReport.value = null
      rememberBatch(job.id)
      await refreshBatch()
    } catch (cause) {
      batchError.value = cause instanceof Error && cause.message === HISTORY_FULL ? HISTORY_FULL : apiErrorMessage(cause, 'Could not start the batch scan')
    } finally {
      startingBatch.value = false
    }
  }
  const retryBatch = async () => {
    if (busy.value || !batchJob.value)
      return
    startingBatch.value = true
    batchError.value = null
    try {
      batchJob.value = await $fetch<EvaluationJob>('/api/evaluation-jobs/' + batchJob.value.id + '/retry', { method: 'POST' })
      // Saving forgets the job. A retry after that brings it back, without its older settings.
      if (!rememberedBatch()) rememberBatch(batchJob.value.id, true)
      await refreshBatch()
    } catch (cause) {
      batchError.value = apiErrorMessage(cause, 'Could not retry failed scans')
    } finally {
      startingBatch.value = false
    }
  }
  // `reopened` says that the saved evaluation this job belongs to is already open again.
  const reconnectBatch = async (remembered: string, reopened: boolean) => {
    const [id, saved] = remembered.split('|') as [string, string?]
    const reconnectVersion = refreshVersion
    try {
      const job = await $fetch<EvaluationJob>('/api/evaluation-jobs/' + id)
      if (disposed || reconnectVersion !== refreshVersion || (reopened && job.evaluation.id !== evaluation.value.id))
        return
      batchJob.value = job
      if (!reopened || !saved) evaluation.value = structuredClone(job.evaluation)
      rememberBatch(id, !!saved)
      await refreshBatch()
    } catch {
      forgetBatch()
    }
  }
  if (getCurrentScope())
    onScopeDispose(() => {
      disposed = true
      refreshVersion++
      clearTimeout(pollTimer)
    })
  const currentScan = (sample: EvaluationSample, tools: string[], runners: string[]) => scanMatchesSample(scans.value[sample.id], sample, evaluation.value.targetStandard, tools, runners) && scans.value[sample.id]?.status !== 'partial'
  const scanSample = async (id: string, tools: string[], runners: string[]) => {
    if (busy.value)
      return
    const sample = evaluation.value.samples.find(item => item.id === id)
    if (!sample || sample.preparation !== 'initial-page')
      return
    if (batchJob.value) {
      clearTimeout(pollTimer)
      batchJob.value = null
      refreshVersion++
      forgetBatch()
    }
    busySampleId.value = id
    error.value = null
    sampleErrors.value = Object.fromEntries(Object.entries(sampleErrors.value).filter(([key]) => key !== id))
    let replacing = false
    try {
      archiveScan(id)
      replacing = true
      // Validate just this sample; incomplete draft rows do not block independent scans.
      const snapshot = validateEvaluation({ ...evaluation.value, samples: [sample] })
      const captured = { sample: snapshot.samples[0]!, standard: snapshot.targetStandard, tools: [...tools], runners: [...runners] }
      const response = await $fetch<ApiResponse>('/api/check-accessibility', { method: 'POST', body: { url: captured.sample.url, tools: captured.tools, standard: captured.standard, runners: captured.runners } })
      if (!response.success || !response.data)
        throw new Error(response.error || 'Sample scan failed')
      // Evidence from engines that worked is kept; the sample stays marked as partially scanned.
      scans.value[id] = { ...captured, ...(response.partial && { status: 'partial' as const }), results: response.data }
      if (response.failures?.length) sampleErrors.value[id] = engineFailureText(response.failures)
    } catch (cause) {
      // A failed replacement must not silently reuse an older successful scan.
      if (replacing) scans.value = Object.fromEntries(Object.entries(scans.value).filter(([key]) => key !== id))
      const failures = apiProblem(cause)?.failures
      sampleErrors.value[id] = cause instanceof Error && cause.message === HISTORY_FULL ? HISTORY_FULL : failures?.length ? engineFailureText(failures) : apiErrorMessage(cause, 'Sample scan failed')
    } finally {
      busySampleId.value = null
    }
  }
  const drawSamples = async () => {
    if (busy.value) return
    isSelecting.value = true
    error.value = null
    try {
      evaluation.value = await $fetch<Evaluation>('/api/evaluation-sampling', { method: 'POST', body: validateEvaluation(evaluation.value) })
    } catch (cause) {
      error.value = apiErrorMessage(cause, 'Could not select random samples')
    } finally { isSelecting.value = false }
  }
  const buildReport = async (tools: string[], runners: string[], previous?: DeepReadonly<AccessibilityCheckResults> | null): Promise<AccessibilityCheckResults | null> => {
    if (busy.value)
      return null
    isBuilding.value = true
    error.value = null
    try {
      const snapshot = validateEvaluation(evaluation.value)
      if (batchMatches(tools, runners) && batchJob.value) {
        const report = await $fetch<AccessibilityCheckResults>('/api/evaluation-jobs/' + batchJob.value.id + '/report')
        return { ...report, evidence: { ...report.evidence, sample: snapshot.samples[0]!, samples: snapshot.samples, evaluation: { ...report.evidence.evaluation!, ...snapshot } } }
      }
      const selected = snapshot.samples.filter(sample => scanMatchesSample(scans.value[sample.id], sample, snapshot.targetStandard, tools, runners))
      const runIds = selected.flatMap(sample => scans.value[sample.id]!.results.evidence.runs.map(run => run.id)).sort()
      const sameEvidence = previous?.evidence.evaluation?.id === snapshot.id && JSON.stringify(runIds) === JSON.stringify(previous.evidence.runs.map(run => run.id).sort())
      if (!selected.length) return emptyEvaluationReport(snapshot)
      const response = await $fetch<ApiResponse>('/api/evaluation-results', { method: 'POST', body: {
        ...(sameEvidence && { decisions: previous?.evidence.grouping?.decisions }),
        evaluation: snapshot, scans: selected.map(sample => ({ sampleId: sample.id, evidence: { ...scans.value[sample.id]!.results.evidence, evaluation: undefined }, partial: scans.value[sample.id]!.status === 'partial' })),
      } })
      if (!response.success || !response.data)
        throw new Error(response.error || 'Could not build evaluation report')
      if (sameEvidence && previous?.evidence.evaluation?.execution && response.data.evidence.evaluation && JSON.stringify(previous.evidence.evaluation.samples.map(sample => sample.id).sort()) === JSON.stringify(snapshot.samples.map(sample => sample.id).sort())) response.data.evidence.evaluation.execution = JSON.parse(JSON.stringify(previous.evidence.evaluation.execution))
      return response.data
    } catch (cause) {
      error.value = apiErrorMessage(cause, 'Could not build evaluation report')
      return null
    } finally {
      isBuilding.value = false
    }
  }
  const currentRunIds = (sampleId: string, tools: string[], runners: string[]) => {
    const sample = evaluation.value.samples.find(sample => sample.id === sampleId)
    if (batchMatches(tools, runners) && batchReport.value) return batchReport.value.evidence.runs.filter(run => run.sampleId === sampleId).map(run => run.id)
    return sample && scanMatchesSample(scans.value[sampleId], sample, evaluation.value.targetStandard, tools, runners) ? scans.value[sampleId]!.results.evidence.runs.map(run => run.id) : []
  }
  return { scanHistory, detachBatch, forgetBatch, rememberedBatch, reconnectBatch, currentRunIds, drawSamples, batchJob, batchReport, batchError, batchBusy, batchMatches, startBatch, retryBatch, refreshBatch, evaluation, scans, busySampleId, isBuilding, busy, error, sampleErrors, currentScan, scanSample, buildReport }
}

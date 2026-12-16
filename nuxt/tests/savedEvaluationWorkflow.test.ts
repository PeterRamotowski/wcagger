// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref, effectScope } from 'vue'
import { mount } from '@vue/test-utils'
import { IDBFactory } from 'fake-indexeddb'
import { useSavedEvaluations } from '../app/composables/useSavedEvaluations'
import { useEvaluation } from '../app/composables/useEvaluation'
import { savedFixture } from './fixtures/savedEvaluation'
import { combineEvaluationResults } from '../server/services/evaluationResultsService'
import { reportFixture } from './fixtures/groupedReport'

describe('saved progress workflow', () => {
  it('protects dirty work and imports backups as separate copies without overwriting the original', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const source = ref(savedFixture())
    let state!: ReturnType<typeof useSavedEvaluations>
    const wrapper = mount(defineComponent({ setup() {
      state = useSavedEvaluations(() => ({ evaluation: source.value.evaluation, assessments: source.value.assessments, assessmentHistory: [], scans: source.value.scans, scanHistory: [], report: source.value.report, reportHistory: [], tools: source.value.tools, runners: source.value.runners }), (value) => {
        source.value = value
      }, () => {
        source.value = savedFixture()
      })
      return () => h('div')
    } }))
    await vi.waitFor(() => expect(state.busy.value).toBe(false))
    await state.save()
    expect(state.status.value).toBe('saved')
    expect(state.bytes.value).toBeGreaterThan(0)
    const saved = state.entries.value[0]!
    source.value.evaluation.name = 'Unsaved change'
    expect(state.dirty.value).toBe(true)
    await state.load(saved.id)
    expect(state.error.value).toBe('unsaved')
    expect(source.value.evaluation.name).toBe('Unsaved change')
    state.discard()
    await state.load(saved.id)
    expect(source.value.evaluation.name).toBe('Saved assessment')
    expect(state.dirty.value).toBe(false)
    const backup = JSON.stringify(source.value)
    await state.importFile(backup)
    expect(state.status.value).toBe('imported')
    expect(state.dirty.value).toBe(true)
    await state.save()
    expect(state.entries.value).toHaveLength(2)
    expect(state.entries.value.map(entry => entry.id)).toContain(saved.id)
    wrapper.unmount()
  })
  it('opens the same saved evaluation again after a reload of the tab, until it is closed or removed', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    sessionStorage.clear()
    const tab = () => {
      const source = ref(savedFixture())
      const state = effectScope().run(() => useSavedEvaluations(() => source.value, (value) => {
        source.value = value
      }, () => {
        source.value = savedFixture()
      }))!
      return { source, state }
    }
    const first = tab()
    expect(await first.state.reopen()).toBe(false)
    first.source.value.evaluation.name = 'Reviewed work'
    await first.state.save()
    const second = tab()
    expect(await second.state.reopen()).toBe(true)
    expect(second.source.value.evaluation.name).toBe('Reviewed work')
    expect(second.state.dirty.value).toBe(false)
    // Saving again updates the same copy instead of making a second one.
    await second.state.save()
    expect(second.state.entries.value).toHaveLength(1)
    second.state.discard()
    expect(await tab().state.reopen()).toBe(false)
    await second.state.load(second.state.entries.value[0]!.id)
    await second.state.remove(second.state.entries.value[0]!.id)
    expect(await tab().state.reopen()).toBe(false)
    vi.unstubAllGlobals()
  })
  it('leaves out history only after the complete work was kept, and marks edits made during a save as unsaved', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const persist = vi.fn().mockResolvedValue(false)
    vi.stubGlobal('navigator', { storage: { persist } })
    const start = savedFixture()
    start.scanHistory = [structuredClone(Object.values(start.scans)[0]!)]
    start.reportHistory = [structuredClone(start.report!)]
    const source = ref(start)
    let state!: ReturnType<typeof useSavedEvaluations>
    const wrapper = mount(defineComponent({ setup() {
      state = useSavedEvaluations(() => {
        const { format: _format, schemaVersion: _version, id: _id, revision: _revision, savedAt: _savedAt, continuedFrom: _origin, ...content } = source.value
        return content
      }, (value) => {
        source.value = value
      }, () => {
        source.value = savedFixture()
      })
      return () => h('div')
    } }))
    await vi.waitFor(() => expect(state.busy.value).toBe(false))
    await state.continueCopy()
    expect(state.error.value).toBe('not-secured')
    expect(source.value.scanHistory).toHaveLength(1)
    const saving = state.save()
    source.value.evaluation.name = 'Typed while saving'
    await saving
    expect(state.status.value).toBe('saved')
    expect(state.dirty.value).toBe(true)
    expect(state.secured.value).toBe(false)
    expect(persist).toHaveBeenCalled()
    await state.save()
    expect(state.secured.value).toBe(true)
    const original = state.entries.value[0]!
    await state.continueCopy()
    expect(state.status.value).toBe('continued')
    expect([source.value.scanHistory.length, source.value.reportHistory.length]).toEqual([0, 0])
    expect(state.dirty.value).toBe(true)
    await state.save()
    expect(state.entries.value).toHaveLength(2)
    // The complete original is still stored, and the copy says where to find it.
    expect(state.continuedFrom.value).toMatchObject({ id: original.id, revision: 2, savedAt: original.savedAt, scans: 1, reports: 1 })
    state.discard()
    expect(state.continuedFrom.value).toBeUndefined()
    await state.load(original.id)
    expect(source.value.scanHistory).toHaveLength(1)
    await state.importFile('{"format":"something else"}')
    expect(state.error.value).toBe('invalid')
    expect(source.value.evaluation.name).toBe('Typed while saving')
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
  it('preserves older individual scans across successful and failed replacements', async () => {
    const scope = effectScope()
    const state = scope.run(() => useEvaluation())!
    state.evaluation.value.samples[0]!.url = 'https://example.test/start'
    state.evaluation.value.targetStandard = 'WCAG22AA'
    const sampleId = state.evaluation.value.samples[0]!.id
    const first = reportFixture()
    const next = reportFixture()
    const fetcher = vi.fn().mockResolvedValueOnce({ success: true, data: first }).mockResolvedValueOnce({ success: true, data: next }).mockResolvedValueOnce({ success: false, error: 'Failed replacement' })
    vi.stubGlobal('$fetch', fetcher)
    await state.scanSample(sampleId, ['axe'], [])
    await state.scanSample(sampleId, ['axe'], [])
    expect(state.scanHistory.value[0]!.results.evidence.runs.map(run => run.id)).toEqual(first.evidence.runs.map(run => run.id))
    await state.scanSample(sampleId, ['axe'], [])
    expect(state.scans.value[sampleId]).toBeUndefined()
    expect(state.scanHistory.value).toHaveLength(2)
    scope.stop()
  })
  it('builds a manual-only evaluation snapshot without a scan request', async () => {
    const scope = effectScope()
    const state = scope.run(() => useEvaluation())!
    state.evaluation.value.samples[0]!.url = 'https://example.test/manual'
    state.evaluation.value.samples[0]!.preparation = 'manual'
    const request = vi.fn()
    vi.stubGlobal('$fetch', request)
    const report = await state.buildReport(['axe'], [])
    expect(report!.evidence.evaluation!.samples[0]!.preparation).toBe('manual')
    expect(report!.evidence.runs).toEqual([])
    expect(report!.evidence.evaluation!.scannedSampleIds).toEqual([])
    expect(request).not.toHaveBeenCalled()
    scope.stop()
  })
  it('rebuilds reopened partial evidence without the expired job and retains its attempt history', async () => {
    const scope = effectScope()
    const state = scope.run(() => useEvaluation())!
    const workspace = savedFixture()
    state.evaluation.value = workspace.evaluation
    state.scans.value = workspace.scans
    const sample = workspace.evaluation.samples[0]!
    state.scans.value[sample.id]!.status = 'partial'
    workspace.report!.evidence.evaluation!.scannedSampleIds = []
    workspace.report!.evidence.evaluation!.partiallyScannedSampleIds = [sample.id]
    workspace.report!.evidence.evaluation!.execution = { jobId: 'expired-job', status: 'incomplete', tools: workspace.tools, runners: workspace.runners, tasks: [{ sampleId: sample.id, key: 'axe', attempts: [{ id: 'failed-attempt', status: 'failed', error: 'Engine failed' }] }] }
    const request = vi.fn().mockImplementation(async (_url, options) => ({ success: true, data: combineEvaluationResults(JSON.parse(JSON.stringify(options.body))) }))
    vi.stubGlobal('$fetch', request)
    const result = await state.buildReport(workspace.tools, workspace.runners, workspace.report!)
    expect(state.error.value).toBeNull()
    expect(result!.evidence.observations).toHaveLength(workspace.report!.evidence.observations.length)
    expect(result!.evidence.evaluation!.scannedSampleIds).toEqual([])
    expect(result!.evidence.evaluation!.partiallyScannedSampleIds).toEqual([sample.id])
    expect(result!.evidence.evaluation!.execution!.tasks[0]!.attempts[0]!.error).toBe('Engine failed')
    expect(state.currentScan(sample, workspace.tools, workspace.runners)).toBe(false)
    expect(state.currentRunIds(sample.id, workspace.tools, workspace.runners)).toHaveLength(workspace.report!.evidence.runs.length)
    expect(request.mock.calls[0]![0]).toBe('/api/evaluation-results')
    expect(request.mock.calls[0]![1].body.scans[0].partial).toBe(true)
    scope.stop()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { EvaluationStore } from '../app/utils/evaluationStore'
import { continueWithoutHistory, MAX_BACKUP_BYTES, parseSavedEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '../shared/utils/savedEvaluation'
import { savedFixture, assessmentFixture } from './fixtures/savedEvaluation'

describe('versioned browser evaluation storage', () => {
  it('round-trips evaluation planning, evidence, manual decisions and earlier revisions without mutating inputs', async () => {
    const value = savedFixture()
    const assessment = assessmentFixture(value)
    value.assessments = [assessment]
    value.assessmentHistory = [{ ...assessment, outcome: 'needs-review', reviewedAt: '2026-10-23T12:00:00Z' }]
    value.scanHistory = [value.scans[value.evaluation.samples[0]!.id]!]
    value.reportHistory = [value.report!]
    value.report!.evidence.evaluation!.manualAssessments = [assessment]
    const store = new EvaluationStore(new IDBFactory())
    const { saved } = await store.save(value)
    expect(saved.revision).toBe(1)
    expect(value.revision).toBe(0)
    const loaded = await store.get(value.id)
    expect(loaded.assessments).toEqual(value.assessments)
    expect(loaded.assessmentHistory).toEqual(value.assessmentHistory)
    expect(loaded.scanHistory[0]!.results.evidence.observations).toEqual(value.scanHistory[0]!.results.evidence.observations)
    expect(loaded.reportHistory[0]!.evidence.grouping!.decisions).toEqual(value.reportHistory[0]!.evidence.grouping!.decisions)
    expect(loaded.report!.evidence.runs.map(run => run.id)).toEqual(value.report!.evidence.runs.map(run => run.id))
    expect((await store.list())[0]).toMatchObject({ name: value.evaluation.name, revision: 1, samples: 1 })
    expect(parseSavedEvaluation(JSON.stringify(loaded))).toEqual(loaded)
  })
  it('uses an atomic revision check so concurrent saves cannot overwrite each other', async () => {
    const factory = new IDBFactory()
    const first = new EvaluationStore(factory)
    const second = new EvaluationStore(factory)
    const { saved } = await first.save(savedFixture())
    const next = structuredClone(saved)
    next.evaluation.name = 'Other tab'
    const results = await Promise.allSettled([first.save(saved), second.save(next)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    expect((await first.get(saved.id)).revision).toBe(2)
    await expect(second.save(saved)).rejects.toThrow('Another tab')
    await expect(second.remove(saved.id, 1)).rejects.toThrow('Another tab')
    expect((await first.get(saved.id)).revision).toBe(2)
  })
  it('deletes only the saved copy and refuses to resurrect a removed revision', async () => {
    const store = new EvaluationStore(new IDBFactory())
    const { saved } = await store.save(savedFixture())
    await store.remove(saved.id, saved.revision)
    expect(await store.list()).toEqual([])
    await expect(store.get(saved.id)).rejects.toThrow('no longer exists')
    await expect(store.save(saved)).rejects.toThrow()
    expect(saved.evaluation.name).toBe('Saved assessment')
  })
  it('reports storage errors without claiming a successful write or changing the old revision', async () => {
    const store = new EvaluationStore(new IDBFactory())
    const { saved } = await store.save(savedFixture())
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    await expect(store.save(saved)).rejects.toThrow('Quota exceeded')
    spy.mockRestore()
    expect((await store.get(saved.id)).revision).toBe(1)
  })
  it('rejects unsupported, oversized and broken imports, and strips unsupported top-level credentials', () => {
    const value = savedFixture()
    expect(() => parseSavedEvaluation('not json')).toThrow()
    expect(() => validateSavedEvaluation({ ...value, schemaVersion: 2 })).toThrow('Unsupported')
    expect(() => validateSavedEvaluation({ ...value, schemaVersion: 3 })).toThrow('Unsupported')
    expect(() => validateSavedEvaluation(null)).toThrow('Unsupported')
    expect(() => parseSavedEvaluation(' '.repeat(MAX_BACKUP_BYTES + 1))).toThrow('400 MB')
    const normalized = validateSavedEvaluation({ ...value, password: 'not-a-supported-field', cookies: ['not-a-supported-field'] })
    expect(normalized).not.toHaveProperty('password')
    expect(normalized).not.toHaveProperty('cookies')
    const broken = structuredClone(value)
    broken.report!.evidence.observations[0]!.runId = 'missing-run'
    expect(() => validateSavedEvaluation(broken)).toThrow('references')
    const grouping = structuredClone(value)
    grouping.report!.evidence.grouping!.findings[0]!.occurrenceIds = ['missing']
    expect(() => validateSavedEvaluation(grouping)).toThrow('grouping')
  })
  it('retains old scan metadata even when current inventory and sample selection have changed', () => {
    const value = savedFixture()
    const sample = value.scans[value.evaluation.samples[0]!.id]!.sample
    sample.inventoryIds = ['deleted-inventory']
    sample.selection = { kind: 'random', source: 'Earlier CMS export', method: 'Earlier draw', drawId: 'old-draw', candidateId: 'old-candidate' }
    // The current definition has moved on; historical sample metadata remains independent.
    value.evaluation.samples = [structuredClone(value.evaluation.samples[0]!)]
    value.evaluation.samples[0]!.inventoryIds = []
    value.evaluation.samples[0]!.selection = { kind: 'structured', source: '', method: '' }
    const parsed = validateSavedEvaluation(value)
    expect(Object.values(parsed.scans)[0]!.sample.selection!.source).toBe('Earlier CMS export')
    expect(Object.values(parsed.scans)[0]!.sample.inventoryIds).toEqual(['deleted-inventory'])
  })
  it('stores repeated observations once and restores every scan and report unchanged', () => {
    const value = savedFixture()
    const scan = Object.values(value.scans)[0]!
    value.scanHistory = [structuredClone(scan)]
    value.reportHistory = [structuredClone(value.report!)]
    const normalized = validateSavedEvaluation(value)
    const { packed, text, bytes } = serializeSavedEvaluation(normalized)
    expect(packed.observations).toHaveLength(value.report!.evidence.observations.length)
    expect(bytes).toBe(new TextEncoder().encode(text).byteLength)
    const restored = parseSavedEvaluation(text)
    expect(restored).toEqual(normalized)
    expect(restored.report!.evidence.observations).toEqual(value.report!.evidence.observations)
    // Shared references keep the reopened copy from multiplying memory use.
    expect(restored.reportHistory[0]!.evidence.observations[0]).toBe(restored.report!.evidence.observations[0])
  })
  it('keeps both versions when records with the same ID have different content', () => {
    const value = savedFixture()
    const older = structuredClone(value.report!)
    older.evidence.observations[0]!.title = 'Earlier wording'
    value.reportHistory = [older]
    const restored = parseSavedEvaluation(serializeSavedEvaluation(validateSavedEvaluation(value)).text)
    expect(restored.reportHistory[0]!.evidence.observations[0]!.title).toBe('Earlier wording')
    expect(restored.report!.evidence.observations[0]!.title).toBe(value.report!.evidence.observations[0]!.title)
  })
  it('opens earlier backup files and rejects packed files with broken references', () => {
    const value = validateSavedEvaluation(savedFixture())
    expect(parseSavedEvaluation(JSON.stringify(value, null, 2))).toEqual(value)
    for (const reference of [-1, 0.5, 100000, '0', null]) {
      const packed = JSON.parse(serializeSavedEvaluation(value).text)
      packed.report.evidence.observations[0] = reference
      expect(() => validateSavedEvaluation(packed)).toThrow('references')
    }
  })
  it('upgrades existing browser storage without losing or rewriting saved evaluations', async () => {
    const factory = new IDBFactory()
    const earlier = { ...validateSavedEvaluation(savedFixture()), revision: 3 }
    await new Promise<void>((resolve, reject) => {
      const request = factory.open('wcagger-evaluations', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('evaluations', { keyPath: 'id' }).put(earlier)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
    })
    const store = new EvaluationStore(factory)
    expect(await store.list()).toEqual([{ id: earlier.id, revision: 3, savedAt: earlier.savedAt, name: 'Saved assessment', samples: 1 }])
    const opened = await store.get(earlier.id)
    expect(opened).toEqual(earlier)
    expect((await store.save(opened)).saved.revision).toBe(4)
    expect((await store.get(earlier.id)).report).toEqual(earlier.report)
  })
  it('keeps every earlier save when an upgrade is blocked by another tab, and recovers once that tab closes', async () => {
    const factory = new IDBFactory()
    const earlier = validateSavedEvaluation(savedFixture())
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('wcagger-evaluations', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('evaluations', { keyPath: 'id' }).put(earlier)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result)
    })
    const store = new EvaluationStore(factory)
    await expect(store.list()).rejects.toMatchObject({ code: 'blocked' })
    old.close()
    expect(await store.get(earlier.id)).toEqual(earlier)
    // A connection left over from the blocked attempt would block this one.
    await new Promise<void>((resolve, reject) => {
      const request = factory.open('wcagger-evaluations', 3)
      request.onblocked = () => reject(new Error('Still blocked'))
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
    })
    await expect(store.list()).rejects.toMatchObject({ code: 'newer-storage' })
  })
  it('explains each failure by its cause and leaves stored work alone', async () => {
    const store = new EvaluationStore(new IDBFactory())
    const { saved } = await store.save(savedFixture())
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('No room', 'QuotaExceededError')
    })
    await expect(store.save(saved)).rejects.toMatchObject({ code: 'quota' })
    spy.mockRestore()
    const draft = structuredClone(saved)
    draft.evaluation.samples[0]!.url = ''
    await expect(store.save(draft)).rejects.toMatchObject({ code: 'incomplete' })
    await store.save(saved)
    await expect(store.save(saved)).rejects.toMatchObject({ code: 'conflict' })
    await expect(store.remove(saved.id, 1)).rejects.toMatchObject({ code: 'list-changed' })
    await store.remove(saved.id)
    await expect(store.save(saved)).rejects.toMatchObject({ code: 'missing' })
    await expect(store.get(saved.id)).rejects.toMatchObject({ code: 'missing' })
    expect(() => validateSavedEvaluation({ ...saved, schemaVersion: 3 })).toThrow(expect.objectContaining({ code: 'newer' }))
  })
  it('does not keep half of a save when writing is interrupted', async () => {
    const store = new EvaluationStore(new IDBFactory())
    const { saved } = await store.save(savedFixture())
    const put = IDBObjectStore.prototype.put
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...values) {
      // The evidence is written, then the tab or device fails before the list entry.
      if (this.name === 'summaries') throw new DOMException('Interrupted', 'AbortError')
      return put.apply(this, values as Parameters<typeof put>)
    })
    await expect(store.save({ ...saved, evaluation: { ...saved.evaluation, name: 'Half written' } })).rejects.toMatchObject({ code: 'unavailable' })
    spy.mockRestore()
    expect((await store.get(saved.id)).evaluation.name).toBe('Saved assessment')
    expect((await store.list())[0]).toMatchObject({ revision: 1, name: 'Saved assessment' })
  })
  it('hands out a stored copy that it cannot open, without changing it', async () => {
    const factory = new IDBFactory()
    const store = new EvaluationStore(factory)
    const { saved } = await store.save(savedFixture())
    const damaged = await store.raw(saved.id) as { report: { evidence: { observations: number[] } } }
    damaged.report.evidence.observations[0] = 99999
    await new Promise<void>((resolve) => {
      const request = factory.open('wcagger-evaluations', 2)
      request.onsuccess = () => {
        const transaction = request.result.transaction('evaluations', 'readwrite')
        transaction.objectStore('evaluations').put(damaged)
        transaction.oncomplete = () => {
          request.result.close()
          resolve()
        }
      }
    })
    await expect(store.get(saved.id)).rejects.toMatchObject({ code: 'unreadable' })
    expect(await store.raw(saved.id)).toEqual(damaged)
    expect(await store.list()).toHaveLength(1)
  })
  it('continues without earlier history but keeps current evidence, decisions and a pointer to the rest', () => {
    const value = savedFixture()
    const assessment = assessmentFixture(value)
    value.assessments = [assessment]
    value.assessmentHistory = [assessment]
    value.scanHistory = [structuredClone(Object.values(value.scans)[0]!)]
    value.reportHistory = [structuredClone(value.report!)]
    const full = validateSavedEvaluation({ ...value, revision: 4 })
    const copy = parseSavedEvaluation(serializeSavedEvaluation(validateSavedEvaluation(continueWithoutHistory(full, 'next'))).text)
    expect([copy.scanHistory, copy.reportHistory, copy.assessmentHistory]).toEqual([[], [], []])
    expect(copy.continuedFrom).toEqual({ id: full.id, revision: 4, savedAt: full.savedAt, scans: 1, reports: 1, assessments: 1 })
    expect({ ...copy, id: '', revision: 0, continuedFrom: undefined, scanHistory: [], reportHistory: [], assessmentHistory: [] }).toEqual({ ...full, id: '', revision: 0, continuedFrom: undefined, scanHistory: [], reportHistory: [], assessmentHistory: [] })
    expect(full.scanHistory).toHaveLength(1)
    expect(() => validateSavedEvaluation({ ...copy, continuedFrom: { id: 'x' } })).toThrow('origin')
  })
  it('lets a backup be larger than what the browser may store', () => {
    const value = validateSavedEvaluation(savedFixture())
    const { bytes } = serializeSavedEvaluation(value)
    expect(() => serializeSavedEvaluation(value, bytes - 1)).toThrow(expect.objectContaining({ code: 'backup-too-large' }))
    expect(serializeSavedEvaluation(value, bytes).bytes).toBe(bytes)
    expect(MAX_BACKUP_BYTES).toBeGreaterThan(200 * 1024 * 1024)
    const spy = vi.spyOn(JSON, 'stringify').mockImplementationOnce(() => '').mockImplementation(() => {
      throw new RangeError('Invalid string length')
    })
    const empty = { ...value, scans: {}, report: null }
    try {
      JSON.stringify(0)
      expect(() => serializeSavedEvaluation(empty)).toThrow(expect.objectContaining({ code: 'too-large' }))
    } finally { spy.mockRestore() }
  })
  it('refuses login details in sample addresses', () => {
    const value = savedFixture()
    value.evaluation.samples[0]!.url = 'https://user:secret@example.test/'
    expect(() => validateSavedEvaluation(value)).toThrow()
  })
})

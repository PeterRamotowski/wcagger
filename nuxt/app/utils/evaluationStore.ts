import type { PackedEvaluation, SavedEvaluation, SavedEvaluationSummary } from '~~/shared/types/savedEvaluation'
import { serializeSavedEvaluation, validateSavedEvaluation } from '~~/shared/utils/savedEvaluation'

const summarize = (value: SavedEvaluation | PackedEvaluation): SavedEvaluationSummary => ({ id: value.id, revision: value.revision, savedAt: value.savedAt, name: value.evaluation.name, samples: value.evaluation.samples.length })
type Stores = { evaluations: IDBObjectStore, summaries: IDBObjectStore }

// Browser-origin/profile access only. No account, server synchronization or encryption is implied.
export class EvaluationStore {
  constructor(private factory: IDBFactory = indexedDB) {}
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open('wcagger-evaluations', 2)
      request.onupgradeneeded = (event) => {
        if (event.oldVersion < 1) request.result.createObjectStore('evaluations', { keyPath: 'id' })
        // Listing and revision checks must not load every saved scan into memory.
        const summaries = request.result.createObjectStore('summaries', { keyPath: 'id' })
        const existing = request.transaction!.objectStore('evaluations').openCursor()
        existing.onsuccess = () => {
          if (!existing.result) return
          summaries.put(summarize(existing.result.value))
          existing.result.continue()
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Browser storage is unavailable'))
      request.onblocked = () => reject(new Error('Close other WCAGger tabs to update browser storage'))
    })
  }

  private async transaction<T>(mode: IDBTransactionMode, action: (stores: Stores, done: (value: T) => void, fail: (error: Error) => void) => void): Promise<T> {
    const database = await this.open()
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(['evaluations', 'summaries'], mode)
        let result: T
        let failure: Error | undefined
        transaction.oncomplete = () => resolve(result)
        transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Browser storage operation failed'))
        transaction.onerror = () => { /* The abort handler reports the failure once. */ }
        action({ evaluations: transaction.objectStore('evaluations'), summaries: transaction.objectStore('summaries') }, (value) => {
          result = value
        }, (error) => {
          failure = error
          transaction.abort()
        })
      })
    } finally { database.close() }
  }

  async list(): Promise<SavedEvaluationSummary[]> {
    return this.transaction('readonly', ({ summaries }, done) => {
      const request = summaries.getAll()
      request.onsuccess = () => done((request.result as SavedEvaluationSummary[]).sort((a, b) => b.savedAt.localeCompare(a.savedAt)))
    })
  }

  async get(id: string): Promise<SavedEvaluation> {
    const value = await this.transaction<unknown>('readonly', ({ evaluations }, done) => {
      const request = evaluations.get(id)
      request.onsuccess = () => done(request.result)
    })
    if (!value) throw new Error('Saved evaluation no longer exists')
    return validateSavedEvaluation(value)
  }

  async save(input: SavedEvaluation): Promise<{ saved: SavedEvaluation, bytes: number }> {
    const value = validateSavedEvaluation(input)
    value.savedAt = new Date().toISOString()
    const { packed, bytes } = serializeSavedEvaluation(value)
    return this.transaction('readwrite', ({ evaluations, summaries }, done, fail) => {
      const request = summaries.get(value.id)
      request.onsuccess = () => {
        const existing = request.result as SavedEvaluationSummary | undefined
        if ((existing?.revision ?? 0) !== value.revision) {
          fail(new Error('Another tab changed this saved evaluation. Download a backup, then reopen it before saving.'))
          return
        }
        if (existing?.revision === undefined && value.revision !== 0) {
          fail(new Error('Saved evaluation was removed. Import a backup as a separate copy.'))
          return
        }
        value.revision++
        packed.revision = value.revision
        try {
          evaluations.put(packed)
          summaries.put(summarize(packed))
          done({ saved: value, bytes })
        } catch (error) {
          fail(error instanceof Error ? error : new Error('Could not save to browser storage'))
        }
      }
    })
  }

  async remove(id: string, expectedRevision?: number): Promise<void> {
    return this.transaction('readwrite', ({ evaluations, summaries }, done, fail) => {
      const request = summaries.get(id)
      request.onsuccess = () => {
        if (request.result && expectedRevision !== undefined && request.result.revision !== expectedRevision) {
          fail(new Error('Another tab changed this saved evaluation. Refresh the list before deleting it.'))
          return
        }
        evaluations.delete(id)
        summaries.delete(id)
        done()
      }
    })
  }
}

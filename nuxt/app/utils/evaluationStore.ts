import type { PackedEvaluation, SavedEvaluation, SavedEvaluationSummary } from '~~/shared/types/savedEvaluation'
import { completeEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '~~/shared/utils/savedEvaluation'
import { SavedEvaluationError, storageError } from '~~/shared/utils/savedEvaluationError'

const summarize = (value: SavedEvaluation | PackedEvaluation): SavedEvaluationSummary => ({ id: value.id, revision: value.revision, savedAt: value.savedAt, name: value.evaluation.name, samples: value.evaluation.samples.length })
type Stores = { evaluations: IDBObjectStore, summaries: IDBObjectStore }

// Browser-origin/profile access only. No account, server synchronization or encryption is implied.
export class EvaluationStore {
  constructor(private factory: IDBFactory = indexedDB) {}
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open('wcagger-evaluations', 2)
      let blocked = false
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
      request.onsuccess = () => {
        // The browser may finish a blocked upgrade later. Nobody uses that connection, and leaving it open would block others.
        if (blocked) request.result.close()
        // Lets another tab with a newer version upgrade the storage.
        request.result.onversionchange = () => request.result.close()
        resolve(request.result)
      }
      request.onerror = () => reject(storageError(request.error))
      request.onblocked = () => {
        blocked = true
        reject(new SavedEvaluationError('blocked', 'Close other WCAGger tabs to update browser storage'))
      }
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
        transaction.onabort = () => reject(storageError(failure ?? transaction.error))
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

  // Exactly what is stored, without checking it, so a copy that cannot be opened can still be taken out.
  async raw(id: string): Promise<unknown> {
    const value = await this.transaction<unknown>('readonly', ({ evaluations }, done) => {
      const request = evaluations.get(id)
      request.onsuccess = () => done(request.result)
    })
    if (!value) throw new SavedEvaluationError('missing', 'Saved evaluation no longer exists')
    return value
  }

  async get(id: string): Promise<SavedEvaluation> {
    const value = await this.raw(id)
    try {
      return validateSavedEvaluation(value)
    } catch (cause) {
      throw cause instanceof SavedEvaluationError ? cause : new SavedEvaluationError('unreadable', cause instanceof Error ? cause.message : 'Invalid saved workspace')
    }
  }

  async save(input: SavedEvaluation): Promise<{ saved: SavedEvaluation, bytes: number }> {
    const value = completeEvaluation(input)
    value.savedAt = new Date().toISOString()
    const { packed, bytes } = serializeSavedEvaluation(value)
    return this.transaction('readwrite', ({ evaluations, summaries }, done, fail) => {
      const request = summaries.get(value.id)
      request.onsuccess = () => {
        const existing = request.result as SavedEvaluationSummary | undefined
        if (!existing && value.revision !== 0) {
          fail(new SavedEvaluationError('missing', 'Saved evaluation was removed'))
          return
        }
        if ((existing?.revision ?? 0) !== value.revision) {
          fail(new SavedEvaluationError('conflict', 'Another tab changed this saved evaluation'))
          return
        }
        value.revision++
        packed.revision = value.revision
        try {
          evaluations.put(packed)
          summaries.put(summarize(packed))
          done({ saved: value, bytes })
        } catch (error) {
          fail(storageError(error))
        }
      }
    })
  }

  async remove(id: string, expectedRevision?: number): Promise<void> {
    return this.transaction('readwrite', ({ evaluations, summaries }, done, fail) => {
      const request = summaries.get(id)
      request.onsuccess = () => {
        if (request.result && expectedRevision !== undefined && request.result.revision !== expectedRevision) {
          fail(new SavedEvaluationError('list-changed', 'Another tab changed this saved evaluation'))
          return
        }
        evaluations.delete(id)
        summaries.delete(id)
        done()
      }
    })
  }
}

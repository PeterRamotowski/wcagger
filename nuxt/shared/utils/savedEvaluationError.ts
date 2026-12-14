// Each code has a "saved_error_<code>" text that says what happened to the work and what to do next.
export type SavedEvaluationProblem = 'incomplete' | 'too-large' | 'backup-too-large' | 'invalid' | 'newer' | 'unreadable' | 'conflict' | 'list-changed' | 'missing' | 'quota' | 'blocked' | 'newer-storage' | 'unavailable' | 'unsaved' | 'not-secured'

export class SavedEvaluationError extends Error {
  constructor(public code: SavedEvaluationProblem, message: string) {
    super(message)
    this.name = 'SavedEvaluationError'
  }
}

// Browsers report storage failures with different names and wording; only the kind of failure matters here.
export function storageError(cause: unknown): SavedEvaluationError {
  if (cause instanceof SavedEvaluationError) return cause
  const { name = '', message = '' } = (cause ?? {}) as { name?: string, message?: string }
  const code = name === 'QuotaExceededError' || /quota|disk (?:is )?full/i.test(message) ? 'quota' : name === 'VersionError' ? 'newer-storage' : 'unavailable'
  return new SavedEvaluationError(code, message || 'Browser storage is unavailable')
}

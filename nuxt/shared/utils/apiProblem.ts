import type { EngineTaskKey } from '~~/shared/types/evaluationJob'

// Failures are returned with a matching HTTP status and this body in `data`.
export type ApiProblemCode = 'invalid-request' | 'blocked-destination' | 'not-found' | 'conflict' | 'navigation-failed' | 'target-error' | 'engine-failed' | 'busy' | 'interrupted' | 'timeout' | 'internal'
// Why a scan produced no evidence for an engine. A completed scan without failures is not one of these.
export type ScanFailureKind = 'blocked' | 'navigation' | 'target-http' | 'timeout' | 'interrupted' | 'engine'
export interface EngineFailure { key: EngineTaskKey, kind: ScanFailureKind, message: string }
export interface ApiProblem {
  success: false
  code: ApiProblemCode
  error: string
  retryable: boolean
  failures?: EngineFailure[]
}

export const API_PROBLEM_STATUS: Record<ApiProblemCode, number> = {
  'invalid-request': 400,
  'blocked-destination': 403,
  'not-found': 404,
  'conflict': 409,
  'navigation-failed': 502,
  'target-error': 502,
  'engine-failed': 502,
  'busy': 503,
  'interrupted': 503,
  'timeout': 504,
  'internal': 500,
}
export const SCAN_FAILURE_CODE: Record<ScanFailureKind, ApiProblemCode> = {
  'blocked': 'blocked-destination',
  'navigation': 'navigation-failed',
  'target-http': 'target-error',
  'timeout': 'timeout',
  'interrupted': 'interrupted',
  'engine': 'engine-failed',
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object'

// Reads the problem from a rejected $fetch call or from a parsed error response body.
export function apiProblem(cause: unknown): ApiProblem | null {
  const candidates = record(cause) ? [cause.data, record(cause.data) ? cause.data.data : undefined, cause] : []
  for (const value of candidates.reverse()) {
    if (record(value) && value.success === false && typeof value.code === 'string' && typeof value.error === 'string' && value.code in API_PROBLEM_STATUS)
      return value as unknown as ApiProblem
  }
  return null
}

export function apiStatus(cause: unknown): number | null {
  if (!record(cause)) return null
  const status = Number(cause.statusCode ?? cause.status ?? (record(cause.response) ? cause.response.status : undefined))
  return Number.isInteger(status) && status >= 400 ? status : null
}

// The message to show for a failed request: the server's explanation, never only "500 Internal Server Error".
export function apiErrorMessage(cause: unknown, fallback: string): string {
  const problem = apiProblem(cause)
  if (problem) return problem.error
  if (record(cause)) {
    const data = record(cause.data) ? cause.data : null
    for (const value of [data?.message, data?.statusMessage, cause.statusMessage]) {
      if (typeof value === 'string' && value.trim() && !/^(?:Internal )?Server Error$/i.test(value)) return value
    }
    // ofetch messages look like `[POST] "/api/x": 500 Internal Server Error`; they carry nothing useful.
    if (typeof cause.message === 'string' && cause.message.trim() && !/^\[\w+\] "/.test(cause.message) && apiStatus(cause) === null) return cause.message
  }
  return fallback
}

const ENGINE_LABELS: Record<EngineTaskKey, string> = { 'axe': 'Axe', 'pa11y:axe': 'Pa11y / Axe', 'pa11y:htmlcs': 'Pa11y / HTMLCS' }
export const engineLabel = (key: EngineTaskKey) => ENGINE_LABELS[key] ?? key
// Names each engine that failed, so a partial scan is never mistaken for a complete one.
export const engineFailureText = (failures: readonly EngineFailure[]) => failures.map(failure => engineLabel(failure.key) + ': ' + failure.message).join('; ')

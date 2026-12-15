import type { H3Event } from 'h3'
import { API_PROBLEM_STATUS, SCAN_FAILURE_CODE } from '~~/shared/utils/apiProblem'
import type { ApiProblem, ApiProblemCode, EngineFailure, ScanFailureKind } from '~~/shared/utils/apiProblem'

export class ApiError extends Error {
  constructor(public code: ApiProblemCode, message: string, public failures?: EngineFailure[]) {
    super(message)
    this.name = 'ApiError'
  }
}

export class ScanFailure extends Error {
  constructor(public kind: ScanFailureKind, message: string) {
    super(message)
    this.name = 'ScanFailure'
  }
}

export const scanFailureKind = (error: unknown, fallback: ScanFailureKind = 'engine'): ScanFailureKind => error instanceof ScanFailure ? error.kind : fallback

const REASONS: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' }
const RETRYABLE = new Set<ApiProblemCode>(['navigation-failed', 'target-error', 'engine-failed', 'busy', 'interrupted', 'timeout'])

// Turns any failure into an HTTP error with the matching status and a structured body.
// Errors without a known code get `fallback`; unexpected server faults are never shown as invalid input.
export function apiFailure(event: H3Event | undefined, cause: unknown, fallback: ApiProblemCode, fallbackMessage: string) {
  let code = fallback
  let failures: EngineFailure[] | undefined
  if (cause instanceof ApiError) {
    code = cause.code
    failures = cause.failures
  } else if (cause instanceof ScanFailure) code = SCAN_FAILURE_CODE[cause.kind]
  else if (cause instanceof Error && 'statusCode' in cause && Number(cause.statusCode) === 400) code = 'invalid-request'
  const message = cause instanceof Error && cause.message ? cause.message : fallbackMessage
  if (API_PROBLEM_STATUS[code] >= 500) console.error('API failure (' + code + '):', cause)
  const statusCode = API_PROBLEM_STATUS[code]
  if (event && (code === 'busy' || code === 'interrupted')) setHeader(event, 'Retry-After', 30)
  const data: ApiProblem = { success: false, code, error: message, retryable: RETRYABLE.has(code), ...(failures?.length && { failures }) }
  return createError({ statusCode, statusMessage: REASONS[statusCode], message, data })
}

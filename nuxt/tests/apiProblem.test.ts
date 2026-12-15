import { describe, expect, it, vi } from 'vitest'
import { apiErrorMessage, apiProblem, engineFailureText } from '../shared/utils/apiProblem'
import { ApiError, ScanFailure, apiFailure } from '../server/utils/apiError'
import { AccessibilityTestError } from '../server/utils/errorHandler'
import { isCompletePDF } from '../app/utils/exportReport'

const fail = (cause: unknown, fallback: Parameters<typeof apiFailure>[2] = 'internal') => {
  vi.stubGlobal('createError', (input: Record<string, unknown>) => input)
  const headers: Record<string, unknown> = {}
  vi.stubGlobal('setHeader', (_: unknown, name: string, value: unknown) => {
    headers[name] = value
  })
  vi.spyOn(console, 'error').mockImplementation(() => {
  })
  return { error: apiFailure({} as never, cause, fallback, 'Fallback') as unknown as Record<string, unknown> & { data: Record<string, unknown> }, headers }
}

describe('API failures', () => {
  it('maps each kind of failure to a matching HTTP status', () => {
    expect(fail(new AccessibilityTestError('URL is required', 400)).error).toMatchObject({ statusCode: 400, data: { code: 'invalid-request', error: 'URL is required', retryable: false } })
    expect(fail(new ScanFailure('blocked', 'Private address')).error).toMatchObject({ statusCode: 403, data: { code: 'blocked-destination' } })
    expect(fail(new ApiError('not-found', 'Expired')).error).toMatchObject({ statusCode: 404 })
    expect(fail(new ApiError('conflict', 'Wait')).error).toMatchObject({ statusCode: 409, data: { retryable: false } })
    expect(fail(new ScanFailure('navigation', 'Unreachable')).error).toMatchObject({ statusCode: 502, data: { retryable: true } })
    expect(fail(new ScanFailure('timeout', 'Slow')).error).toMatchObject({ statusCode: 504 })
    const busy = fail(new ApiError('busy', 'Queue full'))
    expect(busy.error).toMatchObject({ statusCode: 503, data: { code: 'busy', retryable: true } })
    expect(busy.headers['Retry-After']).toBe(30)
  })
  it('never presents an unexpected server fault as invalid input', () => {
    expect(fail(new TypeError('x is undefined')).error).toMatchObject({ statusCode: 500, data: { code: 'internal' } })
    expect(fail(new Error('Invalid evaluation metadata'), 'invalid-request').error).toMatchObject({ statusCode: 400 })
  })
  it('shows the server explanation instead of the generic fetch message', () => {
    const fetchError = Object.assign(new Error('[POST] "/api/evaluation-jobs": 503 Service Unavailable'), {
      statusCode: 503,
      data: { statusCode: 503, message: 'The scan queue is full', data: { success: false, code: 'busy', error: 'The scan queue is full; wait for an evaluation to finish', retryable: true } },
    })
    expect(apiProblem(fetchError)?.code).toBe('busy')
    expect(apiErrorMessage(fetchError, 'Could not start')).toBe('The scan queue is full; wait for an evaluation to finish')
    expect(apiErrorMessage(Object.assign(new Error('[GET] "/api/x": 500 Internal Server Error'), { statusCode: 500 }), 'Could not refresh')).toBe('Could not refresh')
    expect(apiErrorMessage(new Error('Sample URL is incomplete'), 'Failed')).toBe('Sample URL is incomplete')
    expect(apiErrorMessage({ data: { statusMessage: 'The HTML body exceeds the chosen byte limit' } }, 'Failed')).toBe('The HTML body exceeds the chosen byte limit')
    expect(engineFailureText([{ key: 'pa11y:htmlcs', kind: 'engine', message: 'Runner crashed' }])).toBe('Pa11y / HTMLCS: Runner crashed')
  })
})

describe('PDF downloads', () => {
  const pdf = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer
  const complete = '%PDF-1.7\n' + 'x'.repeat(100) + '\n%%EOF\n'
  it('accepts only a complete PDF', () => {
    expect(isCompletePDF(pdf(complete), 'application/pdf', String(complete.length))).toBe(true)
    expect(isCompletePDF(pdf(complete), 'application/pdf', null)).toBe(true)
    expect(isCompletePDF(pdf(complete.slice(0, 60)), 'application/pdf', null)).toBe(false)
    expect(isCompletePDF(pdf(complete), 'application/pdf', String(complete.length + 500))).toBe(false)
    expect(isCompletePDF(pdf('{"error":true}' + 'x'.repeat(100)), 'application/json', null)).toBe(false)
    expect(isCompletePDF(new ArrayBuffer(0), 'application/pdf', '0')).toBe(false)
  })
  it('reports the server reason and downloads nothing when generation fails', async () => {
    const { generatePDFReport } = await import('../app/utils/exportReport')
    const download = vi.fn()
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: download, revokeObjectURL: vi.fn() }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ statusCode: 503, data: { success: false, code: 'busy', error: 'Another PDF is being generated; try again when it is finished', retryable: true } }), { status: 503, headers: { 'content-type': 'application/json' } })))
    const results = { timestamp: '2026-12-15T00:00:00.000Z' } as never
    await expect(generatePDFReport(results, 'working')).rejects.toThrow('Another PDF is being generated')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(complete.slice(0, 80), { status: 200, headers: { 'content-type': 'application/pdf' } })))
    await expect(generatePDFReport(results, 'working')).rejects.toThrow('incomplete')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(generatePDFReport(results, 'working')).rejects.toThrow('could not be reached')
    expect(download).not.toHaveBeenCalled()
  })
})

describe('background exports', () => {
  it('builds the same JSON and CSV as before, and the PDF request from captured input', async () => {
    const { serializeExport, prepareExportData, generateJSONContent, generateCSVContent } = await import('../app/utils/exportReport')
    const { reportFixture } = await import('./fixtures/groupedReport')
    const results = reportFixture()
    expect(await serializeExport('json', { task: 'json', results }).text()).toBe(generateJSONContent(prepareExportData(results)))
    expect(await serializeExport('csv', { task: 'csv', results }).text()).toBe(generateCSVContent(prepareExportData(results)))
    const pdf = serializeExport('pdf', { task: 'pdf', body: { results, kind: 'working', timeZone: 'UTC' } })
    expect(pdf.type).toBe('application/json')
    expect(JSON.parse(await pdf.text())).toMatchObject({ kind: 'working', results: { timestamp: results.timestamp } })
  })
})

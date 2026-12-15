import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'puppeteer'
import puppeteer from 'puppeteer'
import pa11y from 'pa11y'
import { AccessibilityCheckService } from '../server/services/accessibilityCheckService'
import { ResultsProcessor } from '../server/services/resultsProcessor'
import { axeResults, pa11yResults } from './fixtures/scanResults'

const scanners = vi.hoisted(() => ({ axe: vi.fn(), tags: vi.fn() }))
vi.mock('puppeteer', () => ({ default: { launch: vi.fn() } }))
vi.mock('../server/services/scanNetworkService', () => ({ createScanNetwork: async () => ({ args: [], assertTarget: async () => {
}, close: async () => {
} }) }))
vi.mock('pa11y', () => ({ default: vi.fn() }))
vi.mock('@axe-core/puppeteer', () => ({
  AxePuppeteer: class {
    withTags(tags: string[]) {
      scanners.tags(tags)
      return this
    }

    analyze() {
      return scanners.axe()
    }
  },
}))
function setup() {
  const page = { goto: vi.fn(), close: vi.fn(), setViewport: vi.fn(), setUserAgent: vi.fn(), browser: () => ({ userAgent: async () => 'HeadlessChrome/148.0.0.0' }) }
  const browser = { newPage: vi.fn().mockResolvedValue(page), close: vi.fn() }
  vi.mocked(puppeteer.launch).mockResolvedValue(browser as unknown as Browser)
  scanners.axe.mockResolvedValue(axeResults())
  vi.mocked(pa11y).mockResolvedValue(pa11yResults())
  return { page, browser, service: new AccessibilityCheckService() }
}
const request = { url: 'https://example.test/', tools: ['axe', 'pa11y'], standard: 'WCAG21AA', runners: ['axe', 'htmlcs'] }
beforeEach(() => {
  vi.mocked(puppeteer.launch).mockReset()
  vi.mocked(pa11y).mockReset()
  scanners.axe.mockReset()
  scanners.tags.mockReset()
})
describe('scan orchestration and compatibility', () => {
  it('preserves legacy summaries while attributing evidence to engines, sample and state', async () => {
    const { service, browser, page } = setup()
    const result = await service.run(request)
    expect(result.summary).toEqual({ totalViolations: 3, totalWarnings: 3, totalPassed: 1 })
    expect(result.combined.violations.map(item => item.source)).toEqual(['axe', 'pa11y', 'pa11y'])
    expect(result.combined.warnings.map(item => item.code)).toEqual(['color-contrast', 'HTMLCS.warning', 'HTMLCS.notice'])
    expect(result.combined.passed[0]?.code).toBe('document-title')
    expect(result.evidence.runs.map(run => [run.tool, run.engine])).toEqual([['axe', 'axe'], ['pa11y', 'axe'], ['pa11y', 'htmlcs']])
    const runIds = new Set(result.evidence.runs.map(run => run.id))
    expect(result.evidence.observations.every(item => runIds.has(item.runId))).toBe(true)
    expect(result.evidence.runs.every(run => run.sampleId === result.evidence.sample.id && run.stateId === result.evidence.sample.state.id)).toBe(true)
    expect(browser.close).toHaveBeenCalledOnce()
    expect(page.close).toHaveBeenCalledOnce()
  })
  it('keeps one prepared page and preserves the Pa11y-only navigation policy', async () => {
    const { service, browser, page } = setup()
    await service.run({ ...request, tools: ['pa11y'] })
    expect(browser.newPage).toHaveBeenCalledOnce()
    expect(page.goto).toHaveBeenCalledWith(request.url, expect.objectContaining({ waitUntil: 'networkidle2' }))
    expect(pa11y).toHaveBeenCalledWith(request.url, expect.objectContaining({ page, ignoreUrl: true }))
  })
  it('keeps separate executions and their sample/state identities independent', async () => {
    const { service } = setup()
    const first = await service.run(request)
    const second = await service.run(request)
    expect(second.evidence.sample.id).not.toBe(first.evidence.sample.id)
    expect(second.evidence.sample.state.id).not.toBe(first.evidence.sample.state.id)
    const priorIds = new Set(first.evidence.runs.map(run => run.id))
    expect(second.evidence.runs.every(run => !priorIds.has(run.id))).toBe(true)
  })
  it('does not mutate previous results when appending or finalizing', async () => {
    const { service } = setup()
    const processor = new ResultsProcessor()
    const initial = processor.createInitialResults(request.url)
    const before = structuredClone(initial)
    const scanned = await service.run({ ...request, tools: ['axe'] })
    const evidence = { runs: scanned.evidence.runs, observations: scanned.evidence.observations }
    const appended = processor.addAxeResults(initial, {
      violations: [{ code: 'button-name' }], incomplete: [], passes: [], evidence,
    })
    const finalized = processor.finalizeResults(appended)
    expect(initial).toEqual(before)
    expect(appended.summary.totalViolations).toBe(0)
    expect(finalized.summary.totalViolations).toBe(1)
    expect(finalized.evidence.runs.every(run => run.sampleId === initial.evidence.sample.id)).toBe(true)
  })
})
describe('scan failure regression', () => {
  it('rejects Pa11y failures instead of returning empty successful results', async () => {
    const { service, browser } = setup()
    const error = new Error('Pa11y navigation failed')
    vi.mocked(pa11y).mockRejectedValue(error)
    await expect(service.run({ ...request, tools: ['pa11y'] })).rejects.toMatchObject({ kind: 'engine', message: error.message })
    expect(browser.close).toHaveBeenCalledOnce()
    expect(scanners.axe).not.toHaveBeenCalled()
  })
  it('rejects Axe navigation failures and closes both page and browser', async () => {
    const { service, browser, page } = setup()
    const error = new Error('Axe navigation failed')
    page.goto.mockRejectedValue(error)
    await expect(service.run(request)).rejects.toMatchObject({ kind: 'navigation', message: 'The page could not be loaded: ' + error.message })
    expect(page.close).toHaveBeenCalledOnce()
    expect(browser.close).toHaveBeenCalledOnce()
    expect(pa11y).not.toHaveBeenCalled()
  })
  it('rejects Axe analysis failures after successful navigation', async () => {
    const { service, browser, page } = setup()
    const error = new Error('Axe analysis failed')
    scanners.axe.mockRejectedValue(error)
    await expect(service.run(request)).rejects.toMatchObject({ kind: 'engine', message: error.message })
    expect(page.close).toHaveBeenCalledOnce()
    expect(browser.close).toHaveBeenCalledOnce()
  })
  it('does not return earlier Axe results as success when Pa11y subsequently fails', async () => {
    const { service, browser } = setup()
    const error = new Error('Pa11y timed out')
    vi.mocked(pa11y).mockRejectedValue(error)
    await expect(service.run(request)).rejects.toMatchObject({ kind: 'engine', message: error.message })
    expect(scanners.axe).toHaveBeenCalledOnce()
    expect(browser.close).toHaveBeenCalledOnce()
  })
  it('returns an HTTP error with a structured body when every engine fails', async () => {
    const { browser } = setup()
    const error = new Error('Pa11y navigation failed')
    vi.mocked(pa11y).mockRejectedValue(error)
    vi.spyOn(console, 'error').mockImplementation(() => {
    })
    vi.stubGlobal('defineEventHandler', (handler: (event: unknown) => unknown) => handler)
    vi.stubGlobal('setHeader', vi.fn())
    vi.stubGlobal('createError', (input: Record<string, unknown>) => Object.assign(new Error(String(input.message)), input))
    vi.stubGlobal('readBody', vi.fn().mockResolvedValue({ ...request, tools: ['pa11y'] }))
    const { default: handler } = await import('../server/api/check-accessibility.post')
    const failure = await Promise.resolve(handler({} as Parameters<typeof handler>[0])).catch(cause => cause)
    expect(failure).toMatchObject({ statusCode: 502, data: { success: false, code: 'engine-failed', error: error.message, retryable: true } })
    expect(failure.data.failures.map((item: { key: string, kind: string }) => [item.key, item.kind])).toEqual([['pa11y:axe', 'engine'], ['pa11y:htmlcs', 'engine']])
    expect(browser.close).toHaveBeenCalledOnce()
  })
})
describe('partial engine execution', () => {
  it('retains successful engine evidence when another engine fails and reports each runner separately', async () => {
    const { service, browser, page } = setup()
    vi.mocked(pa11y).mockRejectedValue(new Error('Runner failed'))
    const updates: import('../shared/types/evaluationJob').EngineUpdate[] = []
    const result = await service.runPartial(request, async (update) => {
      updates.push(update)
    })
    expect(updates.filter(item => item.status === 'completed').map(item => item.key)).toEqual(['axe'])
    expect(updates.filter(item => item.status === 'failed').map(item => item.key)).toEqual(['pa11y:axe', 'pa11y:htmlcs'])
    expect(result.evidence.runs).toHaveLength(1)
    expect(result.evidence.runs[0]!.tool).toBe('axe')
    expect(page.close).toHaveBeenCalledOnce()
    expect(browser.close).toHaveBeenCalledOnce()
  })
  it('closes browser resources when the sample deadline expires', async () => {
    const { browser, page } = setup()
    let interrupt: (error: Error) => void = () => {
    }
    scanners.axe.mockImplementation(() => new Promise((_, reject) => {
      interrupt = reject
    }))
    browser.close.mockImplementation(async () => {
      interrupt(new Error('Target closed after timeout'))
    })
    const service = new AccessibilityCheckService(undefined, undefined, undefined, undefined, undefined, 30)
    await expect(service.run({ ...request, tools: ['axe'] })).rejects.toMatchObject({ kind: 'timeout', message: 'Sample scan timed out (limit: 1 s)' })
    expect(page.close).toHaveBeenCalledOnce()
    expect(browser.close).toHaveBeenCalled()
  })
})

it('rejects HTTP error pages before running engines', async () => {
  const { service, page, browser } = setup()
  page.goto.mockResolvedValue({ status: () => 503 })
  await expect(service.run(request)).rejects.toThrow('HTTP 503')
  expect(scanners.axe).not.toHaveBeenCalled()
  expect(browser.close).toHaveBeenCalledOnce()
})
describe('scan API statuses', () => {
  async function call(body: unknown) {
    vi.spyOn(console, 'error').mockImplementation(() => {
    })
    vi.stubGlobal('defineEventHandler', (handler: (event: unknown) => unknown) => handler)
    vi.stubGlobal('setHeader', vi.fn())
    vi.stubGlobal('createError', (input: Record<string, unknown>) => Object.assign(new Error(String(input.message)), input))
    vi.stubGlobal('readBody', vi.fn().mockResolvedValue(body))
    const { default: handler } = await import('../server/api/check-accessibility.post')
    return Promise.resolve(handler({} as Parameters<typeof handler>[0])).then(value => ({ ok: true, value }), cause => ({ ok: false, value: cause }))
  }
  it('keeps evidence from engines that worked and names the engine that failed', async () => {
    setup()
    vi.mocked(pa11y).mockRejectedValue(new Error('Runner crashed'))
    const { ok, value } = await call(request)
    expect(ok).toBe(true)
    expect(value).toMatchObject({ success: true, partial: true })
    expect(value.data.evidence.runs.map((run: { tool: string }) => run.tool)).toEqual(['axe'])
    expect(value.failures).toEqual([{ key: 'pa11y:axe', kind: 'engine', message: 'Runner crashed' }, { key: 'pa11y:htmlcs', kind: 'engine', message: 'Runner crashed' }])
  })
  it('separates a successful scan without violations from a failure', async () => {
    setup()
    scanners.axe.mockResolvedValue({ ...axeResults(), violations: [] })
    const { ok, value } = await call({ ...request, tools: ['axe'] })
    expect(ok).toBe(true)
    expect(value).not.toHaveProperty('partial')
    expect(value.data.evidence.runs).toHaveLength(1)
    expect(value.data.evidence.observations.some((item: { outcome: string }) => item.outcome === 'violation')).toBe(false)
  })
  it.each([
    ['an unreachable page', () => new Error('net::ERR_NAME_NOT_RESOLVED'), 502, 'navigation-failed'],
    ['a navigation time-out', () => Object.assign(new Error('Navigation timeout of 30000 ms exceeded'), { name: 'TimeoutError' }), 504, 'timeout'],
  ])('returns %s with its own status', async (_, error, status, code) => {
    const { page } = setup()
    page.goto.mockRejectedValue(error())
    const { ok, value } = await call(request)
    expect(ok).toBe(false)
    expect(value).toMatchObject({ statusCode: status, data: { success: false, code, retryable: true } })
  })
  it('reports an HTTP error page as a target error, not as accessible results', async () => {
    const { page } = setup()
    page.goto.mockResolvedValue({ status: () => 404 })
    const { value } = await call(request)
    expect(value).toMatchObject({ statusCode: 502, data: { code: 'target-error', error: 'Target page returned HTTP 404' } })
    expect(scanners.axe).not.toHaveBeenCalled()
  })
  it('refuses invalid requests with 400 and blocked destinations with 403', async () => {
    setup()
    expect((await call({ ...request, url: 'ftp://example.test/' })).value).toMatchObject({ statusCode: 400, data: { code: 'invalid-request', retryable: false } })
    const { page } = setup()
    const { ScanFailure } = await import('../server/utils/apiError')
    page.goto.mockRejectedValue(new ScanFailure('blocked', 'The page requested a blocked network destination'))
    expect((await call(request)).value).toMatchObject({ statusCode: 403, data: { code: 'blocked-destination', retryable: false } })
  })
})

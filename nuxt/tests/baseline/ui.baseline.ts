import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Browser, ElementHandle, Page } from 'puppeteer'
import type { AccessibilityCheckResults, ExportData } from '~~/shared/types/accessibility'
import { parseSavedEvaluation, serializeSavedEvaluation, validateSavedEvaluation } from '~~/shared/utils/savedEvaluation'
import { createBrowser } from '~~/server/utils/browserConfig'
import { captureJson, captureResults, rescanned, sha256, subset, workspace } from './capture'

// Drives a running production build; results from the development server are not comparable.
const base = process.env.WCAGGER_BASELINE_URL
if (!base) throw new Error('Set WCAGGER_BASELINE_URL to a running production build')
const panel = '[data-saved-progress]'
const directory = mkdtempSync(join(tmpdir(), 'wcagger-baseline-'))
const output: Record<string, unknown>[] = []
let results: AccessibilityCheckResults
let browser: Browser
beforeAll(async () => {
  results = captureResults(captureJson<ExportData>('fkv-report.json'))
  browser = await createBrowser({ headless: true, viewport: { width: 1440, height: 1000 } })
})
afterAll(async () => {
  await browser?.close()
  rmSync(directory, { recursive: true, force: true })
  if (process.env.WCAGGER_BASELINE_OUTPUT) writeFileSync(process.env.WCAGGER_BASELINE_OUTPUT, JSON.stringify(output, null, 2))
  console.log(JSON.stringify(output, null, 1))
})

async function open(): Promise<Page> {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.setDefaultTimeout(300000)
  await page.evaluateOnNewDocument(() => {
    const target = window as unknown as { blocked: number[] }
    target.blocked = []
    new PerformanceObserver(list => target.blocked.push(...list.getEntries().map(entry => entry.duration))).observe({ type: 'longtask', buffered: true })
  })
  await page.goto(base!, { waitUntil: 'networkidle0' })
  await page.click('input[type=radio][value=evaluation]')
  await page.waitForSelector(panel)
  return page
}
// Returns the outcome shown to the user, the time until the next painted frame and the longest blocking task.
async function perform(page: Page, action: () => Promise<unknown>) {
  await page.evaluate(() => {
    (window as unknown as { blocked: number[] }).blocked.length = 0
    document.querySelectorAll('[data-saved-progress] p.text-green-900, [data-saved-progress] p[role=alert]').forEach(node => node.setAttribute('data-old', node.textContent ?? ''))
  })
  const start = performance.now()
  await action()
  const handle = await page.waitForFunction(() => {
    const section = document.querySelector('[data-saved-progress]')!
    if (section.querySelector('fieldset')!.disabled) return null
    const alert = section.querySelector('p[role=alert]')?.textContent?.trim()
    const status = section.querySelector('p.text-green-900')
    if (alert) return 'error: ' + alert
    return status && !status.hasAttribute('data-old') ? status.textContent!.trim() : null
  }, { polling: 50 })
  const outcome = await handle.jsonValue()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0))))
  const ms = Math.round(performance.now() - start)
  const longest = await page.evaluate(() => Math.round(Math.max(0, ...(window as unknown as { blocked: number[] }).blocked)))
  return { outcome, ms, longestTaskMs: longest }
}
const importFile = async (page: Page, file: string) => perform(page, async () => ((await page.$(panel + ' input[type=file]')) as ElementHandle<HTMLInputElement>).uploadFile(file))
const button = (page: Page, position: number) => perform(page, () => page.$$eval(panel + ' fieldset button', (items, index) => (items[index] as HTMLButtonElement).click(), position))

// The filter brings the reviewed finding into view wherever the queue has moved it.
async function findingStatus(page: Page, id: string): Promise<string | null> {
  const choose = (value: string) => page.evaluate(async (value) => {
    const select = [...document.querySelectorAll('select')].find(item => [...item.options].some(option => option.value === 'outdated'))!
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
  }, value)
  await choose('unresolved')
  const text = await page.$eval('[data-finding-id="' + id + '"] [data-finding-status]', item => item.textContent)
  await choose('')
  return text
}

it.each([
  ['1 sample', 1, 0], ['5 samples', 5, 0], ['10 samples', 10, 0], ['15 samples', 15, 0], ['15 samples, 1 rescan', 15, 1], ['15 samples, 4 rescans', 15, 4],
] as const)('measures the interface with %s', async (label, count, rescans) => {
  const saved = rescanned(workspace(count === 15 ? results : subset(results, count)), rescans)
  const file = join(directory, 'workspace.json')
  writeFileSync(file, serializeSavedEvaluation(validateSavedEvaluation(saved)).text)
  const page = await open()
  const row: Record<string, unknown> = { label, importFileBytes: statSync(file).size }
  output.push(row)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))
  row.import = await importFile(page, file)
  expect((row.import as { outcome: string }).outcome).not.toContain('error')
  await page.waitForFunction(() => [...document.querySelectorAll('select')].some(item => [...item.options].some(option => option.value === 'violation')))
  row.domNodes = await page.evaluate(() => document.querySelectorAll('*').length)
  row.pageHeight = await page.evaluate(() => document.documentElement.scrollHeight)
  row.heapBytes = (await page.metrics()).JSHeapUsedSize
  const filter = async (value: string) => page.evaluate(async (value) => {
    const select = [...document.querySelectorAll('select')].find(item => [...item.options].some(option => option.value === 'violation') && [...item.options].some(option => option.value === 'notice'))!
    const start = performance.now()
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
    return Math.round(performance.now() - start)
  }, value)
  row.filterToViolationsMs = await filter('violation')
  row.clearFilterMs = await filter('')
  expect(await page.$eval('[data-review-queue]', item => item.textContent)).toContain('Review detected failures')
  const reviewed = await page.$eval('[data-finding-id]', item => item.getAttribute('data-finding-id')!)
  // Records a review through the interface; it must survive saving, reopening and backup.
  row.reviewMs = await page.evaluate(async () => {
    const painted = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
    const section = document.querySelector<HTMLDetailsElement>('[data-review-finding]')!
    section.open = true
    await new Promise(resolve => setTimeout(resolve, 200))
    const form = section.querySelector('[data-finding-review-form]')!
    const set = (element: HTMLSelectElement | HTMLTextAreaElement, value: string) => {
      element.value = value
      element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    }
    set(form.querySelector('select')!, 'unresolved')
    form.querySelectorAll('textarea').forEach(element => set(element, 'Baseline check'))
    const samples = [...form.querySelectorAll<HTMLInputElement>('fieldset:first-of-type input')]
    for (const item of samples) if (!item.checked) item.click()
    await painted()
    const start = performance.now()
    form.querySelector<HTMLButtonElement>('[data-record-finding-review]')!.click()
    await painted()
    return Math.round(performance.now() - start)
  })
  expect(await findingStatus(page, reviewed)).toContain('Unresolved concern')
  row.save = await button(page, 0)
  // The application's own backup is the only complete recovery file it offers.
  const downloads = mkdtempSync(join(directory, 'download-'))
  const session = await page.createCDPSession()
  await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId: page.browserContext().id })
  // A backup finishes with the download; its status text can replace the previous one in place.
  const started = performance.now()
  await page.$$eval(panel + ' fieldset button', items => (items[1] as HTMLButtonElement).click())
  await expect.poll(() => readdirSync(downloads).filter(name => name.endsWith('.json')).length, { timeout: 60000, interval: 50 }).toBe(1)
  row.backupMs = Math.round(performance.now() - started)
  const backup = join(downloads, readdirSync(downloads).find(name => name.endsWith('.json'))!)
  row.backupBytes = statSync(backup).size
  await page.reload({ waitUntil: 'networkidle0' })
  await page.click('input[type=radio][value=evaluation]')
  await page.waitForSelector('[data-saved-id]')
  row.reopen = await perform(page, () => page.$eval('[data-saved-id] button', item => (item as HTMLButtonElement).click()))
  expect(await findingStatus(page, reviewed)).toContain('Unresolved concern')
  expect((row.save as { outcome: string }).outcome).not.toContain('error')
  expect((row.reopen as { outcome: string }).outcome).not.toContain('error')
  // The downloaded file must hold exactly what was opened, saved and reopened.
  expect(parseSavedEvaluation(readFileSync(backup, 'utf8')).findingReviews).toHaveLength(1)
  const content = (text: string) => {
    const saved = parseSavedEvaluation(text)
    delete saved.report!.evidence.evaluation!.findingReviews
    return JSON.stringify({ ...saved, findingReviews: [], id: '', revision: 0, savedAt: '' })
  }
  expect(sha256(content(readFileSync(backup, 'utf8')))).toBe(sha256(content(readFileSync(file, 'utf8'))))
  const fresh = await open()
  row.importOwnBackup = await importFile(fresh, backup)
  expect((row.importOwnBackup as { outcome: string }).outcome).not.toContain('error')
  await fresh.browserContext().close()
  await page.browserContext().close()
  row.pageErrors = errors
  expect(errors).toEqual([])
})

it.each([['working', 1], ['working', 15], ['complete', 1], ['complete', 5], ['complete', 15]] as const)('measures the %s PDF with %i samples', async (kind, count) => {
  const report = count === 15 ? results : subset(results, count)
  const body = JSON.stringify({ results: report, timeZone: 'Europe/Warsaw', kind })
  const start = performance.now()
  const response = await fetch(new URL('/api/generate-pdf', base), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
  const pdf = Buffer.from(await response.arrayBuffer())
  output.push({ label: 'PDF (' + kind + '), ' + count + ' samples', status: response.status, requestBytes: Buffer.byteLength(body), ms: Math.round(performance.now() - start), bytes: pdf.byteLength, pages: (pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length })
  expect(response.status).toBe(200)
})

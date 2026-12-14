import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { AxeAnalysisService } from '~~/server/services/axeAnalysisService'
import { Pa11yAnalysisService } from '~~/server/services/pa11yAnalysisService'
import { groupScanEvidence } from '~~/server/services/findingGroupingService'
import { configurePage, createBrowser } from '~~/server/utils/browserConfig'

const PAGE = '<!doctype html><html lang="en"><head><title>Contrast</title></head><body style="background:#fff"><main><h1>Contrast</h1>'
  + '<p id="plain" style="color:#999">Low contrast text</p><p id="tinted" style="color:#ff4d2e;background:#f3f0e9">Accent text</p><p id="large" style="color:#bbb;font-size:40px">Large text</p>'
  + '<p id="image" style="color:#888;background:linear-gradient(#fff,#ccc)">Text on a gradient</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></main></body></html>'

// Run this with every new engine version before adding it to RULE_EQUIVALENCES.
it('finds the same contrast and image failures with the installed Axe and HTMLCS versions', async () => {
  const server = createServer((_request, response) => response.setHeader('content-type', 'text/html').end(PAGE))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/'
  const browser = await createBrowser()
  try {
    const page = await browser.newPage()
    await configurePage(page)
    await page.goto(url, { waitUntil: 'networkidle0' })
    const context = { page, documentId: randomUUID() }
    const axe = await new AxeAnalysisService(browser).analyze(url, 'WCAG22AA', context)
    const pa11y = await new Pa11yAnalysisService(browser).analyze(url, 'WCAG22AA', ['axe', 'htmlcs'], context)
    const parts = [axe.evidence, pa11y.evidence]
    const runs = parts.flatMap(item => item.runs).map(run => ({ ...run, sampleId: 'sample', stateId: 'state' }))
    expect(runs.every(run => run.engineVersion)).toBe(true)
    const grouped = groupScanEvidence({ runs, observations: parts.flatMap(item => item.observations) })
    const failures = grouped.occurrences.filter(item => item.outcome === 'violation' && /contrast|image-alt|1_4_3|1_1_1/.test(item.issueType))
    console.log(failures.map(item => [item.issueType, item.equivalences?.join(), item.observationIds.length].join(' ')).join('\n'))
    expect(failures.filter(item => item.equivalences?.includes('contrast-measurement'))).toHaveLength(3)
    expect(failures.filter(item => item.equivalences?.includes('image-alt-missing'))).toHaveLength(1)
    // Text on a gradient cannot be measured, so it never becomes a matched failure.
    expect(failures).toHaveLength(4)
  } finally {
    await browser.close()
    server.close()
  }
}, 60000)

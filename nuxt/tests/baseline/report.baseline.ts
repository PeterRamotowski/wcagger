import { writeFileSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { createEvent } from 'h3'
import type { DeepReadonly } from 'vue'
import { expect, it } from 'vitest'
import type { AccessibilityCheckResults, ExportData } from '~~/shared/types/accessibility'
import { generateCSVContent, prepareExportData } from '~~/app/utils/exportReport'
import { generateAccessibilityPDF } from '~~/server/utils/pdf/pdfGenerator'
import { buildGroupedReport } from '~~/shared/utils/reportPresentation'
import { captureJson, captureResults, reviewedCapture } from './capture'

const immutable = (value: AccessibilityCheckResults) => value as unknown as DeepReadonly<AccessibilityCheckResults>
const captured = captureResults(captureJson<ExportData>('fkv-report.json'))
const reviewed = reviewedCapture(captured)

it('describes the three confirmed fkv.pl problems and four open concerns once each', () => {
  const { working, counts, findings } = buildGroupedReport(immutable(reviewed))
  expect(working.confirmed.map(item => [item.ref, item.occurrences, new Set(item.places.map(place => place.sample)).size, item.priority])).toEqual([['P1', 262, 13, 'high'], ['P2', 1, 1, 'medium'], ['P3', 1, 1, 'medium']])
  expect(working.unresolved.map(item => item.origin).sort()).toEqual(['evaluator', 'finding', 'finding', 'finding'])
  expect([counts.reviews.confirmed.findings, counts.reviews.unresolved.findings, counts.manualProblems.unresolved.problems]).toEqual([3, 3, 1])
  // All 13 recorded contrast failures are explained by these problems.
  expect(working.unexplained).toEqual([])
  // Nothing detected disappears: every failure is either described or counted as awaiting review.
  const described = new Set([...working.confirmed, ...working.unresolved].map(item => item.id))
  expect(working.detected.reduce((sum, item) => sum + item.findings, 0) + findings.filter(item => item.outcome === 'violation' && described.has(item.id)).length).toBe(13)
  expect(generateCSVContent(prepareExportData(immutable(reviewed))).split('\n').filter(row => row.startsWith('"report-problem"'))).toHaveLength(7)
})
it.each([['en', reviewed], ['nl', reviewed], ['pl', reviewed], ['unreviewed', captured]] as const)('keeps the working PDF within 15 pages (%s)', async (name, results) => {
  const request = new IncomingMessage(new Socket())
  request.headers.cookie = 'i18n_detected=' + (name === 'unreviewed' ? 'en' : name)
  const pdf = Buffer.from(await generateAccessibilityPDF({ event: createEvent(request, new ServerResponse(request)), results: immutable(results), kind: 'working', timeZone: 'Europe/Warsaw' }))
  if (process.env.WCAGGER_BASELINE_PDF_DIR) writeFileSync(join(process.env.WCAGGER_BASELINE_PDF_DIR, 'working-' + name + '.pdf'), pdf)
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length).toBeLessThanOrEqual(15)
}, 120000)

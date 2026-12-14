import { generateAccessibilityPDF } from '~~/server/utils/pdf/pdfGenerator'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  if (!body?.results?.evidence?.grouping) throw createError({ statusCode: 400, statusMessage: 'Grouped scan results are required' })
  const kind = body.kind ?? 'working'
  if (kind !== 'working' && kind !== 'complete') throw createError({ statusCode: 400, statusMessage: 'Unknown report type' })
  const buffer = await generateAccessibilityPDF({ event, results: body.results, kind, timeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined })
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', 'attachment; filename="accessibility-' + (kind === 'working' ? 'working-report' : 'complete-evidence') + '.pdf"')
  return Buffer.from(buffer)
})

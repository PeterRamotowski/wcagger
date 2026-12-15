import { ApiError, apiFailure } from '~~/server/utils/apiError'
import { generateAccessibilityPDF } from '~~/server/utils/pdf/pdfGenerator'

// Each PDF starts its own browser; more than two at once risks exhausting server memory.
const MAX_ACTIVE_PDFS = 2
let active = 0

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event)
    if (!body?.results?.evidence?.grouping) throw new ApiError('invalid-request', 'Grouped scan results are required')
    const kind = body.kind ?? 'working'
    if (kind !== 'working' && kind !== 'complete') throw new ApiError('invalid-request', 'Unknown report type')
    if (active >= MAX_ACTIVE_PDFS) throw new ApiError('busy', 'Another PDF is being generated; try again when it is finished')
    active++
    let buffer: Uint8Array
    try {
      buffer = await generateAccessibilityPDF({ event, results: body.results, kind, timeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined })
    } catch (error) {
      console.error('PDF generation error:', error)
      throw new ApiError('internal', 'The PDF could not be generated. Your evaluation is unchanged; try again or download the JSON export.')
    } finally {
      active--
    }
    // Never send something that is not a complete PDF as a successful download.
    const text = Buffer.from(buffer)
    if (text.length < 64 || text.subarray(0, 5).toString('latin1') !== '%PDF-' || !text.subarray(-1024).toString('latin1').includes('%%EOF'))
      throw new ApiError('internal', 'The generated PDF was incomplete. Your evaluation is unchanged; try again.')
    setHeader(event, 'Content-Type', 'application/pdf')
    setHeader(event, 'Content-Length', text.length)
    setHeader(event, 'Content-Disposition', 'attachment; filename="accessibility-' + (kind === 'working' ? 'working-report' : 'complete-evidence') + '.pdf"')
    return text
  } catch (error) {
    throw apiFailure(event, error, 'invalid-request', 'Invalid PDF request')
  }
})

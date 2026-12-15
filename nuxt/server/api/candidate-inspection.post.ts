import { apiFailure } from '~~/server/utils/apiError'
import { inspectCandidate } from '~~/server/services/candidateInspectionService'

export default defineEventHandler(async (event) => {
  try {
    return await inspectCandidate(await readBody(event))
  } catch (error) {
    throw apiFailure(event, error, 'navigation-failed', 'Inspection failed')
  }
})

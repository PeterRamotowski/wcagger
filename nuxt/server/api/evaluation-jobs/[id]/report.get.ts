import { apiFailure } from '~~/server/utils/apiError'
import { evaluationJobs } from '~~/server/services/evaluationJobService'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  try {
    return await evaluationJobs.report(getRouterParam(event, 'id') ?? '')
  } catch (error) {
    throw apiFailure(event, error, 'internal', 'Evaluation report unavailable')
  }
})

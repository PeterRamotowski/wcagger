import { apiFailure } from '~~/server/utils/apiError'
import { combineEvaluationResults } from '~~/server/services/evaluationResultsService'

export default defineEventHandler(async (event) => {
  try {
    return { success: true, data: combineEvaluationResults(await readBody(event)) }
  } catch (error) {
    throw apiFailure(event, error, 'invalid-request', 'Invalid evaluation results')
  }
})

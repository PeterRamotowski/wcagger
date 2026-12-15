import { apiFailure } from '~~/server/utils/apiError'
import { evaluationJobs } from '~~/server/services/evaluationJobService'

export default defineEventHandler(async (event) => {
  try {
    return await evaluationJobs.create(await readBody(event))
  } catch (error) {
    throw apiFailure(event, error, 'internal', 'Could not start the evaluation')
  }
})

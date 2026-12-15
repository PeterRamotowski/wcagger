import { apiFailure } from '~~/server/utils/apiError'
import { selectRandomSamples } from '~~/server/services/evaluationSamplingService'

export default defineEventHandler(async (event) => {
  try {
    return selectRandomSamples(await readBody(event))
  } catch (error) {
    throw apiFailure(event, error, 'invalid-request', 'Invalid sampling request')
  }
})

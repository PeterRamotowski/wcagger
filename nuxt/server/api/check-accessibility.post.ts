import { AccessibilityCheckService } from '~~/server/services/accessibilityCheckService'
import { AccessibilityRequestValidator } from '~~/server/services/accessibilityRequestValidator'
import { ApiError, apiFailure } from '~~/server/utils/apiError'
import { SCAN_FAILURE_CODE } from '~~/shared/utils/apiProblem'
import type { EngineFailure } from '~~/shared/utils/apiProblem'
import type { TestRequest, ApiResponse } from '~~/shared/types/accessibility'

const requestValidator = new AccessibilityRequestValidator()
const accessibilityCheckService = new AccessibilityCheckService()

export default defineEventHandler(async (event) => {
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  setHeader(event, 'Access-Control-Allow-Methods', 'POST')
  setHeader(event, 'Access-Control-Allow-Headers', 'Content-Type')

  try {
    const request = requestValidator.validate(await readBody<TestRequest>(event))
    // Engines run separately, so evidence from engines that worked is kept when another fails.
    const failures: EngineFailure[] = []
    const results = await accessibilityCheckService.runPartial(request, async (update) => {
      if (update.status === 'failed') failures.push({ key: update.key, kind: update.failure ?? 'engine', message: update.error ?? 'Engine scan failed' })
    })
    if (!results.evidence.runs.length) {
      const first = failures[0]
      throw new ApiError(first ? SCAN_FAILURE_CODE[first.kind] : 'engine-failed', first?.message ?? 'No engine produced results', failures)
    }
    const response: ApiResponse = { success: true, data: results, ...(failures.length && { partial: true, failures }) }
    return response
  } catch (error: unknown) {
    throw apiFailure(event, error, 'internal', 'Failed to perform accessibility check')
  }
})

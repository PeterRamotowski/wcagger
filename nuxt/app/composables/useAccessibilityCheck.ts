import type { EvidenceGrouping, FindingGroupingDecision } from '~~/shared/types/scanEvidence'
import { useI18n } from '#i18n'
import { apiErrorMessage, apiProblem, engineFailureText } from '~~/shared/utils/apiProblem'

export const useAccessibilityCheck = () => {
  const { t } = useI18n()
  const isLoading = ref(false)
  const loadingStep = ref(t('initializing_accessibility_check'))
  const results = ref<AccessibilityCheckResults | null>(null)
  const error = ref<string | null>(null)
  const isGrouping = ref(false)
  const groupingError = ref<string | null>(null)
  // Engines that failed while others produced evidence; the results are incomplete.
  const partialFailures = ref<string | null>(null)

  const checkAccessibility = async (url: string, tools: string[], standard: string, runners?: string[]) => {
    if (!url.trim()) return

    isLoading.value = true
    error.value = null
    results.value = null
    groupingError.value = null
    partialFailures.value = null

    try {
      const urlPattern = /^https?:\/\/.+/
      if (!urlPattern.test(url.trim())) {
        throw new Error('Please enter a valid URL starting with http:// or https://')
      }

      loadingStep.value = t('launching_accessibility_scanners')

      const response = await $fetch<ApiResponse>('/api/check-accessibility', {
        method: 'POST',
        body: {
          url: url.trim(),
          tools,
          standard,
          ...(runners && { runners }),
        },
      })

      if (response.success) {
        results.value = response.data!
        partialFailures.value = response.failures?.length ? engineFailureText(response.failures) : null
        loadingStep.value = t('accessibility_check_complete')
      } else {
        throw new Error(response.error || 'Failed to check accessibility')
      }
    } catch (err: unknown) {
      const failures = apiProblem(err)?.failures
      error.value = failures && failures.length > 1 ? engineFailureText(failures) : apiErrorMessage(err, 'An unexpected error occurred')
      console.error('Accessibility check error:', err)
    } finally {
      isLoading.value = false
    }
  }

  const applyGroupingDecision = async (decision: FindingGroupingDecision, persistJob = true) => {
    const current = results.value
    if (!current || isGrouping.value) return
    isGrouping.value = true
    groupingError.value = null
    try {
      const response = await $fetch<{ success: boolean, data: EvidenceGrouping }>('/api/group-findings', {
        method: 'POST', body: { evidence: { ...current.evidence, evaluation: current.evidence.evaluation ? { ...current.evidence.evaluation, manualAssessments: undefined, findingReviews: undefined, repairs: undefined, manualProblems: undefined, reporting: undefined, ...(!persistJob && { execution: undefined }) } : undefined }, decision },
      })
      if (results.value === current) {
        results.value = { ...current, evidence: { ...current.evidence, grouping: response.data } }
      }
    } catch (error) {
      if (results.value === current) groupingError.value = apiErrorMessage(error, 'Could not update grouping')
    } finally {
      isGrouping.value = false
    }
  }

  const resetTest = () => {
    isLoading.value = false
    loadingStep.value = t('initializing_accessibility_check')
    results.value = null
    error.value = null
    partialFailures.value = null
  }

  return {
    isLoading: readonly(isLoading),
    loadingStep: readonly(loadingStep),
    results: readonly(results),
    error: readonly(error),
    partialFailures: readonly(partialFailures),

    isGrouping: readonly(isGrouping),
    groupingError: readonly(groupingError),
    applyGroupingDecision,
    setResults: (value: AccessibilityCheckResults) => {
      results.value = value
      error.value = null
      partialFailures.value = null
      groupingError.value = null
    },
    checkAccessibility,
    resetTest,
  }
}

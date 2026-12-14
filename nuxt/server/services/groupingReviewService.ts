import { groupScanEvidence } from './findingGroupingService'
import { validateScanEvidence, validDecision } from '~~/shared/utils/scanValidation'
import type { EvidenceGrouping } from '~~/shared/types/scanEvidence'

export { validateScanEvidence } from '~~/shared/utils/scanValidation'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function reviewGrouping(input: unknown): EvidenceGrouping {
  if (!record(input) || !validDecision(input.decision)) throw new Error('Invalid grouping request')
  if (input.decision.action === 'combine' && !input.decision.cause) throw new Error('Combining findings requires a recorded cause')
  const evidence = validateScanEvidence(input.evidence)
  return groupScanEvidence(evidence, [...(evidence.grouping?.decisions ?? []), input.decision])
}

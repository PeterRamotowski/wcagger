import type { DeepReadonly } from 'vue'
import type { PresentedRepair, RepairRecommendation } from '../types/repair'
import type { ReportFinding } from '../types/report'
import { occurrencePlaces, placeKey } from './findingReviews'

export const MAX_REPAIRS = 500
const MAX_OCCURRENCES = 20000

export function normalizeRepairs(input: unknown): RepairRecommendation[] {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  const text = (value: unknown, max: number, required = false): string => {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Error('A repair recommendation requires a title, a recommendation, a reviewer and valid text')
    return value
  }
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > MAX_REPAIRS) throw new Error('Too many repair recommendations')
  const ids = new Set<string>()
  return input.map((value) => {
    if (!record(value) || value.schemaVersion !== 1 || typeof value.withdrawn !== 'boolean' || !Array.isArray(value.occurrences) || !value.occurrences.length || value.occurrences.length > MAX_OCCURRENCES) throw new Error('Invalid repair recommendation')
    const occurrences = value.occurrences.map((item) => {
      if (!record(item) || !Array.isArray(item.observationIds) || item.observationIds.length > 1000) throw new Error('Invalid repair reference')
      return { id: text(item.id, 100, true), issueType: text(item.issueType, 5000, true), sampleId: text(item.sampleId, 100, true), stateId: text(item.stateId, 100, true), selector: text(item.selector, 100000), observationIds: item.observationIds.map(id => text(id, 100, true)) }
    })
    const repair: RepairRecommendation = { schemaVersion: 1, id: text(value.id, 100, true), repairId: text(value.repairId, 100, true), title: text(value.title, 500, true), recommendation: text(value.recommendation, 10000, true), retest: text(value.retest, 5000), reviewer: text(value.reviewer, 200, true), recordedAt: text(value.recordedAt, 100), withdrawn: value.withdrawn, occurrences }
    if (!Number.isFinite(Date.parse(repair.recordedAt)) || ids.has(repair.id) || new Set(occurrences.map(item => item.id)).size !== occurrences.length) throw new Error('Invalid or duplicate repair recommendation')
    ids.add(repair.id)
    return repair
  })
}
export function repairOccurrences(findings: DeepReadonly<ReportFinding[]>): RepairRecommendation['occurrences'] {
  return findings.flatMap(finding => finding.occurrences.map(item => ({ id: item.id, issueType: finding.issueType, sampleId: item.sampleId, stateId: item.stateId, selector: item.selector, observationIds: item.observations.map(observation => observation.id) })))
}
// References follow an occurrence by ID or, after a rescan, by what was reported and where.
export function presentRepairs(repairs: readonly RepairRecommendation[], findings: readonly ReportFinding[]): PresentedRepair[] {
  if (!repairs.length) return []
  const byId = new Map<string, string>()
  const byPlace = new Map<string, Set<string>>()
  for (const finding of findings) {
    for (const occurrence of finding.occurrences) {
      byId.set(occurrence.id, finding.id)
      for (const place of occurrencePlaces(finding.issueType, occurrence)) byPlace.set(place, (byPlace.get(place) ?? new Set()).add(finding.id))
    }
  }
  const latest = new Map(repairs.map(item => [item.repairId, item]))
  return [...latest.values()].filter(item => !item.withdrawn).map((repair) => {
    const found = repair.occurrences.map(item => byId.has(item.id) ? [byId.get(item.id)!] : [...byPlace.get(placeKey(item.issueType, item)) ?? []])
    return { ...repair, findingIds: [...new Set(found.flat())], sampleIds: [...new Set(repair.occurrences.map(item => item.sampleId))], missing: found.filter(ids => !ids.length).length, versions: repairs.filter(item => item.repairId === repair.repairId).length }
  })
}

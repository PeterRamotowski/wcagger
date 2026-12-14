import { toRaw } from 'vue'
import type { PackedEvaluation, SavedEvaluation } from '../types/savedEvaluation'

type Entry = Record<string, unknown>
const record = (value: unknown): value is Entry => !!value && typeof value === 'object' && !Array.isArray(value)

// Applies a change to the observations of every scan and report; anything malformed is left for validation.
function mapObservations(workspace: Entry, change: (observations: unknown[]) => unknown[]): Entry {
  const results = (value: unknown) => record(value) && record(value.evidence) && Array.isArray(value.evidence.observations)
    ? { ...value, evidence: { ...value.evidence, observations: change(value.evidence.observations) } }
    : value
  const scan = (value: unknown) => record(value) ? { ...value, results: results(value.results) } : value
  return {
    ...workspace,
    scans: record(workspace.scans) ? Object.fromEntries(Object.entries(workspace.scans).map(([id, value]) => [id, scan(value)])) : workspace.scans,
    scanHistory: Array.isArray(workspace.scanHistory) ? workspace.scanHistory.map(scan) : workspace.scanHistory,
    report: results(workspace.report),
    reportHistory: Array.isArray(workspace.reportHistory) ? workspace.reportHistory.map(results) : workspace.reportHistory,
  }
}

// Scans, reports and their history repeat the same observations. Stored copies keep each one once.
// Only identical content is shared, so differing records with the same ID are both retained.
export function packEvaluation(workspace: SavedEvaluation): PackedEvaluation {
  const observations: unknown[] = []
  const byObject = new Map<unknown, number>()
  const byContent = new Map<string, number>()
  const packed = mapObservations(workspace as unknown as Entry, items => items.map((item) => {
    const raw = toRaw(item)
    let index = byObject.get(raw)
    if (index === undefined) {
      const content = JSON.stringify(raw)
      index = byContent.get(content)
      if (index === undefined) {
        index = observations.push(raw) - 1
        byContent.set(content, index)
      }
      byObject.set(raw, index)
    }
    return index
  }))
  return { ...packed, schemaVersion: 2, observations } as unknown as PackedEvaluation
}

// Repeated observations become shared references, so reopening does not multiply their memory use.
export function unpackEvaluation(packed: Entry): Entry {
  const { observations, ...workspace } = packed
  if (!Array.isArray(observations)) throw new Error('Unsupported or invalid saved workspace')
  return {
    ...mapObservations(workspace, items => items.map((index) => {
      if (!Number.isInteger(index) || Number(index) < 0 || Number(index) >= observations.length) throw new Error('Broken saved evidence references')
      return observations[Number(index)]
    })),
    schemaVersion: 1,
  }
}

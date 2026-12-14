import type { GroupingCandidate, ReportFinding, ReportReview } from '../types/report'

// Turns pairs of similar observations into one suggestion per possible shared problem. Suggestions never change grouping.
export function buildGroupingCandidates(findings: readonly ReportFinding[], reviews: readonly ReportReview[], separated: ReadonlySet<string>): GroupingCandidate[] {
  const byOccurrence = new Map(findings.flatMap(finding => finding.occurrences.map(item => [item.id, { finding, item }] as const)))
  const candidates: GroupingCandidate[] = []
  const add = (reason: GroupingCandidate['reason'], ids: string[], shared: string) => {
    const members = ids.flatMap(id => byOccurrence.get(id) ?? [])
    const finding = members[0]?.finding
    // General prompts are organized as a checklist and have no shared defect to confirm.
    if (!finding || members.every(member => member.finding.interpretation.evidence === 'manual-prompt')) return
    const findingIds = [...new Set(members.map(member => member.finding.id))]
    // Problems that evaluators already established separately are not suggested again as one.
    if (reason !== 'conflicting-outcomes' && (findingIds.length < 2 || members.every(member => member.finding.combined))) return
    candidates.push({ id: JSON.stringify([reason, finding.issueType, shared, finding.outcome]), reason, shared, title: finding.title, issueType: finding.issueType, outcome: finding.outcome, occurrenceIds: members.map(member => member.item.id), findingIds, sampleIds: [...new Set(members.map(member => member.item.sampleId))], canCombine: reason !== 'conflicting-outcomes' })
  }
  const open = reviews.filter(item => !item.resolved)
  const parents = new Map<string, string>()
  const root = (id: string): string => {
    let current = id
    while (parents.get(current) !== undefined && parents.get(current) !== current) current = parents.get(current)!
    parents.set(id, current)
    return current
  }
  const pairs = open.filter(item => item.canCombine)
  for (const { occurrenceIds } of pairs) parents.set(root(occurrenceIds[0]!), root(occurrenceIds[1]!))
  const clusters = new Map<string, { ids: Set<string>, reasons: Set<string>, selector: string }>()
  for (const item of pairs) {
    const key = root(item.occurrenceIds[0]!)
    const cluster = clusters.get(key) ?? { ids: new Set<string>(), reasons: new Set<string>(), selector: item.observations[0]?.selector ?? '' }
    for (const id of item.occurrenceIds) cluster.ids.add(id)
    cluster.reasons.add(item.reason)
    clusters.set(key, cluster)
  }
  for (const cluster of clusters.values()) add(cluster.reasons.size === 1 ? [...cluster.reasons][0] as GroupingCandidate['reason'] : 'possible-shared-problem', [...cluster.ids], cluster.selector)
  const conflicts = new Map<string, Set<string>>()
  for (const item of open.filter(item => item.reason === 'conflicting-outcomes')) {
    const key = JSON.stringify([item.observations[0]?.ruleId, item.observations[0]?.selector])
    conflicts.set(key, new Set([...(conflicts.get(key) ?? []), ...item.occurrenceIds]))
  }
  for (const [key, ids] of conflicts) add('conflicting-outcomes', [...ids], (JSON.parse(key) as string[])[1] ?? '')
  const colours = new Map<string, string[]>()
  for (const finding of findings) {
    for (const item of finding.occurrences) {
      const foreground = item.observations.find(observation => observation.contrast?.foreground)?.contrast?.foreground
      if (!foreground || separated.has(item.id)) continue
      const key = JSON.stringify([finding.issueType, finding.outcome, foreground])
      colours.set(key, [...(colours.get(key) ?? []), item.id])
    }
  }
  for (const [key, ids] of colours) add('same-text-colour', ids, (JSON.parse(key) as string[])[2]!)
  const rank: Record<string, number> = { violation: 0, incomplete: 1, unknown: 2, warning: 3 }
  return candidates.sort((a, b) => (rank[a.outcome] ?? 4) - (rank[b.outcome] ?? 4) || b.findingIds.length - a.findingIds.length)
}

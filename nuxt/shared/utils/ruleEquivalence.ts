import type { DeepReadonly } from 'vue'
import type { EngineRun, ScanObservation } from '../types/scanEvidence'

// Rules of different engines count as the same result only when listed here, with the reason and the versions checked.
// Check a new engine version against real evidence before adding it.
export const RULE_EQUIVALENCES = [
  {
    id: 'image-alt-missing', issueType: 'axe:image-alt', versions: { axe: ['4.11.4'], htmlcs: ['2.6.0'] },
    // Grouped this way before versions were recorded; requiring one would invalidate saved grouping decisions.
    versionRequired: false,
    reason: 'HTMLCS H37 and Axe image-alt both report an img element without any alt, aria-label or aria-labelledby attribute.',
  },
  {
    id: 'contrast-measurement', issueType: 'axe:color-contrast', versions: { axe: ['4.11.4'], htmlcs: ['2.6.0'] },
    versionRequired: true,
    reason: 'HTMLCS G18/G145 failures and Axe color-contrast violations match only on the same element and page state, with the same measured ratio and the same required ratio. Confirmed for all 262 shared failures in the fkv.pl capture of 24 October 2026.',
  },
] as const
export type RuleEquivalenceId = typeof RULE_EQUIVALENCES[number]['id']

export interface ContrastMeasure { ratio: number, required: number, foreground?: string, background?: string }
export function contrastMeasure(observation: { ruleId: string, evidence: unknown }): ContrastMeasure | undefined {
  const evidence = observation.evidence as DeepReadonly<ScanObservation['evidence']>
  if (evidence.kind === 'axe') {
    const data = observation.ruleId === 'color-contrast' ? evidence.node?.any?.find(check => check.id === 'color-contrast')?.data as Record<string, unknown> | null | undefined : undefined
    const required = parseFloat(String(data?.expectedContrastRatio))
    if (typeof data?.contrastRatio !== 'number' || !data.contrastRatio || !required) return undefined
    return { ratio: data.contrastRatio, required, ...(typeof data.fgColor === 'string' && { foreground: data.fgColor }), ...(typeof data.bgColor === 'string' && { background: data.bgColor }) }
  }
  if (!/\.1_4_3\.G(?:18|145)\.Fail$/.test(observation.ruleId)) return undefined
  const match = /at least ([\d.]+):1, but text in this element has a contrast ratio of ([\d.]+):1/.exec(evidence.issue.message ?? '')
  return match ? { ratio: Number(match[2]), required: Number(match[1]) } : undefined
}
const verified = (id: RuleEquivalenceId, engine: 'axe' | 'htmlcs', run: DeepReadonly<EngineRun>) => run.engine === engine && (RULE_EQUIVALENCES.find(item => item.id === id)!.versions[engine] as readonly string[]).includes(run.engineVersion ?? '')

export function rawIssueType(observation: { ruleId: string }, run: DeepReadonly<EngineRun>): string {
  return [run.engine === 'unknown' ? run.runner ?? run.tool : run.engine, observation.ruleId].join(':')
}
// `sameElement` holds every observation of this element in the same unchanged page state.
export function equivalenceFor(observation: ScanObservation, run: EngineRun, sameElement: { observation: ScanObservation, run: EngineRun }[]): typeof RULE_EQUIVALENCES[number] | undefined {
  if (run.engine !== 'htmlcs' || observation.evidence.kind !== 'pa11y') return undefined
  const context = observation.evidence.issue.context ?? ''
  if (/^WCAG2(?:A|AA|AAA)\.Principle1\.Guideline1_1\.1_1_1\.H37$/.test(observation.ruleId)) {
    return /^<img\b/i.test(context) && !/\s(?:alt|aria-label|aria-labelledby)\s*=/i.test(context) ? RULE_EQUIVALENCES[0] : undefined
  }
  const measured = observation.outcome === 'violation' && verified('contrast-measurement', 'htmlcs', run) ? contrastMeasure(observation) : undefined
  if (!measured) return undefined
  return sameElement.some((item) => {
    if (item.observation.outcome !== 'violation' || !verified('contrast-measurement', 'axe', item.run)) return false
    const other = contrastMeasure(item.observation)
    // Axe cuts the ratio to two decimals and HTMLCS rounds it.
    return !!other && other.required === measured.required && Math.abs(other.ratio - measured.ratio) <= 0.0101
  })
    ? RULE_EQUIVALENCES[1]
    : undefined
}

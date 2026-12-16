export const EVALUATION_STEPS = ['plan', 'samples', 'review', 'report'] as const
export type EvaluationStep = typeof EVALUATION_STEPS[number]

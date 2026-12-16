// Recorded times are stored in UTC. The evaluator reads them in their own time zone; exports keep the exact value.
export function localDate(value: string | undefined, locale?: string): string {
  const date = new Date(value ?? '')
  return Number.isNaN(date.getTime()) ? value ?? '' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

import { getCookie } from 'h3'
import type { H3Event } from 'h3'
import type { GroupedReport } from '~~/shared/types/report'
import { escapeReportHTML, renderWorkingReport } from '~~/shared/utils/workingReportHtml'
import { getTranslatedString } from '~~/server/utils/localeHelper'

const styles = '@page{size:A4}*{box-sizing:border-box}body{font:10.5px/1.45 Arial,sans-serif;color:#172033;margin:0;overflow-wrap:break-word}h1{font-size:22px;line-height:1.2;margin:0 0 6px}h2{font-size:16px;border-bottom:2px solid #94a3b8;padding-bottom:4px;margin:20px 0 8px}h3{font-size:12.5px;margin:12px 0 4px}h1,h2,h3,caption{break-after:avoid}p{margin:5px 0}'
  + 'a{color:#1d4ed8;overflow-wrap:anywhere}dl>div{break-inside:avoid}code{font:9px/1.4 monospace;word-break:break-all}ul,ol{margin:3px 0;padding-left:16px}.wr-text{white-space:pre-wrap}.wr-meta{color:#475569}.wr-status{padding:8px 10px;background:#f1f5f9}.wr-numbers{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:4px 22px;margin:10px 0}.wr-numbers strong{font-size:17px}'
  + 'dl{margin:4px 0}dl>div{display:grid;grid-template-columns:33mm 1fr;gap:4mm;padding:3px 0;border-bottom:1px solid #e2e8f0}dt{font-weight:bold}dd{margin:0;min-width:0}.wr-problem{margin:14px 0}table{width:100%;border-collapse:collapse;margin:8px 0 12px}caption{text-align:left;font-weight:bold;padding:4px 0}th,td{text-align:left;vertical-align:top;padding:3px 8px 3px 0;border-bottom:1px solid #e2e8f0}thead th{border-bottom:1px solid #64748b}tbody th{font-weight:normal}tr{break-inside:avoid}thead{break-after:avoid}tbody tr:first-child{break-before:avoid}'

export function generateWorkingReportHTML(event: H3Event, report: GroupedReport, timeZone = 'UTC'): string {
  const cookie = getCookie(event, 'i18n_detected')
  const locale = cookie && ['en', 'nl', 'pl'].includes(cookie) ? cookie : 'en'
  const title = getTranslatedString(event, 'report_title') + ': ' + (report.evaluation?.name.trim() || report.evaluation?.scope.productName?.trim() || report.url)
  return '<!doctype html><html lang="' + locale + '"><head><meta charset="utf-8"><title>' + escapeReportHTML(title) + '</title><style>' + styles + '</style></head><body><main>'
    + renderWorkingReport(report, { translate: (key, values) => getTranslatedString(event, key, values), locale, timeZone }) + '</main></body></html>'
}

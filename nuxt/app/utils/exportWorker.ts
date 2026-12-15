// Builds export files away from the page, so a large evaluation does not freeze the editor.
import { serializeExport } from './exportReport'
import type { ExportTask } from './exportReport'

self.onmessage = (event: MessageEvent<{ task: ExportTask, payload: unknown }>) => {
  try {
    self.postMessage({ blob: serializeExport(event.data.task, event.data.payload as never) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}

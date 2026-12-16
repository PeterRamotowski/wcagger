import { ref, computed, toRaw } from 'vue'
import type { ContinuedFrom, SavedEvaluation, SavedEvaluationSummary } from '~~/shared/types/savedEvaluation'
import { newRecordId } from '~~/shared/utils/evaluation'
import { completeEvaluation, continueWithoutHistory, MAX_BACKUP_BYTES, parseSavedEvaluation, serializeSavedEvaluation } from '~~/shared/utils/savedEvaluation'
import { SavedEvaluationError, type SavedEvaluationProblem } from '~~/shared/utils/savedEvaluationError'
import { EvaluationStore } from '~~/app/utils/evaluationStore'
import { downloadFile } from '~~/app/utils/exportReport'

type Content = Omit<SavedEvaluation, 'format' | 'schemaVersion' | 'id' | 'revision' | 'savedAt' | 'continuedFrom'>
// Lets a reload of this tab open the same saved evaluation again.
const OPEN_KEY = 'wcagger-open-evaluation'
const rememberOpen = (id: string | null) => {
  try {
    if (id) sessionStorage.setItem(OPEN_KEY, id)
    else sessionStorage.removeItem(OPEN_KEY)
  } catch { /* Storage may be disabled. */ }
}

export function useSavedEvaluations(capture: () => Content, restore: (value: SavedEvaluation) => void, reset: () => void) {
  const id = ref(newRecordId())
  const revision = ref(0)
  const entries = ref<SavedEvaluationSummary[]>([])
  const error = ref<SavedEvaluationProblem | null>(null)
  const continuedFrom = ref<ContinuedFrom>()
  const status = ref('')
  const busy = ref(false)
  // Known after a save or backup, so the evaluator is warned before the size limit blocks either.
  const bytes = ref(0)
  // Scan/report payloads are immutable snapshots. Compare their identities instead of
  // serializing all raw evidence again on every edit to an evaluation label or note.
  const identities = new WeakMap<object, number>()
  let nextIdentity = 0
  const identity = (value: object | null) => {
    if (!value) return null
    const raw = toRaw(value)
    if (!identities.has(raw)) identities.set(raw, ++nextIdentity)
    return identities.get(raw)
  }
  const fingerprint = () => {
    const value = capture()
    return JSON.stringify({ ...value, scans: Object.fromEntries(Object.entries(value.scans).map(([id, scan]) => [id, identity(scan)])), scanHistory: value.scanHistory.map(identity), report: identity(value.report), reportHistory: value.reportHistory.map(identity) })
  }
  const baseline = ref(fingerprint())
  const dirty = computed(() => fingerprint() !== baseline.value)
  // What the last save or backup contained. Earlier history may only be left out of work that was kept in full.
  const kept = ref<{ content: string, savedAt: string, revision: number } | null>(null)
  const secured = computed(() => !!kept.value && kept.value.content === fingerprint())
  const store = () => new EvaluationStore()
  const refresh = async () => {
    entries.value = await store().list()
  }
  const action = async (callback: () => Promise<void>) => {
    if (busy.value) return
    busy.value = true
    error.value = null
    status.value = ''
    try {
      await callback()
    } catch (cause) {
      error.value = cause instanceof SavedEvaluationError ? cause.code : 'unavailable'
    } finally {
      busy.value = false
    }
  }
  const snapshot = (): SavedEvaluation => ({ format: 'wcagger-workspace', schemaVersion: 1, id: id.value, revision: revision.value, savedAt: new Date().toISOString(), ...(continuedFrom.value && { continuedFrom: continuedFrom.value }), ...capture() })
  const save = () => action(async () => {
    // Anything edited while the save is running is not part of it and must stay marked as unsaved.
    const content = fingerprint()
    const result = await store().save(snapshot())
    revision.value = result.saved.revision
    bytes.value = result.bytes
    baseline.value = content
    kept.value = { content, savedAt: result.saved.savedAt, revision: result.saved.revision }
    // Asks the browser not to clear saved work when the device runs low on space. It may refuse.
    void navigator.storage?.persist?.().catch(() => false)
    status.value = 'saved'
    rememberOpen(result.saved.id)
    await refresh()
  })
  const load = (entryId: string) => action(async () => {
    if (dirty.value) throw new SavedEvaluationError('unsaved', 'Save or download the current work before opening another evaluation')
    const saved = await store().get(entryId)
    restore(saved)
    continuedFrom.value = saved.continuedFrom
    id.value = saved.id
    revision.value = saved.revision
    bytes.value = 0
    baseline.value = fingerprint()
    kept.value = { content: baseline.value, savedAt: saved.savedAt, revision: saved.revision }
    status.value = 'opened'
    rememberOpen(saved.id)
  })
  // Call once after mounting: lists the saved work and opens what this tab had open before a reload.
  const reopen = async () => {
    await action(refresh)
    let previous: string | null = null
    try {
      previous = sessionStorage.getItem(OPEN_KEY)
    } catch { /* Storage may be disabled. */ }
    if (!previous || !entries.value.some(entry => entry.id === previous)) return false
    await load(previous)
    return id.value === previous
  }
  const backupName = () => 'wcagger-workspace-' + new Date().toISOString().slice(0, 10) + '.json'
  const backup = () => action(async () => {
    const content = fingerprint()
    const value = completeEvaluation(snapshot())
    const backup = serializeSavedEvaluation(value, MAX_BACKUP_BYTES)
    bytes.value = backup.bytes
    kept.value = { content, savedAt: value.savedAt, revision: value.revision }
    downloadFile(backup.text, backupName(), 'application/json')
    status.value = 'backup'
  })
  const importFile = (text: string) => action(async () => {
    if (dirty.value) throw new SavedEvaluationError('unsaved', 'Save or download the current work before importing a backup')
    let value: SavedEvaluation
    try {
      value = parseSavedEvaluation(text)
    } catch (cause) {
      throw cause instanceof SavedEvaluationError ? cause : new SavedEvaluationError('invalid', 'Invalid backup')
    }
    value.id = newRecordId()
    value.revision = 0
    // A backup always opens as an independent local copy; it never overwrites another record.
    const savedAt = value.savedAt
    restore(value)
    continuedFrom.value = value.continuedFrom
    id.value = value.id
    revision.value = 0
    bytes.value = new Blob([text]).size
    baseline.value = ''
    // The imported file still holds everything that was just opened.
    kept.value = { content: fingerprint(), savedAt, revision: 0 }
    status.value = 'imported'
    rememberOpen(null)
  })
  // Takes a stored copy out as a file without opening it, also when this version cannot read it.
  const download = (entryId: string) => action(async () => {
    downloadFile(JSON.stringify(await store().raw(entryId)), backupName(), 'application/json')
    status.value = 'downloaded'
  })
  const continueCopy = () => action(async () => {
    if (!secured.value) throw new SavedEvaluationError('not-secured', 'Save or back up the current work first')
    const value = continueWithoutHistory({ ...snapshot(), savedAt: kept.value!.savedAt, revision: kept.value!.revision }, newRecordId())
    restore(value)
    continuedFrom.value = value.continuedFrom
    id.value = value.id
    revision.value = 0
    bytes.value = 0
    baseline.value = ''
    kept.value = null
    status.value = 'continued'
    rememberOpen(null)
  })
  const remove = (entryId: string) => action(async () => {
    await store().remove(entryId, entries.value.find(entry => entry.id === entryId)?.revision)
    if (entryId === id.value) {
      rememberOpen(null)
      id.value = newRecordId()
      revision.value = 0
      baseline.value = ''
      kept.value = null
    }
    await refresh()
    status.value = 'removed'
  })
  const discard = () => {
    if (busy.value) return
    rememberOpen(null)
    reset()
    continuedFrom.value = undefined
    kept.value = null
    bytes.value = 0
    id.value = newRecordId()
    revision.value = 0
    baseline.value = fingerprint()
    error.value = null
    status.value = ''
  }
  const refreshList = () => action(refresh)
  return { bytes, refreshList, reopen, entries, error, status, busy, dirty, secured, continuedFrom, save, load, backup, download, continueCopy, importFile, remove, discard }
}

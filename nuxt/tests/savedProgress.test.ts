// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import SavedProgress from '../app/components/Evaluation/SavedProgress.vue'
import { MAX_WORKSPACE_BYTES } from '../shared/utils/savedEvaluation'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import pl from '../i18n/locales/pl.json'

const render = (bytes: number, change: object = {}) => mount(SavedProgress, {
  props: { bytes, entries: [], busy: false, dirty: false, error: null, status: '', pending: false, secured: true, samples: 15, history: { scans: 0, reports: 0, assessments: 0 }, ...change },
  global: { mocks: { $t: (key: string, values?: object) => values ? key + JSON.stringify(values) : key } },
})

describe('saved workspace size', () => {
  it('warns before the limit can block saving or backup', () => {
    expect(render(0).find('[data-workspace-size]').exists()).toBe(false)
    const small = render(18.5 * 1024 * 1024).get('[data-workspace-size]').text()
    expect(small).toContain('"size":19,"limit":200')
    expect(small).not.toContain('saved_size_warning')
    expect(render(MAX_WORKSPACE_BYTES * 0.81).get('[data-workspace-size]').text()).toContain('saved_size_warning')
  })
  it('warns before the history is full and offers a way to continue', async () => {
    const history = { scans: 30, reports: 2, assessments: 0 }
    expect(render(0).find('[data-continue-copy]').exists()).toBe(false)
    expect(render(0, { history }).find('[data-history-warning]').exists()).toBe(false)
    const full = render(0, { history: { ...history, scans: 45 } })
    expect(full.get('[data-saved-history]').attributes()).toHaveProperty('open')
    expect(full.find('[data-history-warning]').exists()).toBe(true)
    expect(render(0, { history, secured: false }).get('[data-continue-copy]').attributes()).toHaveProperty('disabled')
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    vi.stubGlobal('confirm', confirm)
    window.confirm = confirm
    await full.get('[data-continue-copy]').trigger('click')
    expect(full.emitted('continue')).toBeUndefined()
    await full.get('[data-continue-copy]').trigger('click')
    expect(full.emitted('continue')).toHaveLength(1)
    vi.unstubAllGlobals()
  })
  it('asks before deleting a saved copy or discarding unsaved work', async () => {
    const confirm = vi.fn().mockReturnValue(false)
    window.confirm = confirm
    const entries = [{ id: 'one', revision: 1, savedAt: '2026-10-24T12:00:00Z', name: 'First', samples: 1 }]
    const wrapper = render(0, { entries, dirty: true })
    await wrapper.get('[data-remove-copy]').trigger('click')
    await wrapper.get('[data-discard]').trigger('click')
    expect([wrapper.emitted('remove'), wrapper.emitted('discard')]).toEqual([undefined, undefined])
    expect(confirm).toHaveBeenCalledTimes(2)
    await wrapper.setProps({ dirty: false })
    await wrapper.get('[data-discard]').trigger('click')
    expect(wrapper.emitted('discard')).toHaveLength(1)
    await wrapper.get('[data-download-copy]').trigger('click')
    expect(wrapper.emitted('download')).toEqual([['one']])
  })
  it('has an explanation in every language for every failure', () => {
    for (const code of ['incomplete', 'too-large', 'backup-too-large', 'invalid', 'newer', 'unreadable', 'conflict', 'list-changed', 'missing', 'quota', 'blocked', 'newer-storage', 'unavailable', 'unsaved', 'not-secured']) {
      for (const locale of [en, nl, pl] as Record<string, string>[]) expect(locale['saved_error_' + code], code).toBeTruthy()
    }
    expect(render(0, { error: 'quota' }).get('[role=alert]').text()).toBe('saved_error_quota')
  })
})

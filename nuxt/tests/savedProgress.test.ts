// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import SavedProgress from '../app/components/Evaluation/SavedProgress.vue'
import { MAX_WORKSPACE_BYTES } from '../shared/utils/savedEvaluation'

const render = (bytes: number) => mount(SavedProgress, {
  props: { bytes, entries: [], busy: false, dirty: false, error: null, status: '', pending: false, history: { scans: 0, reports: 0, assessments: 0 } },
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
})

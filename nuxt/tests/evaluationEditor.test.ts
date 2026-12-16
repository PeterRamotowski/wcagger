// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import SampleEditor from '../app/components/Evaluation/SampleEditor.vue'
import { useEvaluation } from '../app/composables/useEvaluation'
import { newEvaluation, newEvaluationSample } from '../shared/utils/evaluation'
import { reportFixture } from './fixtures/groupedReport'
import en from '../i18n/locales/en.json'

const translate = (key: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [name, value]) => text.replace('{' + name + '}', String(value)), (en as Record<string, string>)[key] ?? key)
function render() {
  const wrapper = mount(SampleEditor, {
    props: { modelValue: newEvaluation(), busy: false, busySampleId: null, statuses: {}, sampleErrors: {}, error: null, canBuild: false, settings: 'Axe-core' },
    global: { stubs: { EvaluationPlanningEditor: true, EvaluationProcessEditor: true }, mocks: { $t: translate } },
  })
  return wrapper
}
describe('evaluation sample editor', () => {
  it('bulk adds full URLs without removing intentional duplicates or partially edited rows', async () => {
    const wrapper = render()
    const draft = wrapper.props('modelValue')
    draft.samples[0]!.selectionReason = 'Keep this draft'
    await wrapper.setProps({ modelValue: draft })
    const bulk = wrapper.find('details textarea')
    await bulk.setValue('https://example.com/?a=1#main\nhttps://example.com/?a=1#main')
    await wrapper.find('details button').trigger('click')
    const value = wrapper.emitted('update:modelValue')![0]![0] as ReturnType<typeof newEvaluation>
    expect(value.samples).toHaveLength(3)
    expect(value.samples[0]!.selectionReason).toBe('Keep this draft')
    expect(value.samples[1]!.url).toBe('https://example.com/?a=1#main')
    expect(value.samples[1]!.id).not.toBe(value.samples[2]!.id)
    await wrapper.setProps({ modelValue: value })
    expect(wrapper.text()).toContain('This URL appears more than once')
    wrapper.unmount()
  })
  it('rejects an invalid bulk list atomically and prevents scanning manual states', async () => {
    const wrapper = render()
    await wrapper.find('details textarea').setValue('https://example.com\n/relative')
    await wrapper.find('details button').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    const sample = newEvaluationSample('https://example.com')
    sample.preparation = 'manual'
    await wrapper.setProps({ modelValue: { ...newEvaluation(), samples: [sample] } })
    expect(wrapper.get('[data-scan-sample]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('cannot be scanned yet')
    wrapper.unmount()
  })
  it('emits individual sample scans and combined-report requests', async () => {
    const wrapper = render()
    const sample = newEvaluationSample('https://example.com')
    await wrapper.setProps({ modelValue: { ...newEvaluation(), samples: [sample] }, canBuild: true })
    await wrapper.get('[data-scan-sample]').trigger('click')
    expect(wrapper.emitted('scan')![0]).toEqual([sample.id])
    await wrapper.findAll('button').find(button => button.text() === 'Build combined report')!.trigger('click')
    expect(wrapper.emitted('build')).toHaveLength(1)
    wrapper.unmount()
  })
})
describe('sample list', () => {
  it('starts empty, opens a new sample for editing and keeps the other details closed', async () => {
    const wrapper = mount(SampleEditor, {
      attachTo: document.body,
      props: { 'modelValue': newEvaluation(), 'busy': false, 'busySampleId': null, 'statuses': {}, 'sampleErrors': {}, 'error': null, 'canBuild': false, 'settings': 'Axe-core', 'onUpdate:modelValue': value => wrapper.setProps({ modelValue: value }) },
      global: { stubs: { EvaluationPlanningEditor: true, EvaluationProcessEditor: true }, mocks: { $t: translate } },
    })
    expect(wrapper.find('[data-no-samples]').exists()).toBe(true)
    expect(wrapper.findAll('[data-sample-id]')).toHaveLength(0)
    expect(wrapper.get('[data-scan-all]').attributes()).toHaveProperty('disabled')
    expect(wrapper.find('[data-add-sample]').exists()).toBe(false)
    await wrapper.get('details textarea').setValue('https://example.com/first')
    await wrapper.get('details button').trigger('click')
    expect(wrapper.findAll('[data-sample-id]')).toHaveLength(1)
    await wrapper.get('[data-add-sample]').trigger('click')
    expect(wrapper.props('modelValue').samples).toHaveLength(2)
    expect(wrapper.text()).toContain('The page address is missing')
    const url = wrapper.get('[data-sample-id] input[type=url]')
    expect(document.activeElement).toBe(url.element)
    await url.setValue('https://example.com/')
    expect(wrapper.text()).not.toContain('The page address is missing')
    await wrapper.findAll('[data-edit-sample]')[1]!.trigger('click')
    expect(wrapper.find('[data-sample-id] input').exists()).toBe(false)
    expect(wrapper.findAll('[data-sample-id] h3')[1]!.text()).toBe('2. https://example.com/')
    wrapper.unmount()
  })
})
describe('evaluation scanning state', () => {
  it('captures configuration, excludes stale scans and clears an older scan after a failed replacement', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, data: reportFixture() })
    vi.stubGlobal('$fetch', request)
    const state = useEvaluation()
    state.evaluation.value.samples[0]!.url = 'https://example.com/'
    const id = state.evaluation.value.samples[0]!.id
    await state.scanSample(id, ['axe'], [])
    expect(state.currentScan(state.evaluation.value.samples[0]!, ['axe'], [])).toBe(true)
    expect(state.currentScan(state.evaluation.value.samples[0]!, ['pa11y'], ['axe'])).toBe(false)
    const originalName = state.scans.value[id]!.sample.name
    state.evaluation.value.samples[0]!.name = 'Renamed'
    expect(state.scans.value[id]!.sample.name).toBe(originalName)
    request.mockResolvedValueOnce({ success: false, error: 'Navigation failed' })
    await state.scanSample(id, ['axe'], [])
    expect(state.scans.value[id]).toBeUndefined()
    expect(state.sampleErrors.value[id]).toBe('Navigation failed')
    expect(state.busy.value).toBe(false)
  })
  it('builds only matching scans, retains manual entries and never scans an unprepared state', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, data: reportFixture() })
    vi.stubGlobal('$fetch', request)
    const state = useEvaluation()
    const sample = state.evaluation.value.samples[0]!
    sample.url = 'https://example.com/'
    const manual = newEvaluationSample(sample.url)
    manual.preparation = 'manual'
    state.evaluation.value.samples.push(manual)
    await state.scanSample(sample.id, ['axe'], [])
    await state.scanSample(manual.id, ['axe'], [])
    expect(request).toHaveBeenCalledTimes(1)
    await state.buildReport(['axe'], [])
    const body = request.mock.calls[1]![1].body
    expect(body.evaluation.samples).toHaveLength(2)
    expect(body.scans).toHaveLength(1)
    expect(body.scans[0].sampleId).toBe(sample.id)
  })
})

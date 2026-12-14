import type { DOMWrapper, VueWrapper } from '@vue/test-utils'

// Collapsed sections create their content when first opened.
export async function openDetails(wrapper: VueWrapper | DOMWrapper<Element>, label: string): Promise<void> {
  for (const item of wrapper.findAll('details').filter(item => item.find('summary').text().includes(label))) {
    (item.element as HTMLDetailsElement).open = true
    await item.trigger('toggle')
  }
}

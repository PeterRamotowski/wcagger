<script setup lang="ts">
import type { Evaluation } from '~~/shared/types/evaluation'

const props = defineProps<{ modelValue: Evaluation, busy: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: Evaluation] }>()
const update = (value: Partial<Evaluation>) => emit('update:modelValue', { ...props.modelValue, ...value })
const inputValue = (event: Event) => (event.target as HTMLInputElement).value
</script>

<template>
  <section
    class="rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:p-6"
    data-plan-editor
  >
    <fieldset
      :disabled="busy"
      class="min-w-0 space-y-5"
    >
      <label class="block text-sm font-medium">{{ $t('eval_name') }}<input
        :value="modelValue.name"
        maxlength="200"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
        @input="update({ name: inputValue($event) })"
      ></label>
      <slot />
      <div>
        <h3 class="font-semibold">
          {{ $t('optional_details') }}
        </h3>
        <p class="mt-1 text-sm text-gray-600">
          {{ $t('optional_details_help') }}
        </p>
      </div>
      <label class="block text-sm font-medium">{{ $t('eval_scope') }}<textarea
        :value="modelValue.scope.description"
        maxlength="5000"
        rows="2"
        class="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
        @input="update({ scope: { ...modelValue.scope, description: inputValue($event) } })"
      /></label>
      <EvaluationPlanningEditor
        :model-value="modelValue"
        :busy="busy"
        part="scope"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </fieldset>
  </section>
</template>

<script setup lang="ts">
import { EVALUATION_STEPS } from '~~/app/utils/evaluationSteps'
import type { EvaluationStep } from '~~/app/utils/evaluationSteps'

defineProps<{ modelValue: EvaluationStep, hints: Partial<Record<EvaluationStep, string>> }>()
defineEmits<{ 'update:modelValue': [value: EvaluationStep] }>()
</script>

<template>
  <nav
    class="mb-6"
    :aria-label="$t('step_nav')"
    data-evaluation-steps
  >
    <ol class="grid grid-cols-2 gap-2 md:grid-cols-4">
      <li
        v-for="(step, index) in EVALUATION_STEPS"
        :key="step"
      >
        <button
          type="button"
          class="h-full w-full rounded-lg border px-4 py-3 text-left"
          :class="step === modelValue ? 'border-indigo-700 bg-indigo-700 text-white' : 'border-gray-400 bg-white text-gray-900 hover:bg-indigo-50'"
          :aria-current="step === modelValue ? 'step' : undefined"
          :data-step="step"
          @click="$emit('update:modelValue', step)"
        >
          <span class="block font-semibold">{{ index + 1 }}. {{ $t('step_' + step) }}</span>
          <span
            v-if="hints[step]"
            class="block text-sm"
          >{{ hints[step] }}</span>
        </button>
      </li>
    </ol>
  </nav>
</template>

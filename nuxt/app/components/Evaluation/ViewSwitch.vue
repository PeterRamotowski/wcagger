<script setup lang="ts" generic="T extends string">
defineProps<{ modelValue: T, views: readonly T[], label: string }>()
defineEmits<{ 'update:modelValue': [value: T] }>()
</script>

<template>
  <div
    role="group"
    :aria-label="label"
    class="mb-6 flex flex-wrap gap-2"
  >
    <button
      v-for="view in views"
      :key="view"
      type="button"
      class="rounded-full border px-4 py-2 text-sm font-medium"
      :class="view === modelValue ? 'border-indigo-700 bg-indigo-100 text-indigo-900' : 'border-gray-400 bg-white text-gray-900 hover:bg-indigo-50'"
      :aria-pressed="view === modelValue"
      :data-view="view"
      @click="$emit('update:modelValue', view)"
    >
      {{ $t('view_' + view) }}
    </button>
  </div>
</template>

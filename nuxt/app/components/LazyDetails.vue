<script setup lang="ts">
import { ref } from 'vue'

// Large reports contain thousands of collapsed sections; their content is created when first opened.
const opened = ref(false)
const toggle = (event: Event) => {
  if ((event.target as HTMLDetailsElement).open) opened.value = true
}
</script>

<template>
  <details @toggle.self="toggle">
    <summary class="cursor-pointer">
      <slot name="summary" />
    </summary>
    <slot v-if="opened" />
  </details>
</template>

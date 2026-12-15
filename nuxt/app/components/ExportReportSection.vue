<script setup lang="ts">
import { ref } from 'vue'
import type { PDFReportKind } from '~~/shared/types/accessibility'

defineProps<{ busy?: 'json' | 'csv' | 'pdf' | null, error?: string | null, done?: string | null }>()
defineEmits<{ export: [format: 'json' | 'csv'], generatePdf: [kind: PDFReportKind] }>()
const kind = ref<PDFReportKind>('working')
</script>

<template>
  <div
    class="bg-white rounded-xl shadow-sm border border-gray-200 p-6"
    data-export-report
  >
    <h3 class="text-lg font-semibold text-gray-900 mb-4">
      {{ $t('export_report') }}
    </h3>
    <fieldset class="space-y-3">
      <legend class="text-sm font-semibold">
        {{ $t('export_pdf_contents') }}
      </legend>
      <label
        v-for="value in ['working', 'complete'] as const"
        :key="value"
        class="flex items-start gap-2 text-sm"
      ><input
        v-model="kind"
        type="radio"
        name="pdf-report-kind"
        :value="value"
        class="mt-1"
      ><span><strong>{{ $t('export_kind_' + value) }}</strong><br>{{ $t('export_kind_help_' + value) }}</span></label>
    </fieldset>
    <button
      type="button"
      :disabled="!!busy"
      class="mt-4 px-4 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 focus:ring-2 focus:ring-blue-500 transition-colors disabled:opacity-60"
      data-generate-pdf
      @click="$emit('generatePdf', kind)"
    >
      {{ $t(busy === 'pdf' ? 'export_pdf_busy' : 'generate_pdf_report') }}
    </button>
    <div class="mt-6 border-t border-gray-200 pt-4">
      <p class="text-sm font-semibold">
        {{ $t('export_data') }}
      </p>
      <p class="text-sm text-gray-600">
        {{ $t('export_data_help') }}
      </p>
      <div class="mt-3 flex flex-wrap gap-4">
        <button
          v-for="format in ['json', 'csv'] as const"
          :key="format"
          type="button"
          :disabled="!!busy"
          :data-export-format="format"
          class="px-4 py-2 border border-gray-400 rounded-lg hover:bg-gray-50 focus:ring-2 focus:ring-blue-500 transition-colors disabled:opacity-60"
          @click="$emit('export', format)"
        >
          {{ $t(busy === format ? 'export_preparing' : 'export_' + format) }}
        </button>
      </div>
    </div>
    <div
      v-if="error"
      role="alert"
      class="mt-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800"
      data-export-error
    >
      <p class="font-semibold">
        {{ $t('export_error_title') }}
      </p>
      <p>{{ error }}</p>
    </div>
    <p
      class="mt-4 text-sm text-green-800"
      role="status"
      data-export-done
    >
      {{ done && !error ? $t('export_pdf_done', { name: done }) : '' }}
    </p>
  </div>
</template>

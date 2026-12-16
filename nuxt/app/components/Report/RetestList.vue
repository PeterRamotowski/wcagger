<script setup lang="ts">
import { computed } from 'vue'
import type { FindingReview } from '~~/shared/types/findingReview'
import type { GroupedReport, RetestItem } from '~~/shared/types/report'
import LazyDetails from '~~/app/components/LazyDetails.vue'
import FindingReviewForm from './FindingReviewForm.vue'
import { localDate } from '~~/app/utils/localDate'

const props = defineProps<{ items: RetestItem[], report: GroupedReport, busy: boolean, reviewDefaults: { reviewer: string, environment: string } }>()
const emit = defineEmits<{ review: [value: FindingReview], pending: [id: string, value: boolean] }>()
const entries = computed(() => props.items.map((item) => {
  const places = new Map<string, { name: string, status: string, count: number }>()
  for (const occurrence of item.occurrences) {
    const status = occurrence.reviewOutdated ? 'retest' : occurrence.reviewStatus
    const key = JSON.stringify([occurrence.sampleId, status])
    const place = places.get(key) ?? { name: occurrence.sampleName || occurrence.url, status, count: 0 }
    place.count++
    places.set(key, place)
  }
  return { item, places: [...places.values()], reviews: props.report.findingReviews.filter(review => item.reviewIds.includes(review.id)).reverse() }
}))
</script>

<template>
  <section
    v-if="items.length"
    class="space-y-3"
    data-retests
  >
    <h4 class="font-semibold text-gray-800">
      {{ $t('retest_title') }} ({{ items.length }})
    </h4>
    <p class="text-sm text-gray-600">
      {{ $t('retest_help') }}
    </p>
    <article
      v-for="{ item, places, reviews } in entries"
      :key="item.id"
      class="rounded-lg border border-indigo-200 p-4 text-sm [overflow-wrap:anywhere]"
      data-retest-item
    >
      <h5 class="font-semibold">
        {{ item.title }}
      </h5>
      <p class="text-gray-600">
        {{ item.issueType }}
      </p>
      <ul class="mt-2 list-disc pl-5">
        <li
          v-for="place in places"
          :key="place.name + place.status"
        >
          {{ place.name }}: {{ $t('finding_status_' + place.status) }} ({{ $t('group_occurrences') }}: {{ place.count }})
        </li>
      </ul>
      <LazyDetails class="mt-2">
        <template #summary>
          <span class="font-medium text-blue-800">{{ $t('finding_review_history') }} ({{ reviews.length }})</span>
        </template>
        <p
          v-for="review in reviews"
          :key="review.id"
          class="mt-2 whitespace-pre-wrap rounded border border-gray-200 p-2"
        >
          {{ $t('finding_status_' + review.status) }} · {{ review.reviewer }} · {{ localDate(review.reviewedAt, $i18n?.locale) }}: {{ review.rationale }}
        </p>
      </LazyDetails>
      <LazyDetails class="mt-2">
        <template #summary>
          <span class="font-medium text-blue-800">{{ $t('retest_record') }}</span>
        </template>
        <FindingReviewForm
          :finding="item"
          :report="report"
          :busy="busy"
          :defaults="reviewDefaults"
          @review="emit('review', $event)"
          @pending="emit('pending', 'retest-' + item.id, $event)"
        />
      </LazyDetails>
    </article>
  </section>
</template>

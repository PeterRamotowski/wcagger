<script setup lang="ts">
const { locale } = useI18n()

useHead({
  htmlAttrs: { lang: locale },
  title: 'WCAG Compliance Checker',
  meta: [
    { name: 'description', content: 'Professional WCAG compliance checker using Axe and Pa11y for comprehensive web accessibility auditing.' },
    { name: 'viewport', content: 'width=device-width, initial-scale=1' },
    { charset: 'utf-8' }
  ],
  link: [
    { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' }
  ]
})
</script>

<template>
  <div id="__nuxt">
    <!-- One key for every language, so switching language keeps the open evaluation. -->
    <NuxtPage page-key="page" />
  </div>
</template>

<style>
html {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
}
</style>

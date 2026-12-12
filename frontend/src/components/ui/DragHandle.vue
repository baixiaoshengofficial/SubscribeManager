<template>
  <svg class="ws-drag-icon" width="16" height="20" viewBox="0 0 16 20" fill="currentColor" aria-hidden="true" focusable="false">
    <circle v-for="(point, index) in points" :key="index" :cx="point[0]" :cy="point[1]" r="1.4" />
  </svg>
</template>
<script setup>
const points = [[5, 5], [11, 5], [5, 10], [11, 10], [5, 15], [11, 15]];
</script>

<template>
  <div v-if="results?.size" class="ws-node-readings">
    <span v-for="{ test, result } in badges" :key="test.method"
      class="ws-node-latency" :data-tone="tone(result)" :title="test.label">
      {{ test.badge ? `${test.badge} ` : '' }}{{ latencyText(result) }}
    </span>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { isDownloadTest, latencyText, latencyTone, speedTests } from '../../utils/nodeLatency';

const props = defineProps({ results: Map });
const badges = computed(() => speedTests.flatMap(test => {
  const result = props.results?.get(test.method);
  return result ? [{ test, result }] : [];
}));
const tone = result => result.status === 'ok' && isDownloadTest(result.method) ? 'speed' : latencyTone(result);
</script>

<style scoped>
.ws-node-readings { display: flex; flex-wrap: wrap; gap: 4px; }
.ws-node-latency {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 5px;
  max-width: 100%;
  padding: 2px 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--latency-tone) 13%, var(--card-bg));
  color: color-mix(in srgb, var(--latency-tone) 39%, var(--text-primary));
  font-variant-numeric: tabular-nums;
}
.ws-node-latency::before {
  content: '';
  flex: 0 0 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--latency-tone);
}
.ws-node-latency[data-tone="green"] { --latency-tone: var(--success); }
.ws-node-latency[data-tone="yellow"] { --latency-tone: var(--warning); }
.ws-node-latency[data-tone="orange"] {
  --latency-tone: color-mix(in srgb, var(--warning) 53%, var(--danger));
}
.ws-node-latency[data-tone="red"] { --latency-tone: var(--danger); }
.ws-node-latency[data-tone="speed"] { --latency-tone: var(--primary); }
</style>

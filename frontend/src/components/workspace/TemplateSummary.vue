<template>
  <p v-if="destination" class="ws-hint" aria-label="当前模板信息">未匹配的流量 → {{ destination }}</p>
</template>
<script setup>
import { computed } from "vue";
import { templateDestination } from "../../utils/templateSetup";
const props = defineProps({ localTemplate: Object, routing: Object });
const destination = computed(() => templateDestination(props.localTemplate, props.routing));
</script>

<template>
  <el-dialog v-model="visible" title="测试网站分流" width="560px">
    <el-form label-position="top" @submit.prevent="test">
      <el-form-item label="网站域名或网址">
        <el-input v-model="value" aria-label="测试域名或 IP" placeholder="例如 www.example.com" clearable />
      </el-form-item>
      <p class="ws-hint">使用此订阅实际导出的 Mihomo 规则检查。</p>
    </el-form>
    <section v-if="result" class="ws-site-result" aria-label="规则测试结果" aria-live="polite">
      <strong>{{ targetLabel }}</strong>
      <p v-if="result.reason">{{ result.reason }}</p>
      <p v-else-if="result.rule === 'MATCH'">没有命中单独规则，使用默认去向。</p>
      <p v-else class="ws-hint">命中第 {{ result.index }} 条规则。</p>
    </section>
    <p v-if="error" class="ws-form-error" role="alert">{{ error }}</p>
    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button type="primary" :disabled="!value.trim()" :loading="loading" @click="test">检查匹配</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { workspaceApi as api } from "../../api/workspace";
const props = defineProps({ path: String, beforeRead: Function });
const visible = ref(false), value = ref(""), result = ref(null), error = ref(""), loading = ref(false);
let sequence = 0;
const targetLabel = computed(() => {
  const target = result.value?.target;
  if (!target) return "需由客户端判断";
  return { DIRECT: "直接连接", REJECT: "拦截", "REJECT-DROP": "拦截" }[target] || `交给「${target}」`;
});
watch(value, () => {
  ++sequence;
  result.value = null;
  error.value = "";
  loading.value = false;
}, { flush: "sync" });
watch(visible, open => {
  if (open) return;
  ++sequence;
  loading.value = false;
});
function open(domain = "") {
  value.value = domain;
  result.value = null;
  error.value = "";
  visible.value = true;
  if (domain) test();
}
async function test() {
  if (loading.value || !value.value.trim()) return;
  const request = ++sequence;
  loading.value = true;
  error.value = "";
  try {
    await props.beforeRead?.();
    const { data } = await api.testWebsite(props.path, { value: value.value.trim() });
    if (request === sequence) result.value = data;
  } catch (e) {
    if (request === sequence) error.value = e.message;
  } finally {
    if (request === sequence) loading.value = false;
  }
}
defineExpose({ open });
</script>

<style scoped>
.ws-site-result { padding: 12px 14px; background: var(--el-fill-color-light); border-radius: 8px; overflow-wrap: anywhere; }
.ws-site-result p { margin: 8px 0 0; }
</style>

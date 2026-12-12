<template>
  <details class="simple-rule">
    <summary>用表单添加规则</summary>
    <div class="simple-rule-fields">
      <el-form-item label="匹配方式">
        <el-select v-model="type" aria-label="规则匹配方式">
          <el-option v-for="item in types" :key="item.value" :label="item.label" :value="item.value" />
        </el-select>
      </el-form-item>
      <el-form-item label="匹配内容">
        <el-input v-model="value" aria-label="规则匹配内容" :placeholder="example" />
      </el-form-item>
      <el-form-item label="流量去向">
        <el-select v-model="target" aria-label="规则流量去向">
          <el-option label="代理选择" value="PROXY" />
          <el-option label="直连" value="DIRECT" />
          <el-option label="拒绝" value="REJECT" />
        </el-select>
      </el-form-item>
    </div>
    <el-button size="small" :disabled="!value.trim()" @click="add">添加到列表</el-button>
    <p v-if="invalid" class="simple-rule-error" role="alert">请填写单条匹配内容，逗号和换行可在下方列表中编辑。</p>
  </details>
</template>

<script setup>
import { computed, ref, watch } from "vue";
const emit = defineEmits(["add"]);
const types = [
  { value: "DOMAIN-SUFFIX", label: "域名及其子域名", example: "example.com" },
  { value: "DOMAIN", label: "完整域名", example: "api.example.com" },
  { value: "DOMAIN-KEYWORD", label: "域名包含关键词", example: "example" },
  { value: "IP-CIDR", label: "IPv4 地址段", example: "192.168.0.0/16" },
  { value: "IP-CIDR6", label: "IPv6 地址段", example: "fc00::/7" },
  { value: "DST-PORT", label: "目标端口", example: "443" },
];
const type = ref("DOMAIN-SUFFIX"), value = ref(""), target = ref("PROXY"), invalid = ref(false);
const example = computed(() => types.find(item => item.value === type.value)?.example);
watch([type, value], () => { invalid.value = false; });
function add() {
  const entry = value.value.trim();
  if (!entry || /[,\r\n]/.test(entry)) {
    invalid.value = true;
    return;
  }
  emit("add", [type.value, entry, target.value].join(","));
  value.value = "";
}
</script>

<style scoped>
.simple-rule { margin: 0 0 18px; padding: 8px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
.simple-rule summary { padding-block: 4px; cursor: pointer; }
.simple-rule-fields { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(140px, 1.25fr) minmax(96px, .65fr); gap: 8px; margin-top: 10px; }
.simple-rule-fields :deep(.el-select) { width: 100%; }
.simple-rule-error { color: var(--el-color-danger); }
@media (max-width: 600px) {
  .simple-rule-fields { grid-template-columns: minmax(0, 1fr); gap: 0; }
}
</style>

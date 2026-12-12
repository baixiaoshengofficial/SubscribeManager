<template>
  <div class="policy-editor" :class="{ 'has-preview': subscriptionPath }">
    <div class="policy-fields">
      <div class="policy-row">
        <el-form-item label="分组名称">
          <el-input v-model="nameInput" aria-label="策略组名称" maxlength="100" @change="commitName" />
        </el-form-item>
        <el-form-item label="选择方式">
          <el-select v-model="group.type" aria-label="策略组类型">
            <el-option label="手动选择" value="select" />
            <el-option label="自动测速" value="url-test" />
            <el-option label="故障切换" value="fallback" />
            <el-option label="负载均衡" value="load-balance" />
          </el-select>
        </el-form-item>
      </div>
      <el-form-item label="匹配节点">
        <el-select :model-value="mode" aria-label="匹配节点" @change="changeMode">
          <el-option label="全部节点" value="all" />
          <el-option label="按名称筛选" value="keyword" />
          <el-option label="按表达式筛选" value="regex" />
          <el-option label="仅使用指定成员" value="none" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="mode === 'keyword'" label="名称包含任一关键词">
        <el-select
          :model-value="group.nodeFilter?.include || []"
          multiple filterable allow-create default-first-option
          aria-label="包含关键词" placeholder="例如：香港，输入后按回车"
          @change="values => updateFilter('include', values)"
        />
      </el-form-item>
      <el-form-item v-if="mode === 'regex'" label="匹配表达式，每行一个">
        <el-input v-model="patternText" type="textarea" :rows="3" aria-label="节点匹配表达式"
          @input="value => replaceSelectors(false, value.split(/\r?\n/).map(item => item.trim()).filter(Boolean))" />
      </el-form-item>
    </div>
    <aside v-if="subscriptionPath" class="policy-preview" aria-label="节点匹配预览" aria-live="polite">
      <h4>节点匹配预览</h4>
      <p v-if="!patterns.length" class="ws-hint">此组使用指定成员。</p>
      <p v-else-if="loading" class="ws-hint">正在匹配…</p>
      <p v-else-if="previewError" class="policy-error">{{ previewError }}</p>
      <template v-else-if="preview">
        <p class="ws-hint">{{ subscriptionName }} · 匹配 {{ preview.count }} 个节点</p>
        <ul v-if="preview.nodes.length">
          <li v-for="(node, index) in preview.nodes" :key="index">{{ node.name }}</li>
        </ul>
        <p v-if="preview.count > preview.nodes.length" class="ws-hint">显示前 {{ preview.nodes.length }} 个节点。</p>
      </template>
    </aside>
    <div class="policy-fields policy-secondary">
      <el-form-item label="指定成员">
        <el-select :model-value="references" multiple filterable aria-label="指定成员" placeholder="选择策略组或内置策略"
          @change="values => replaceSelectors(true, values.map(value => '[]' + value))">
          <el-option v-for="choice in memberChoices" :key="choice.value"
            :label="choice.label" :value="choice.value" />
        </el-select>
      </el-form-item>
      <details class="policy-advanced">
        <summary>更多筛选与选项</summary>
        <template v-if="mode !== 'none'">
          <el-form-item label="排除含有这些关键词的节点">
            <el-select :model-value="group.nodeFilter?.exclude || []" multiple filterable allow-create default-first-option
              aria-label="排除关键词" placeholder="例如：测试，输入后按回车" @change="values => updateFilter('exclude', values)" />
          </el-form-item>
          <el-form-item label="节点协议">
            <el-select :model-value="group.nodeFilter?.protocols || []" multiple filterable
              aria-label="节点协议" placeholder="全部协议" @change="values => updateFilter('protocols', values)">
              <el-option v-for="[value, label] in protocols" :key="value" :value="value" :label="label" />
            </el-select>
          </el-form-item>
        </template>
        <el-form-item label="无匹配节点时省略此组">
          <el-switch v-model="group.omitWhenEmpty" aria-label="省略空策略组" />
          <span class="ws-hint policy-help">已指定为流量去向的组会保留。</span>
        </el-form-item>
        <div v-if="group.type !== 'select'" class="policy-row">
          <el-form-item label="测速地址">
            <el-input v-model="group.url" aria-label="测速地址" placeholder="使用默认地址" />
          </el-form-item>
          <el-form-item label="检测间隔（秒）">
            <el-input-number v-model="group.interval" :min="1" :max="86400" aria-label="检测间隔（秒）" />
          </el-form-item>
        </div>
      </details>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { templatesApi as api } from "../../api/templates";

const props = defineProps({ group: Object, groups: Array, subscriptionPath: String, subscriptionName: String });
const emit = defineEmits(["rename"]);
const nameInput = ref(props.group.name);
watch(() => props.group.name, name => { nameInput.value = name; });
function commitName(value) {
  emit("rename", value.trim());
  nextTick(() => { nameInput.value = props.group.name; });
}
const protocols = [
  ["ss", "Shadowsocks"], ["vless", "VLESS"], ["vmess", "VMess"], ["trojan", "Trojan"],
  ["hysteria2", "Hysteria 2"], ["tuic", "TUIC"], ["socks5", "SOCKS5"], ["socks4", "SOCKS4"],
  ["anytls", "AnyTLS"], ["snell", "Snell"],
];
const isReference = value => value.startsWith("[]");
const patterns = computed(() => props.group.selectors.filter(value => !isReference(value)));
const patternText = ref(patterns.value.join("\n"));
const references = computed(() => props.group.selectors.filter(isReference).map(value => value.slice(2)));
const matchMode = ref(null);
const mode = computed(() => matchMode.value || (
  !patterns.value.length ? "none" :
    patterns.value.length !== 1 || patterns.value[0] !== ".*" ? "regex" :
      props.group.nodeFilter?.include !== undefined ? "keyword" : "all"
));
const memberChoices = computed(() => {
  const choices = new Map([["DIRECT", "直连"], ["REJECT", "拒绝"], ["PROXY", "代理选择"]]);
  for (const group of props.groups) {
    if (group !== props.group && group.name && group.name !== "代理选择") choices.set(group.name, group.name);
  }
  for (const value of references.value)
    if (!choices.has(value)) choices.set(value, value);
  return [...choices].map(([value, label]) => ({ value, label }));
});
function replaceSelectors(referencesOnly, values) {
  const previous = props.group.selectors;
  if (referencesOnly) {
    props.group.selectors = [
      ...previous.filter(value => !isReference(value) || values.includes(value)),
      ...values.filter(value => !previous.includes(value)),
    ];
    return;
  }
  let index = 0;
  const next = previous.flatMap(value =>
    isReference(value) === referencesOnly ? (index < values.length ? [values[index++]] : []) : [value]);
  props.group.selectors = [...next, ...values.slice(index)];
}
function updateFilter(key, values) {
  props.group.nodeFilter = { ...props.group.nodeFilter, [key]: values.map(value => value.trim()).filter(Boolean) };
}
function changeMode(value) {
  matchMode.value = value;
  replaceSelectors(false, value === "none" ? [] : [".*"]);
  patternText.value = patterns.value.join("\n");
  if (value === "keyword") updateFilter("include", props.group.nodeFilter?.include || []);
  else if (props.group.nodeFilter) delete props.group.nodeFilter.include;
}
const preview = ref(null), loading = ref(false), previewError = ref("");
watch(() => JSON.stringify({ path: props.subscriptionPath, selectors: patterns.value, nodeFilter: props.group.nodeFilter }), (input, _, cleanup) => {
  const { path, selectors, nodeFilter } = JSON.parse(input);
  preview.value = null;
  previewError.value = "";
  loading.value = !!path && !!selectors.length;
  if (!loading.value) return;
  let current = true;
  const timer = setTimeout(async () => {
    try {
      const { data } = await api.previewTemplateGroup({ path, selectors, nodeFilter });
      if (current) preview.value = data;
    } catch (error) {
      if (current) previewError.value = error.message;
    } finally {
      if (current) loading.value = false;
    }
  }, 180);
  cleanup(() => { current = false; clearTimeout(timer); });
}, { immediate: true });
</script>

<style scoped>
.policy-editor { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 8px 20px; }
.policy-editor.has-preview { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); }
.policy-fields :deep(.el-select) { width: 100%; }
.policy-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.policy-advanced { border-top: 1px solid var(--el-border-color-lighter); }
.policy-advanced summary { padding: 12px 0; cursor: pointer; color: var(--el-text-color-primary); }
.policy-help { margin: 0 0 0 12px; }
.policy-preview { grid-column: 2; grid-row: 1 / span 2; min-width: 0; overflow-wrap: anywhere; border-radius: 10px; padding: 14px; background: var(--el-fill-color-light); border: 1px solid var(--el-border-color-lighter); }
.policy-preview h4 { margin: 0; }
.policy-preview p:last-child { margin-bottom: 0; }
.policy-preview ul { margin: 10px 0 0; padding-left: 20px; max-height: 245px; overflow: auto; }
.policy-preview li { padding-block: 3px; }
.policy-error { color: var(--el-color-danger); }
@media (max-width: 720px) {
  .policy-editor.has-preview, .policy-row { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .policy-preview { grid-column: auto; grid-row: auto; margin-bottom: 12px; }
}
</style>

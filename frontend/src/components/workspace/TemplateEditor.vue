<template>
  <el-dialog
    v-model="visible"
    :title="form.id ? '编辑本地模板' : '新建模板'"
    width="min(910px, calc(100vw - 32px))"
    class="ws-template-editor"
    :close-on-click-modal="false"
    @closed="$emit('closed')"
  >
    <nav class="ws-tabs template-editor-tabs" aria-label="模板编辑">
      <button v-for="item in tabs" :key="item.key" type="button"
        :class="{ active: tab === item.key }"
        :aria-current="tab === item.key ? 'page' : undefined"
        @click="tab = item.key">{{ item.label }}</button>
    </nav>
    <el-form label-position="top" @submit.prevent>
      <template v-if="tab === 'basic'">
        <p v-if="form.id" class="ws-hint">保存后，使用此模板的订阅会更新。</p>
        <el-form-item label="模板名称">
          <el-input v-model="form.name" aria-label="模板名称" maxlength="100" />
        </el-form-item>
        <el-form-item label="默认去向">
          <el-select v-model="form.defaultPolicy" aria-label="模板默认去向">
            <el-option v-for="item in policies" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
          <p class="ws-hint template-field-note">网站未命中任何规则时使用此去向。</p>
        </el-form-item>
        <el-form-item label="自动添加地区策略组">
          <el-switch v-model="form.regionGroups" aria-label="自动添加地区策略组" />
          <p class="ws-hint template-field-note">按节点名称识别地区，只添加有匹配节点的组。</p>
        </el-form-item>
        <el-form-item label="更新地址">
          <el-input v-model="form.updateUrl" aria-label="模板更新地址" placeholder="填写模板文件网址" />
          <el-button v-if="form.defaultUpdateUrl && form.updateUrl !== form.defaultUpdateUrl" text
            @click="form.updateUrl = form.defaultUpdateUrl">恢复默认地址</el-button>
        </el-form-item>
        <details class="template-details">
          <summary>说明</summary>
          <el-form-item label="说明">
            <el-input v-model="form.description" aria-label="模板说明" />
          </el-form-item>
        </details>
      </template>
      <template v-else-if="tab === 'groups'">
        <div class="template-group-toolbar">
          <el-select v-if="form.groups.length" v-model="selectedGroup" aria-label="选择要编辑的策略组">
            <el-option v-for="(group, index) in form.groups" :key="index"
              :label="group.name || '新策略组'" :value="index" />
          </el-select>
          <el-button @click="addGroup">添加策略组</el-button>
          <el-button v-if="group" text type="danger" @click="removeGroup">移除本组</el-button>
        </div>
        <p v-if="!group" class="ws-hint">可添加地区、测速或手动选择组，作为分流的去向。</p>
        <template v-else>
          <PolicyGroupEditor
            :key="selectedGroup"
            :group="group"
            :groups="form.groups"
            :subscription-path="subscriptionPath"
            :subscription-name="subscriptionName"
            @rename="renameGroup"
          />
          <div class="template-chain-choice">
            <el-button text :disabled="selectedGroup === 0" @click="moveGroup(-1)">上移策略组</el-button>
            <el-button text :disabled="selectedGroup === form.groups.length - 1" @click="moveGroup(1)">下移策略组</el-button>
          </div>
        </template>
      </template>
      <TemplateRuleSets
        v-else
        :ids="form.ruleSetIds"
        :targets="form.ruleSetTargets"
        :rule-sets="ruleSets"
        :updating="updatingRuleSets"
        :policies="policies"
        @attach="attachRuleSet"
        @target="setRuleTarget"
        @order="orderRuleSet"
        @edit="id => emit('edit-set', id)"
        @update="set => emit('update-set', set)"
      />
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存模板</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, reactive, computed, watch } from "vue";
import { ElMessage } from "element-plus";
import { templatesApi as api } from "../../api/templates";
import PolicyGroupEditor from "./PolicyGroupEditor.vue";
import TemplateRuleSets from "./TemplateRuleSets.vue";

const props = defineProps({ ruleSets: Array, updatingRuleSets: Object, subscriptionPath: String, subscriptionName: String });
const emit = defineEmits(["saved", "closed", "edit-set", "update-set"]);
const tabs = [
  { key: "basic", label: "基本设置" },
  { key: "groups", label: "策略组" },
  { key: "rules", label: "分流规则" },
];
const visible = ref(false);
const saving = ref(false);
const tab = ref("basic");
const selectedGroup = ref(0);
const blank = () => ({
  id: null, revision: undefined, name: "", description: "", updateUrl: "", defaultUpdateUrl: "",
  ruleSetIds: [], ruleSetTargets: {}, groups: [], defaultPolicy: "PROXY",
  regionGroups: false, chainGroup: null,
});
const form = reactive(blank());
const group = computed(() => form.groups[selectedGroup.value]);
const policies = computed(() => [
  { value: "PROXY", label: "代理选择" },
  { value: "DIRECT", label: "直连" },
  { value: "REJECT", label: "拒绝" },
  ...form.groups.filter(item => item.name && item.name !== "代理选择").map(item => ({ value: item.name, label: item.name })),
]);

watch(() => group.value?.type, type => {
  if (type !== "select" && group.value?.name === form.chainGroup) form.chainGroup = null;
});
async function open(id) {
  try {
    const data = id ? (await api.libraryResource("templates", id)).data : {};
    const defaultUpdateUrl = data.defaultUpdateUrl ?? data.importOrigin?.sourceUrl ?? "";
    Object.assign(form, blank(), data, {
      defaultUpdateUrl,
      updateUrl: data.updateUrl || defaultUpdateUrl,
      ruleSetTargets: data.ruleSetTargets || {},
      groups: data.policyGroups || [],
    });
    tab.value = "basic";
    selectedGroup.value = 0;
    visible.value = true;
    return true;
  } catch (error) {
    ElMessage.error(error.message);
    return false;
  }
}
function addGroup() {
  const names = new Set(form.groups.map(item => item.name));
  let name = "新策略组";
  for (let suffix = 2; names.has(name); suffix++) name = "新策略组 " + suffix;
  form.groups.push({ name, type: "select", selectors: [".*"], interval: 300 });
  selectedGroup.value = form.groups.length - 1;
}
function renameGroup(name) {
  const previous = group.value.name;
  if (previous === name) return;
  if (!name || ["DIRECT", "REJECT", "PROXY"].includes(name) || form.groups.some(item => item.name === name)) {
    ElMessage.warning("请输入未使用的策略组名称");
    return;
  }
  group.value.name = name;
  for (const item of form.groups)
    item.selectors = item.selectors.map(value => value === "[]" + previous ? "[]" + name : value);
  if (form.chainGroup === previous) form.chainGroup = name;
  if (form.defaultPolicy === previous) form.defaultPolicy = name;
  for (const [id, target] of Object.entries(form.ruleSetTargets))
    if (target === previous) form.ruleSetTargets[id] = name;
}
function removeGroup() {
  const name = group.value.name;
  if (form.defaultPolicy === name || Object.values(form.ruleSetTargets).includes(name) ||
      form.groups.some(item => item.selectors.includes("[]" + name))) {
    ElMessage.warning("此组仍被引用，请先调整相应的指定成员或分流去向");
    return;
  }
  if (form.chainGroup === name) form.chainGroup = null;
  form.groups.splice(selectedGroup.value, 1);
  selectedGroup.value = Math.max(0, Math.min(selectedGroup.value, form.groups.length - 1));
}
function moveGroup(delta) {
  const [item] = form.groups.splice(selectedGroup.value, 1);
  selectedGroup.value += delta;
  form.groups.splice(selectedGroup.value, 0, item);
}
function attachRuleSet(id) {
  if (visible.value && id && !form.ruleSetIds.includes(id)) form.ruleSetIds.push(id);
}
function setRuleTarget(id, target) {
  if (target) form.ruleSetTargets[id] = target;
  else delete form.ruleSetTargets[id];
}
function orderRuleSet(id, command) {
  const index = form.ruleSetIds.indexOf(id);
  if (index < 0) return;
  if (command === "remove") {
    form.ruleSetIds.splice(index, 1);
    setRuleTarget(id, "");
  } else {
    const next = index + (command === "up" ? -1 : 1);
    if (next < 0 || next >= form.ruleSetIds.length) return;
    form.ruleSetIds.splice(index, 1);
    form.ruleSetIds.splice(next, 0, id);
  }
}
async function save() {
  if (!form.name.trim()) {
    tab.value = "basic";
    ElMessage.warning("请输入模板名称");
    return;
  }
  saving.value = true;
  try {
    await api.saveLibraryResource("templates", form.id, {
      name: form.name,
      description: form.description,
      updateUrl: form.updateUrl.trim(),
      ruleSetIds: form.ruleSetIds,
      ruleSetTargets: form.ruleSetTargets,
      defaultPolicy: form.defaultPolicy,
      regionGroups: form.regionGroups,
      chainGroup: form.chainGroup,
      revision: form.revision,
      policyGroups: form.groups,
    });
    visible.value = false;
    emit("saved");
    ElMessage.success("模板已保存");
  } catch (error) {
    ElMessage.error(error.message);
  } finally {
    saving.value = false;
  }
}
defineExpose({ open, attachRuleSet });
</script>

<style scoped>
.template-editor-tabs { margin-bottom: 16px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.template-editor-tabs button { flex: 1; min-width: 0; white-space: normal; text-align: center; }
.template-field-note { margin: 0; flex: 0 0 100%; }
.template-details { padding-top: 8px; border-top: 1px solid var(--el-border-color-lighter); }
.template-details summary { cursor: pointer; margin-bottom: 12px; }
.template-group-toolbar, .template-chain-choice { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.template-group-toolbar { margin-bottom: 16px; }
.template-group-toolbar .el-select { flex: 1; min-width: 140px; }
.template-chain-choice { padding-top: 10px; border-top: 1px solid var(--el-border-color-lighter); }
.template-chain-choice :deep(.el-button + .el-button), .template-group-toolbar :deep(.el-button + .el-button) { margin-left: 0; }
@media (min-width: 769px) {
  :global(.ws-template-editor .el-dialog__body) { max-height: 65dvh; overflow: auto; }
}
</style>

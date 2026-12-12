<template>
  <el-dialog v-model="visible" title="设置分组节点" width="590px">
    <el-form v-if="group" label-position="top">
      <el-form-item label="选择分组">
        <el-select v-model="groupName" filterable aria-label="要设置的分组" class="group-select">
          <el-option v-for="item in orderedGroups" :key="item.name" :value="item.name"
            :label="item.name + (unresolved.includes(item.name) ? '（待设置）' : '')" />
        </el-select>
      </el-form-item>
      <el-form-item label="这个分组可用的节点">
        <el-select :model-value="members" multiple filterable collapse-tags :max-collapse-tags="3"
          :aria-label="`${group.name} 的节点与链路`" class="group-select"
          placeholder="选择节点或其他分组" :disabled="busy" @change="bind">
          <el-option-group label="当前订阅节点">
            <el-option v-for="node in nodes" :key="node.id" :label="node.name" :value="'node:' + node.id"
              :disabled="node.enabled === 0 || !!node.source_missing || !!node.source_excluded" />
            <el-option v-for="chain in settings.chains" :key="chain.id"
              :label="chainName(chain, data.inventory)" :value="'chain:' + chain.id" :disabled="!chain.enabled" />
          </el-option-group>
          <el-option-group label="其他分组和内置去向">
            <el-option v-for="choice in groupChoices" :key="choice.value" v-bind="choice" />
          </el-option-group>
        </el-select>
      </el-form-item>
      <p class="ws-hint">这里的调整只用于当前订阅，修改后自动保存。</p>
      <div class="group-actions">
        <el-button v-if="group.explicit" text :disabled="pending" @click="reset">恢复自动匹配</el-button>
        <el-button v-if="unresolved.includes(group.name) && canUseDefault" text :disabled="pending" @click="useDefault">跟随默认代理</el-button>
      </div>
    </el-form>
    <template #footer><el-button @click="visible = false">完成</el-button></template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from "vue";
import { ElMessageBox } from "element-plus";
import { chainName } from "../../utils/chainNames";
const props = defineProps({ data: Object, settings: Object, busy: Boolean, pending: Boolean, unresolved: Array });
const emit = defineEmits(["change"]);
const visible = ref(false), groupName = ref("");
const groups = computed(() => props.data.routing?.groups || []);
const orderedGroups = computed(() => [
  ...groups.value.filter(item => props.unresolved.includes(item.name)),
  ...groups.value.filter(item => !props.unresolved.includes(item.name)),
]);
const group = computed(() => groups.value.find(item => item.name === groupName.value));
const members = computed(() => {
  if (!group.value) return [];
  const aliases = props.data.routing?.memberAliases || {};
  return [...new Set((props.settings.bindings?.[group.value.name] ?? group.value.members)
    .flatMap(member => Object.hasOwn(aliases, member) ? aliases[member] : [member]))];
});
const nodes = computed(() => {
  const localIds = new Set(props.data.nodes.map(node => node.id));
  return [...props.data.nodes, ...props.data.inventory.filter(node =>
    !localIds.has(node.id) && members.value.includes("node:" + node.id))];
});
function groupDependsOn(target, source, seen = new Set()) {
  if (target === source) return true;
  if (seen.has(target)) return false;
  seen.add(target);
  const definition = groups.value.find(item => item.name === target);
  return definition?.members.some(member => member.startsWith("group:") && groupDependsOn(member.slice(6), source, seen)) || false;
}
const canUseDefault = computed(() => !groupDependsOn("代理选择", groupName.value));
const groupChoices = computed(() => {
  const choices = [
    { label: "直接连接", value: "DIRECT" },
    { label: "拦截", value: "REJECT" },
  ];
  const byName = new Set(["代理选择", ...groups.value.map(group => group.name)]);
  for (const name of byName)
    if (!groupDependsOn(name, groupName.value) || members.value.includes("group:" + name))
      choices.push({ value: "group:" + name, label: name });
  return choices;
});
function open(name) {
  groupName.value = name || orderedGroups.value[0]?.name || "";
  visible.value = true;
}
function bind(items) {
  props.settings.bindings = { ...(props.settings.bindings || {}), [groupName.value]: items };
  emit("change");
}
function reset() {
  const bindings = { ...(props.settings.bindings || {}) };
  delete bindings[groupName.value];
  props.settings.bindings = bindings;
  emit("change");
}
async function useDefault() {
  try {
    await ElMessageBox.confirm(
      `“${groupName.value}”将使用客户端里「代理选择」的出口。`,
      "跟随默认代理",
      { confirmButtonText: "确认跟随默认代理", cancelButtonText: "取消", type: "warning" },
    );
    bind(["group:代理选择"]);
  } catch {}
}
defineExpose({ open });
</script>

<style scoped>
.group-select { width: 100%; }
.group-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.group-actions :deep(.el-button) { margin: 0; min-height: 44px; }
</style>

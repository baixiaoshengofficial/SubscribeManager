<template>
  <section class="ws-setting-card ws-template-setup">
    <div class="ws-routing-card-heading">
      <div>
        <h3>当前模板</h3>
        <h4>{{ settings.templateId ? title : '尚未选择模板' }}</h4>
      </div>
      <div class="ws-template-primary-actions">
        <el-button :type="settings.templateId ? 'default' : 'primary'" :disabled="locked" @click="$emit('manage')">
          {{ settings.templateId ? '更换模板' : '选择模板' }}
        </el-button>
        <el-button v-if="activeTemplate?.updatable" :disabled="locked" :loading="updating"
          @click="$emit('update', activeTemplate)">更新模板</el-button>
      </div>
    </div>
    <template v-if="!settings.templateId">
      <p class="ws-hint">目前默认走代理。</p>
    </template>
    <template v-else>
      <TemplateSummary :local-template="data.localTemplate" :routing="data.routing" />
      <div v-if="!pending && (!enabledNodes || unresolved.length || otherIssues.length)" class="ws-setup-attention">
        <template v-if="!enabledNodes">
          <strong>先添加或启用节点</strong>
          <el-button text @click="$emit('nodes')">去节点页</el-button>
        </template>
        <template v-else-if="unresolved.length">
          <strong>{{ unresolved.length }} 个分组需要设置成员</strong>
          <el-button text :disabled="locked" @click="groupSettings.open(unresolved[0])">分配节点</el-button>
        </template>
        <details v-if="otherIssues.length">
          <summary>查看配置问题</summary>
          <ul class="ws-binding-issues">
            <li v-for="issue in otherIssues" :key="issue">{{ issue }}</li>
          </ul>
        </details>
      </div>
      <div class="ws-template-controls">
        <el-button v-if="activeTemplate" :disabled="locked" @click="$emit('edit', settings.templateId)">编辑模板</el-button>
        <el-dropdown trigger="click" :disabled="locked" @command="manage">
          <el-button :disabled="locked" aria-label="当前模板操作">更多</el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-if="routing?.groups.length && !unresolved.length" command="groups">设置分组节点</el-dropdown-item>
              <el-dropdown-item command="remove">移除模板</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </template>
    <TemplateGroupSettings ref="groupSettings" :data="data" :settings="settings" :busy="busy || updating" :pending="locked"
      :unresolved="unresolved" @change="$emit('change')" />
  </section>
</template>

<script setup>
import { computed, ref } from "vue";
import { ElMessageBox } from "element-plus";
import { templateTitle } from "../../utils/templateSetup";
import TemplateGroupSettings from "./TemplateGroupSettings.vue";
import TemplateSummary from "./TemplateSummary.vue";

const props = defineProps({ settings: Object, data: Object, busy: Boolean, pending: Boolean, updating: Boolean });
const emit = defineEmits(["change", "manage", "choose", "nodes", "edit", "update"]);
const groupSettings = ref();
const routing = computed(() => props.data.routing);
const locked = computed(() => props.busy || props.pending || props.updating);
const activeTemplate = computed(() => {
  const template = props.data.localTemplate?.template;
  return template?.id === props.settings.templateId ? template : null;
});
const title = computed(() => templateTitle(activeTemplate.value));
const enabledNodes = computed(() => props.data.nodes.some(node => node.enabled !== 0 && !node.source_missing));
const isBindingIssue = (issue, name) => issue.startsWith(`策略组“${name}”`) &&
  /没有匹配的节点|引用的|引用了|匹配条件/.test(issue);
const unresolved = computed(() => (routing.value?.groups || [])
  .filter(group => routing.value.issues.some(issue => isBindingIssue(issue, group.name)))
  .map(group => group.name));
const otherIssues = computed(() => (routing.value?.issues || [])
  .filter(issue => !unresolved.value.some(name => isBindingIssue(issue, name))));
async function manage(command) {
  if (command === "groups") return groupSettings.value.open();
  try {
    await ElMessageBox.confirm("移除后会使用默认代理设置，已添加的网站例外会保留。", "移除模板", {
      confirmButtonText: "移除模板", cancelButtonText: "取消", type: "warning",
    });
    emit("choose", null);
  } catch {}
}
</script>

<style scoped>
.ws-routing-card-heading { flex-wrap: wrap; }
.ws-routing-card-heading > div:first-child { flex: 1 1 9rem; min-width: 0; overflow-wrap: anywhere; }
.ws-template-primary-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.ws-template-primary-actions .el-button { margin: 0; }
.ws-template-controls { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.ws-setup-attention { margin-block: 12px; }
</style>

<template>
  <div class="ws-app" data-testid="workspace">
    <WorkspaceSidebar
      :subscriptions="subscriptions" :path="path" :busy="busy" :loading="loading"
      :resource-view="resourceView" :library-active="libraryActive" :agents-active="agentsActive"
      @return="returnToSubscription()" @refresh="refreshCurrent" @create="createSubscription"
      @select="openSubscription" @library="openLibrary" @agents="openAgents"
    />
    <section class="ws-main" v-loading="loading" :aria-label="agentsActive ? 'Agent 管理' : libraryActive ? '规则与模板工作区' : '订阅工作区'">
      <AgentManager v-if="agentsActive" />
      <RuleLibrary
        v-else-if="libraryActive"
        :view="resourcePage"
        @navigate="navigateLibrary"
        @preview="showResource"
      />
      <div v-else-if="!data" class="ws-empty">
        <el-icon class="ws-empty-icon" aria-hidden="true"><FolderAdd /></el-icon>
        <h2>把节点整理成自己的订阅</h2>
        <p>新建订阅后，就可以添加节点、分组和代理链。</p>
        <el-button type="primary" @click="createSubscription"
          >新建订阅</el-button
        >
      </div>
      <template v-else>
        <header class="ws-page-heading">
          <div>
            <p class="ws-eyebrow">我的订阅 / {{ data.subscription.name }}</p>
            <h1>{{ data.subscription.name }}</h1>
            <p class="ws-hint ws-subscription-stats">
              <span><strong>{{ data.nodes.length + settings.chains.length }}</strong> 个节点<span v-if="settings.chains.length">（含 {{ settings.chains.length }} 条代理链）</span></span>
              <span><strong>{{ data.groups.length }}</strong> 个分组</span>
            </p>
          </div>
          <div class="ws-actions ws-page-actions">
            <div class="ws-autosave" aria-live="polite">
              <el-icon aria-hidden="true"><CircleCheck /></el-icon>
              <span class="ws-save-state">{{ saveError ? "保存未完成" : saving || unsaved ? "正在保存…" : "已保存" }}</span>
            </div>
            <div class="ws-output-buttons">
              <el-button :disabled="busy" @click="outputPanel.open('preview')"><el-icon aria-hidden="true"><View /></el-icon>预览配置</el-button>
              <el-button type="primary" plain :disabled="busy" @click="outputPanel.open('export')"><el-icon aria-hidden="true"><Link /></el-icon>导出链接</el-button>
            </div>
          </div>
        </header>
        <div
          class="ws-output-status"
          :class="{ pending: !data.output.current || unsaved || busy, 'sr-only': !saveError && (data.output.current || unsaved || saving || busy) }"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span class="ws-status-dot"></span
          ><span>{{
            saveError
              ? `${saveError.message}；本次修改尚未更新到订阅。${saveError.code === 'INVALID_PREFERENCES' ? '填写完整后会自动保存。' : '请重试保存。'}`
              : unsaved || saving || busy
              ? "正在自动保存并更新订阅…"
              : data.output.current
                ? "订阅内容已更新"
                : data.output.error
                  ? `设置已保存，${data.routing?.issues.length ? "模板还有设置需要处理" : data.output.error}。 ${data.output.available ? "订阅暂时使用上次可用配置。" : "完成设置后会自动生成订阅。"}`
                  : "设置会自动保存；添加节点后，订阅会自动生成。"
          }}</span
          ><el-button
            v-if="data.routing?.issues.length && tab !== 'rules'"
            text
            size="small"
            @click="tab = 'rules'"
            >检查模板设置</el-button
          ><el-button
            v-if="saveError && saveError.code !== 'INVALID_PREFERENCES' && !saving"
            text
            size="small"
            @click="retrySave"
            >重试保存</el-button
          >
        </div>
        <nav class="ws-page-tabs ws-subscription-tabs" aria-label="订阅页面">
          <button
            v-for="item in tabs"
            :key="item.id"
            :class="{ active: tab === item.id }"
            :aria-current="tab === item.id ? 'page' : undefined"
            @click="switchTab(item.id)"
          >
            <el-icon aria-hidden="true"><component :is="item.icon" /></el-icon>{{ item.label
            }}<span v-if="item.id === 'chains'" class="ws-count">{{
              settings.chains.length
            }}</span>
          </button>
        </nav>
        <div class="ws-tab-content">
          <template v-if="tab === 'nodes'"
            ><div class="ws-section-heading">
              <div>
                <h2>节点</h2>
                <p class="ws-hint">
                  按分组或来源管理节点。
                </p>
              </div>
              <div class="ws-actions ws-node-primary-actions">
                <el-button :disabled="busy" @click="openImport"
                  ><el-icon aria-hidden="true"><Download /></el-icon>导入订阅</el-button
                ><el-button type="primary" :disabled="busy" aria-label="＋ 添加节点" @click="openNode()"
                  ><el-icon aria-hidden="true"><Plus /></el-icon>添加节点</el-button
                >
              </div>
            </div>
            <NodePanel
              ref="nodePanel"
              :key="data.subscription.id"
              :data="data"
              :chains="settings.chains"
              :busy="busy || saving"
              :updating-source="updatingSource"
              @layout="saveLayout"
              @sort="sortNodes"
              @group="changeGroup"
              @add="openNode"
              @edit="(node) => openNode(node.group_id, node)"
              @delete="deleteNode"
              @toggle="toggleNode"
              @toggle-chain="toggleChain"
              @edit-chain="editChain"
              @copy="copy"
              @batch="batchNodes"
              @source-update="updateSource"
              @source-edit="editSource"
              @source-action="sourceAction"
              @manage-agents="openAgents"
          /></template>
          <ChainPanel
            v-else-if="tab === 'chains'"
            :settings="settings"
            :nodes="data.nodes"
            :inventory="data.inventory"
            :focus-id="editingChainId"
            @change="scheduleSave"
          />
          <RoutingPanel
            v-else-if="tab === 'rules'"
            :key="path"
            :settings="settings"
            :data="data"
            :busy="busy"
            :pending="unsaved || saving"
            :save-error="saveError"
            :before-read="flushSettings"
            :updating-template="Boolean(updating[settings.templateId])"
            @change="scheduleSave"
            @choose="useTemplate"
            @changed="refreshLibraryState"
            @update-template="template => updateResource('templates', template)"
            @nodes="tab = 'nodes'"
          />
          <SubscriptionSettings
            v-else
            :data="data"
            :preferences="preferences"
            :busy="busy"
            :pending="unsaved || saving"
            @change="scheduleSave"
            :address-changing="address !== path && !saveError"
            :address-error="address !== path ? saveError?.message || '' : ''"
            @address="changeSubscriptionAddress"
            @delete="deleteSubscription"
          />
        </div>
      </template>
    </section>
    <el-dialog
      v-model="createDialog"
      title="新建订阅"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top" @submit.prevent="submitCreateSubscription">
        <el-form-item label="订阅名称"
          ><el-input
            v-model="createForm.name"
            aria-label="订阅名称"
            placeholder="例如：日常使用"
        /></el-form-item>
        <el-form-item label="访问路径"
          ><el-input v-model="createForm.path" aria-label="访问路径" />
          <p class="ws-hint">
            5–50 位小写字母、数字或连字符，已为你随机生成。
          </p></el-form-item
        >
      </el-form>
      <template #footer
        ><el-button @click="createDialog = false">取消</el-button
        ><el-button
          type="primary"
          :loading="busy"
          @click="submitCreateSubscription"
          >创建订阅</el-button
        ></template
      >
    </el-dialog>
    <WorkspaceNodeDialogs v-model:node-open="nodeDialog" v-model:import-open="importDialog"
      :node-form="nodeForm" :import-form="importForm" :groups="data?.groups || []" :busy="busy"
      @save-node="saveNode" @submit-import="submitImport" @clear-import="clearImportForm" />
    <SubscriptionOutput v-if="data" ref="outputPanel" :path="path" :data="data" :pending="unsaved || saving || busy" :save-error="saveError" :before-read="flushSettings" @copy="copy" />
    <el-dialog v-model="resourceDialog" :title="resourceTitle" width="850px"
      ><pre class="ws-resource-content">{{ resourceContent }}</pre>
      <template #footer
        ><el-button @click="copy(resourceContent)">复制内容</el-button
        ><el-button @click="downloadResource">下载文件</el-button></template
      ></el-dialog
    >
  </div>
</template>
<script setup>
import {
  ref,
  provide,
  watch,
  defineAsyncComponent,
  onMounted,
  onBeforeUnmount,
} from "vue";
import { ElMessage } from "element-plus";
import { FolderAdd, Connection, CircleCheck, View, Link, Download, Plus, Grid, SetUp, Setting } from "@element-plus/icons-vue";
import { workspaceApi as api } from "../api/workspace";
import { resourceUpdatesKey, useResourceUpdates } from "../composables/useResourceUpdates";
import { useWorkspaceSettings } from "../composables/useWorkspaceSettings";
import { useWorkspaceNavigation } from "../composables/useWorkspaceNavigation";
import { useSubscriptionActions } from "../composables/useSubscriptionActions";
import { useWorkspaceNodes } from "../composables/useWorkspaceNodes";
import WorkspaceSidebar from "../components/workspace/WorkspaceSidebar.vue";
import WorkspaceNodeDialogs from "../components/workspace/WorkspaceNodeDialogs.vue";
import NodePanel from "../components/workspace/NodePanel.vue";
import ChainPanel from "../components/workspace/ChainPanel.vue";
import SubscriptionOutput from "../components/workspace/SubscriptionOutput.vue";
import SubscriptionSettings from "../components/workspace/SubscriptionSettings.vue";
import RoutingPanel from "../components/workspace/RoutingPanel.vue";
const RuleLibrary = defineAsyncComponent(
  () => import("../components/workspace/RuleLibrary.vue"),
);
const AgentManager = defineAsyncComponent(
  () => import("../components/workspace/AgentManager.vue"),
);
import "../workspace.css";
import "../styles/workspace-routing.css";
import "../styles/workspace-templates.css";
import "../workspace-responsive.css";
const outputPanel = ref(), nodePanel = ref();
const path = ref("");
const busy = ref(false), tab = ref("nodes");
const resourceTitle = ref("资源内容");
const resourceExtension = ref("yaml");
const resourceDialog = ref(false), resourceContent = ref("");
const editingChainId = ref(null);
const tabs = [
  { id: "nodes", label: "节点", icon: Grid },
  { id: "chains", label: "链式代理", icon: Connection },
  { id: "rules", label: "分流设置", icon: SetUp },
  { id: "settings", label: "订阅设置", icon: Setting },
];
const error = (e) => ElMessage.error(e.message || "操作失败，请重试");
const {
  data,
  settings,
  preferences,
  address,
  saveError,
  saving,
  unsaved,
  accept,
  scheduleSave,
  flushSettings,
  refreshWorkspace,
  dispose,
} = useWorkspaceSettings({ path, api, onError: error });
const resourceUpdates = useResourceUpdates(refreshLibraryState);
provide(resourceUpdatesKey, resourceUpdates);
const { updating, updateResource, followUpdate } = resourceUpdates;
watch(() => data.value?.localTemplate?.runningUpdateId, (id) => {
  if (id) followUpdate(id, data.value.localTemplate.template.id);
});
defineExpose({ flushSettings });
const {
  subscriptions, loading, resourcePage, resourceView, agentsActive, libraryActive,
  openSubscription, openLibrary, openAgents, returnToSubscription, navigateLibrary,
  refreshCurrent, refreshSubscriptions,
} = useWorkspaceNavigation({ path, busy, data, accept, unsaved, flushSettings, refreshWorkspace,
  onSubscriptionChange: () => { tab.value = "nodes"; }, onError: error });

const { createDialog, createForm, createSubscription, submitCreateSubscription,
  changeSubscriptionAddress, deleteSubscription } = useSubscriptionActions({
  path, busy, data, settings, address, unsaved, saving, scheduleSave, flushSettings,
  subscriptions, refreshSubscriptions, openSubscription, onError: error,
});

const {
  nodeDialog, importDialog, nodeForm, importForm, updatingSource, saveLayout,
  sortNodes, changeGroup, openNode, saveNode, openImport, clearImportForm, editSource,
  submitImport, updateSource, sourceAction, deleteNode, toggleNode, batchNodes,
} = useWorkspaceNodes({ path, data, busy, mutate, showSources: () => nodePanel.value?.showSources() });

function switchTab(nextTab) {
  editingChainId.value = null;
  tab.value = nextTab;
}
function editChain(id) {
  editingChainId.value = id;
  tab.value = "chains";
}
function toggleChain(id, enabled) {
  const chain = settings.value.chains.find(item => item.id === id);
  if (!chain) return;
  chain.enabled = enabled;
  scheduleSave();
}
async function retrySave() {
  try { await flushSettings(); } catch (value) { error(value); }
}
async function refreshLibraryState() {
  if (!path.value) return;
  try {
    await refreshWorkspace();
  } catch (errorValue) {
    error(errorValue);
  }
}
async function useTemplate(id) {
  if (!data.value || (settings.value.templateId || null) === id) return;
  settings.value.templateId = id;
  settings.value.bindings = {};
  settings.value.disabledTemplateRuleIds = [];
  delete settings.value.templateRuleAdaptations;
  scheduleSave();
  try {
    await flushSettings();
    ElMessage.success(id ? "模板已保存" : "已移除模板");
  } catch (errorValue) {
    error(errorValue);
  }
}
async function mutate(callback, message) {
  if (busy.value) return false;
  busy.value = true;
  try {
    await flushSettings();
    const result = await callback();
    if (result?.data?.groups) accept(result);
    else accept(await api.workspace(path.value));
    await refreshSubscriptions();
    if (message) ElMessage.success(message);
    return true;
  } catch (e) {
    error(e);
    return false;
  } finally {
    busy.value = false;
  }
}
function showResource({ title, content, extension = "txt" }) {
  resourceTitle.value = title;
  resourceContent.value = content;
  resourceExtension.value = extension;
  resourceDialog.value = true;
}
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    ElMessage.success("已复制");
  } catch {
    ElMessage.error("复制失败，请手动选择内容复制");
  }
}
function downloadResource() {
  const url = URL.createObjectURL(
    new Blob([resourceContent.value], { type: "text/yaml;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${path.value}.${resourceExtension.value}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function beforeUnload(event) {
  if (unsaved.value || saving.value) {
    event.preventDefault();
    event.returnValue = "";
  }
}
onMounted(() => window.addEventListener("beforeunload", beforeUnload));
onBeforeUnmount(() => {
  dispose();
  window.removeEventListener("beforeunload", beforeUnload);
});
</script>

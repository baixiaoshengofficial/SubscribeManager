<template>
  <section class="ws-agent-manager">
    <header class="ws-section-heading">
      <div>
        <h1>Agent 管理</h1>
        <p class="agent-meta">Agent 仅用于从设备发起节点测速。</p>
        <p v-if="installerVersion" class="agent-meta">当前安装包 {{ installerVersion }}</p>
      </div>
      <el-button type="primary" @click="openForm()">
        <el-icon aria-hidden="true"><Plus /></el-icon>添加 Agent
      </el-button>
    </header>

    <div v-if="agents.length" class="ws-toolbar agent-toolbar">
      <el-input v-model="search" clearable aria-label="搜索 Agent" placeholder="搜索 Agent 名称" />
      <span class="ws-hint">{{ onlineCount }} / {{ agents.length }} 台在线</span>
      <el-button :loading="refreshing" @click="refresh(true)">刷新状态</el-button>
    </div>
    <div v-if="loadError" class="agent-error" role="status">
      <span>{{ loadError }}</span>
      <el-button text :disabled="refreshing" @click="refresh(true)">重试</el-button>
    </div>
    <el-empty v-else-if="loaded && !agents.length" description="还没有 Agent" />
    <el-empty v-else-if="agents.length && !filtered.length" description="没有找到匹配的 Agent。" />

    <ul v-if="filtered.length" class="agent-list" aria-label="Agent 列表">
      <li v-for="agent in filtered" :key="agent.id" class="ws-setting-card agent-row">
        <div class="agent-details">
          <div class="agent-name">
            <strong>{{ agent.name }}</strong>
            <el-tag :type="agent.online ? 'success' : 'info'" effect="plain">{{ agent.online ? '在线' : '离线' }}</el-tag>
          </div>
          <small class="ws-hint">{{ agent.version ? `${agent.online ? 'Agent 版本' : '上次上报版本'} ${agent.version}` : '版本未上报' }}</small>
        </div>
        <div class="ws-actions agent-actions">
          <el-button :disabled="busy" @click="install(agent)">{{ agent.online ? '重新安装' : '安装' }}</el-button>
          <el-button :disabled="busy" @click="openForm(agent)">编辑</el-button>
          <el-button text type="danger" :disabled="busy" @click="remove(agent)">删除</el-button>
        </div>
      </li>
    </ul>

    <el-dialog v-model="formOpen" :title="editing ? '编辑 Agent' : '添加 Agent'" width="480px"
      :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy">
      <el-form label-position="top" @submit.prevent="save">
        <el-form-item label="Agent 名称">
          <el-input v-model="name" maxlength="60" aria-label="Agent 名称" placeholder="例如：家里的路由器" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="busy" @click="formOpen = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!name.trim()" @click="save">
          {{ editing ? '保存' : '创建并安装' }}
        </el-button>
      </template>
    </el-dialog>

    <AgentInstallDialog v-model="installOpen" :active-install="activeInstall" :installed="installed" @closed="closeInstall" />
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Plus } from '@element-plus/icons-vue';
import AgentInstallDialog from './AgentInstallDialog.vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { agentsApi as api } from "../../api/agents";

const agents = ref([]);
const installerVersion = ref('');
const search = ref('');
const loaded = ref(false);
const loadError = ref('');
const refreshing = ref(false);
const busy = ref(false);
const formOpen = ref(false);
const editing = ref(null);
const name = ref('');
const installOpen = ref(false);
const activeInstall = ref(null);
const pendingInstalls = new Map();
const onlineCount = computed(() => agents.value.filter(agent => agent.online).length);
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return agents.value.filter(agent => agent.name.toLowerCase().includes(keyword));
});
const installed = computed(() => agents.value.some(agent => agent.id === activeInstall.value?.id && agent.online));

let refreshTimer;
let requestNumber = 0;

async function refresh(manual = false) {
  const request = ++requestNumber;
  if (manual) refreshing.value = true;
  try {
    const { data, installerVersion: availableVersion } = await api.agents();
    if (request !== requestNumber) return;
    agents.value = data;
    installerVersion.value = availableVersion || '';
    for (const agent of data) if (agent.online) pendingInstalls.delete(agent.id);
    loadError.value = '';
  } catch (error) {
    if (request === requestNumber) loadError.value = error.message || 'Agent 列表加载失败';
  } finally {
    if (request === requestNumber) {
      loaded.value = true;
      refreshing.value = false;
    }
  }
}

function openForm(agent = null) {
  editing.value = agent;
  name.value = agent?.name || '';
  formOpen.value = true;
}

function showInstall(data) {
  pendingInstalls.set(data.id, data);
  activeInstall.value = data;
  installOpen.value = true;
}

function closeInstall() {
  if (!installOpen.value) activeInstall.value = null;
}

async function save() {
  if (busy.value || !name.value.trim()) return;
  busy.value = true;
  try {
    if (editing.value) {
      const { data } = await api.updateAgent(editing.value.id, name.value.trim());
      const pending = pendingInstalls.get(data.id);
      if (pending) pending.name = data.name;
    } else {
      const { data } = await api.createAgent(name.value.trim());
      showInstall(data);
    }
    formOpen.value = false;
    await refresh();
  } catch (error) {
    ElMessage.error(error.message || 'Agent 保存失败');
  } finally { busy.value = false; }
}

async function install(agent) {
  const pending = pendingInstalls.get(agent.id);
  if (pending) { showInstall(pending); return; }
  try {
    await ElMessageBox.confirm('生成新命令后，这台 Agent 的原配对会失效。', `重新配对「${agent.name}」`, { type: 'warning' });
  } catch { return; }
  busy.value = true;
  try {
    const { data } = await api.pairAgent(agent.id);
    agents.value = agents.value.map(item => item.id === agent.id ? { ...item, online: false } : item);
    showInstall({ ...data, name: agent.name });
    await refresh();
  } catch (error) {
    ElMessage.error(error.message || '安装命令生成失败');
  } finally { busy.value = false; }
}

async function remove(agent) {
  try {
    await ElMessageBox.confirm('删除后会断开该设备并清除它的测速记录。', `删除「${agent.name}」`, { type: 'warning' });
  } catch { return; }
  busy.value = true;
  try {
    await api.removeAgent(agent.id);
    pendingInstalls.delete(agent.id);
    await refresh();
  } catch (error) {
    ElMessage.error(error.message || 'Agent 删除失败');
  } finally { busy.value = false; }
}

onMounted(() => {
  refresh();
  refreshTimer = setInterval(() => { if (!document.hidden && !busy.value) refresh(); }, 3500);
});
onBeforeUnmount(() => {
  clearInterval(refreshTimer);
  ++requestNumber;
});
</script>

<style scoped>
.ws-agent-manager > * + * { margin-top: 16px; }
.ws-agent-manager h1 { margin: 0; }
.agent-meta { margin: 6px 0 0; color: var(--text-muted); font-size: 13px; line-height: 1.5; }
.agent-details { display: grid; gap: 4px; min-width: 0; }
.agent-toolbar .el-input { width: min(260px, 100%); }
.agent-error, .agent-row, .agent-name, .agent-list { padding: 0; list-style: none; display: grid; gap: 10px; }
.agent-row { justify-content: space-between; flex-wrap: wrap; margin: 0; }
.agent-name { min-width: 0; flex-wrap: wrap; }
.agent-name strong { overflow-wrap: anywhere; }
.agent-actions { gap: 8px; }
.agent-actions .el-button { margin: 0; }
@media (max-width: 640px) {
  .agent-toolbar .el-input { width: 100%; }
  .agent-row { align-items: stretch; }
  .agent-actions { width: 100%; }
  .agent-actions .el-button { min-height: 44px; }
}
</style>

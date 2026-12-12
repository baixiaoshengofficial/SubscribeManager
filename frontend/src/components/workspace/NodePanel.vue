<template>
  <section class="nodes-panel">
    <div class="ws-toolbar">
      <div class="ws-segments" role="group" aria-label="节点查看方式">
        <button
          v-for="option in modes"
          :key="option.id"
          type="button"
          :class="{ active: mode === option.id }"
          :aria-pressed="mode === option.id"
          @click="mode = option.id"
        >
          {{ option.label }}
        </button>
      </div>
      <div class="ws-actions ws-node-tools">
        <el-input
          v-model="search"
          placeholder="搜索节点、协议或来源"
          clearable
          class="node-search"
          aria-label="搜索节点"
          :prefix-icon="Search"
        />
        <el-dropdown class="ws-node-sort" trigger="click" :disabled="sortDisabled"
          @command="sortNodes">
          <el-button :disabled="sortDisabled" aria-label="节点排序">
            <el-icon aria-hidden="true"><Sort /></el-icon>排序
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="name-asc">名称 A–Z</el-dropdown-item>
              <el-dropdown-item command="name-desc">名称 Z–A</el-dropdown-item>
              <el-dropdown-item command="added-desc" divided>最近添加</el-dropdown-item>
              <el-dropdown-item command="added-asc">最早添加</el-dropdown-item>
              <el-dropdown-item command="chain" divided :disabled="!hasChainNodes">按代理链顺序</el-dropdown-item>
              <el-dropdown-item v-for="test in sortTests" :key="test.method" :command="test.orderBy"
                :disabled="!completedTests.has(test.method) || Boolean(latencyProgress)">
                {{ test.streams ? test.label + '速度从高到低' : test.label + '从低到高' }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button :disabled="!latencyProgress && (busy || !data.nodes.length)" @click="openSpeedTest()">
          {{ latencyProgress ? '测速中' : '节点测速' }}
        </el-button>
        <el-button :aria-pressed="cards" @click="cards = !cards"><el-icon aria-hidden="true"><List v-if="cards" /><Grid v-else /></el-icon>{{
          cards ? '列表' : '卡片'
        }}</el-button
        ><el-button :disabled="busy" @click="newGroup">新建分组</el-button
        ><el-button
          text
          :disabled="busy || !visibleIds.length"
          @click="selectVisible"
          >{{ allVisibleSelected ? '取消全选' : '全选' }}</el-button
        >
      </div>
    </div>
    <p v-if="search" class="ws-hint" role="status">
      清空搜索后可排序或拖动节点。
    </p>
    <div class="ws-selection" v-if="selected.length">
      <span>已选 {{ selected.length }} 个节点</span
      ><el-button
        size="small"
        :disabled="busy"
        @click="$emit('batch', { action: 'enable', ids: [...selected] })"
        >启用</el-button
      ><el-button
        size="small"
        :disabled="busy"
        @click="$emit('batch', { action: 'disable', ids: [...selected] })"
        >停用</el-button
      ><el-button
        size="small"
        type="danger"
        plain
        :disabled="busy"
        @click="$emit('batch', { action: 'delete', ids: [...selected] })"
        >删除</el-button
      ><el-select
        placeholder="移动到分组"
        aria-label="批量移动到分组"
        @change="moveSelected"
        style="width: 180px"
        ><el-option
          v-for="group in data.groups"
          :key="group.id"
          :label="group.name"
          :value="group.id" /></el-select
      ><el-button text @click="selected = []">取消选择</el-button>
    </div>
    <div ref="groupRoot" class="ws-groups">
      <section
        v-for="group in displayedGroups"
        :key="group.id"
        class="ws-node-group"
        :data-group-id="group.id"
      >
        <header class="ws-group-header">
          <button
            v-if="mode === 'group'"
            class="ws-grip group-grip"
            :disabled="busy || !!search"
            aria-label="拖动分组"
            title="拖动分组"
          >
            <DragHandle />
          </button>
          <button
            class="ws-collapse"
            :aria-expanded="!collapsed[group.id]"
            :aria-label="`${collapsed[group.id] ? '展开' : '收起'} ${group.name}`"
            @click="collapsed[group.id] = !collapsed[group.id]"
          >
            <el-icon aria-hidden="true"><ArrowRight v-if="collapsed[group.id]" /><ArrowDown v-else /></el-icon>
          </button>
          <strong>{{ group.name }}</strong
          ><span class="ws-count">{{ group.nodes.length + group.chains.length }}</span
          ><span v-if="group.is_default" class="ws-badge">默认</span>
          <div v-if="group.source" class="ws-group-actions ws-source-actions">
            <span v-if="group.source.updated_at" class="ws-hint">
              更新于 {{ new Date(group.source.updated_at).toLocaleString('zh-CN', {
                month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
              }) }}
            </span>
            <el-button
              size="small"
              :loading="updatingSource === group.source.id"
              :disabled="busy"
              @click="$emit(group.source.connected ? 'source-update' : 'source-edit', group.source)"
            >{{ group.source.connected ? '更新节点' : '编辑来源' }}</el-button>
            <el-dropdown
              trigger="click"
              :disabled="busy"
              @command="command => $emit('source-action', command, group.source)"
            >
              <button class="ws-more" :disabled="busy" aria-label="来源操作"><el-icon aria-hidden="true"><MoreFilled /></el-icon></button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-if="group.source.connected" command="edit">编辑来源</el-dropdown-item>
                  <el-dropdown-item v-if="group.source.excludedCount" command="restore">恢复已删除节点（{{ group.source.excludedCount }}）</el-dropdown-item>
                  <el-dropdown-item command="remove" divided>移除来源</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
          <div v-if="mode === 'group'" class="ws-group-actions">
            <el-button text size="small" :disabled="busy" aria-label="＋ 添加节点" @click="$emit('add', group.id)"
              ><el-icon aria-hidden="true"><Plus /></el-icon>添加节点</el-button
            ><el-dropdown trigger="click" @command="(command) => groupAction(command, group)"
              ><button class="ws-more" aria-label="分组操作"><el-icon aria-hidden="true"><MoreFilled /></el-icon></button
              ><template #dropdown
                ><el-dropdown-menu
                  ><el-dropdown-item command="rename">重命名</el-dropdown-item
                  ><el-dropdown-item command="up" :disabled="busy || !!search || data.groups[0]?.id === group.id">上移分组</el-dropdown-item
                  ><el-dropdown-item command="down" :disabled="busy || !!search || data.groups.at(-1)?.id === group.id">下移分组</el-dropdown-item
                  ><el-dropdown-item v-if="!group.is_default" command="default"
                    >设为默认分组</el-dropdown-item
                  ><el-dropdown-item
                    command="delete"
                    :disabled="!!group.is_default || !!group.total"
                    >删除空分组</el-dropdown-item
                  ></el-dropdown-menu
                ></template
              ></el-dropdown
            >
          </div>
        </header>
        <div
          class="ws-node-drop"
          :class="{
            'ws-card-grid': cards,
            'ws-collapsed-drop': collapsed[group.id],
          }"
          :data-container-id="group.id"
        >
          <article
            v-for="node in group.nodes"
            :key="node.id"
            class="ws-node"
            :class="{
              'is-disabled': node.enabled === 0,
              'ws-selected': selected.includes(node.id),
            }"
            :data-node-id="node.id"
            v-show="!collapsed[group.id]"
          >
            <button
              class="ws-grip node-grip"
              :disabled="busy || !!search"
              aria-label="拖动节点"
              title="拖动节点"
            >
              <DragHandle />
            </button>
            <el-checkbox
              :model-value="selected.includes(node.id)"
              @change="(value) => selectNode(node.id, value)"
              :aria-label="`选择 ${node.name}`"
            />
            <div class="ws-node-info">
              <strong>{{ node.name }}</strong
              ><span
                >{{ serverName(node)
                }}<span v-if="mode !== 'source'">
                  · {{ node.source_name || '自行添加' }}</span
                ></span
              >
              <NodeLatencyBadge :results="latencyFor(node.id)" />
            </div>
            <span class="ws-protocol">{{
              (node.type || 'unknown').replace('://', '').toUpperCase()
            }}</span>
            <el-switch
              :model-value="node.enabled !== 0"
              :disabled="busy"
              :aria-label="`启用 ${node.name}`"
              @change="(value) => $emit('toggle', node, value)"
            />
            <el-dropdown trigger="click" @command="(command) => nodeAction(command, node)"
              ><button class="ws-more" aria-label="节点操作"><el-icon aria-hidden="true"><MoreFilled /></el-icon></button
              ><template #dropdown
                ><el-dropdown-menu
                  ><el-dropdown-item command="edit">编辑节点</el-dropdown-item
                  ><el-dropdown-item command="copy"
                    >复制节点链接</el-dropdown-item
                  ><el-dropdown-item command="speed-test" :disabled="busy || Boolean(latencyProgress)">测速</el-dropdown-item
                  ><el-dropdown-item command="up" :disabled="busy || !!search || group.nodes[0]?.id === node.id">上移节点</el-dropdown-item
                  ><el-dropdown-item command="down" :disabled="busy || !!search || group.nodes.at(-1)?.id === node.id">下移节点</el-dropdown-item
                  ><el-dropdown-item
                    v-for="target in data.groups"
                    :key="target.id"
                    :command="`move:${target.id}`"
                    :disabled="target.id === node.group_id"
                    >移到 {{ target.name }}</el-dropdown-item
                  ><el-dropdown-item command="delete" divided
                    >删除节点</el-dropdown-item
                  ></el-dropdown-menu
                ></template
              ></el-dropdown
            >
          </article>
          <article v-for="chain in group.chains" v-show="!collapsed[group.id]" :key="chain.id"
            class="ws-node ws-chain-node" :class="{ 'is-disabled': !chain.enabled }" :data-chain-id="chain.id">
            <div class="ws-node-info"><strong>{{ chain.displayName }}</strong></div>
            <span class="ws-protocol">链式代理</span>
            <el-switch :model-value="chain.enabled" :disabled="busy"
              :aria-label="`启用 ${chain.displayName}`" @change="value => $emit('toggle-chain', chain.id, value)" />
            <el-button text :disabled="busy" @click="$emit('edit-chain', chain.id)">编辑</el-button>
          </article>
          <div v-if="!group.nodes.length && !group.chains.length" class="ws-drop-empty">
            {{ search ? '没有匹配的节点' : group.source ? '暂无节点' : '暂无节点，可以拖到这里' }}
          </div>
          <div v-else-if="collapsed[group.id]" class="ws-drop-collapsed">
            {{
              mode === 'group' ? '可拖入节点' : `${group.nodes.length + group.chains.length} 个节点`
            }}
          </div>
        </div>
      </section>
    </div>
    <NodeSpeedDialog v-model="speedOpen" :testers="latencyTesters" :tester="latencyTester" :progress="latencyProgress"
      :targets="speedTargets" :all-targets="data.nodes" :result-for="latencyFor" @choose="chooseLatencyTester"
      @manage="$emit('manage-agents')" @measure="measureLatency" />
  </section>
</template>
<script setup>
import { ref, computed, watch } from 'vue';
import { useWorkspaceDrag } from '../../composables/useWorkspaceDrag';
import { useNodeLatency } from '../../composables/useNodeLatency';
import { isSpeedOrder, speedTests } from '../../utils/nodeLatency';
import { buildNodeGroups, droppedGroupOrder, droppedNodeOrder } from '../../utils/nodeLayout';
import { ElMessageBox } from 'element-plus';
import { Search, Sort, List, Grid, ArrowRight, ArrowDown, Plus, MoreFilled } from '@element-plus/icons-vue';
import DragHandle from '../ui/DragHandle.vue';
import NodeLatencyBadge from './NodeLatencyBadge.vue';
import NodeSpeedDialog from './NodeSpeedDialog.vue';
const props = defineProps({ data: Object, chains: Array, busy: Boolean, updatingSource: Number });
const emit = defineEmits([
  'layout',
  'sort',
  'group',
  'add',
  'edit',
  'delete',
  'toggle',
  'toggle-chain',
  'edit-chain',
  'error',
  'copy',
  'batch',
  'source-update',
  'source-edit',
  'source-action',
  'manage-agents',
]);
const mode = ref('group');
const cards = ref(window.matchMedia('(max-width: 768px)').matches);
const search = ref('');
const selected = ref([]);
const collapsed = ref({});
const groupRoot = ref();

const speedOpen = ref(false);
const speedTargets = ref([]);
const { testers: latencyTesters, tester: latencyTester, choose: chooseLatencyTester,
  progress: latencyProgress, resultFor: latencyFor, completedTests,
  measure: measureLatency } = useNodeLatency(() => props.data, () => emit('manage-agents'));
const sortTests = computed(() => speedTests.filter(test =>
  test.method === 'proxy' || completedTests.value.has(test.method)));
const sortDisabled = computed(() => props.busy || Boolean(search.value) || props.data.nodes.length < 2);
const hasChainNodes = computed(() => {
  const ids = new Set(props.data.nodes.map(node => node.id));
  return props.data.settings.chains.some(chain => chain.enabled &&
    chain.stages.some(stage => stage.nodeIds.some(id => ids.has(id))));
});
const modes = [
  { id: 'group', label: '按分组' },
  { id: 'source', label: '按来源' },
];
function showSources() {
  mode.value = 'source';
  search.value = '';
}
defineExpose({ showSources });

const displayedGroups = computed(() => buildNodeGroups(props.data, props.chains, mode.value, search.value));
const visibleIds = computed(() =>
  displayedGroups.value.flatMap((group) => group.nodes.map((node) => node.id)),
);
const latencyTargets = computed(() => {
  const ids = new Set(selected.value.length ? selected.value : visibleIds.value);
  return props.data.nodes.filter(node => ids.has(node.id));
});
function openSpeedTest(node) {
  if (!latencyProgress.value) speedTargets.value = node ? [node] : latencyTargets.value;
  speedOpen.value = true;
}
function sortNodes(by) {
  emit('sort', {
    by, scope: mode.value,
    ...(isSpeedOrder(by) ? { testerId: latencyTester.value?.id } : {}),
  });
}
const allVisibleSelected = computed(
  () =>
    visibleIds.value.length > 0 &&
    visibleIds.value.every((id) => selected.value.includes(id)),
);
function selectVisible() {
  selected.value = allVisibleSelected.value
    ? selected.value.filter((id) => !visibleIds.value.includes(id))
    : [...new Set([...selected.value, ...visibleIds.value])];
}
watch(
  () => props.data.nodes,
  (nodes) => {
    const ids = new Set(nodes.map((node) => node.id));
    selected.value = selected.value.filter((id) => ids.has(id));
  },
);
function selectNode(id, value) {
  selected.value = value
    ? [...selected.value, id]
    : selected.value.filter((n) => n !== id);
}
function serverName(node) {
  try {
    return new URL(node.original_link).hostname || '节点地址';
  } catch {
    return '节点地址';
  }
}
function layout(
  nodes = props.data.nodes,
  groups = props.data.groups.map((g) => g.id),
) {
  emit('layout', {
    groups,
    nodes: nodes.map((n) => ({ id: n.id, group_id: n.group_id })),
  });
}
function moveSelected(groupId) {
  layout(
    props.data.nodes.map((n) =>
      selected.value.includes(n.id) ? { ...n, group_id: groupId } : n,
    ),
  );
  selected.value = [];
}
async function newGroup() {
  try {
    const { value } = await ElMessageBox.prompt('分组名称', '新建分组', {
      inputValidator: (value) => !!value?.trim() || '请输入名称',
      inputPlaceholder: '例如：常用节点',
    });
    emit('group', 'create', null, { name: value });
  } catch {}
}
async function groupAction(command, group) {
  if (props.busy) return;
  if (command === 'up' || command === 'down') {
    const groups = props.data.groups.map(group => group.id);
    const index = groups.indexOf(group.id), target = index + (command === 'up' ? -1 : 1);
    if (target < 0 || target >= groups.length || props.busy || search.value) return;
    [groups[index], groups[target]] = [groups[target], groups[index]];
    return layout(props.data.nodes, groups);
  }
  if (command === 'default')
    return emit('group', 'update', group.id, { is_default: true });
  if (command === 'delete') return emit('group', 'delete', group.id);
  try {
    const { value } = await ElMessageBox.prompt('分组名称', '重命名分组', {
      inputValue: group.name,
      inputValidator: (value) => !!value?.trim() || '请输入名称',
    });
    emit('group', 'update', group.id, { name: value });
  } catch {}
}
function nodeAction(command, node) {
  if (props.busy && command !== 'copy') return;
  if (command === 'up' || command === 'down') {
    const group = displayedGroups.value.find(group => group.nodes.some(item => item.id === node.id));
    const index = group?.nodes.findIndex(item => item.id === node.id), target = index + (command === 'up' ? -1 : 1);
    if (!group || target < 0 || target >= group.nodes.length || props.busy || search.value) return;
    const nodes = [...props.data.nodes], from = nodes.findIndex(item => item.id === node.id), to = nodes.findIndex(item => item.id === group.nodes[target].id);
    [nodes[from], nodes[to]] = [nodes[to], nodes[from]];
    return layout(nodes);
  }
  if (command === 'copy') return emit('copy', node.original_link);
  if (command === 'speed-test') return openSpeedTest(node);
  if (command.startsWith('move:'))
    return layout(
      props.data.nodes.map((n) =>
        n.id === node.id ? { ...n, group_id: Number(command.slice(5)) } : n,
      ),
    );
  emit(command, node);
}
useWorkspaceDrag({
  root: groupRoot,
  canDrag: () => !props.busy && !search.value,
  onDrop({ kind, id, target }) {
    if (kind === 'group') {
      const groups = droppedGroupOrder(props.data.groups.map(group => group.id), id, target);
      if (groups) layout(props.data.nodes, groups);
      return;
    }
    const nodes = droppedNodeOrder(props.data.nodes, selected.value, mode.value, id, target);
    if (!nodes) return;
    layout(nodes);
    selected.value = [];
  },
});
</script>

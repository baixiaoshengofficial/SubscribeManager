<template>
  <el-dialog v-model="open" title="节点测速" width="min(480px, calc(100vw - 32px))" append-to-body>
    <div class="speed-settings">
      <div class="speed-source">
        <label for="node-speed-agent">测速端</label>
        <el-select id="node-speed-agent" :model-value="tester?.id" aria-label="测速端"
          placeholder="暂无测速端" :disabled="!testers.length || Boolean(progress)" @change="$emit('choose', $event)">
          <el-option v-for="agent in testers" :key="agent.id" :value="agent.id" :label="agent.name">
            {{ agent.name }} <small>{{ agent.online ? '在线' : '离线' }}</small>
          </el-option>
        </el-select>
        <el-button text aria-label="管理测速端" :disabled="Boolean(progress)" @click="$emit('manage')">管理</el-button>
      </div>
      <el-radio-group v-if="allTargets.length > 1" v-model="scope" aria-label="测速范围" :disabled="Boolean(progress)">
        <el-radio-button v-if="targets.length && targets.length < allTargets.length" value="current">当前范围（{{ targets.length }}）</el-radio-button>
        <el-radio-button value="all">全部节点（{{ allTargets.length }}）</el-radio-button>
      </el-radio-group>
      <div class="speed-options">
        <el-radio-group v-model="kind" aria-label="测试项目" :disabled="Boolean(progress)">
          <el-radio-button value="latency">延迟</el-radio-button>
          <el-radio-button value="download">下载速度</el-radio-button>
        </el-radio-group>
        <el-radio-group v-model="method" aria-label="测速方式" :disabled="Boolean(progress)">
          <el-radio-button v-for="test in options" :key="test.method" :value="test.method">
            {{ test.label }}<template v-if="test.streams > 1">（{{ test.streams }} 路）</template>
          </el-radio-button>
        </el-radio-group>
      </div>
      <p v-if="tester && !tester.online" class="speed-hint">测速端已离线。</p>
      <p v-else-if="tester?.online && !supported" class="speed-hint">当前测速端需升级后才能使用这个方式。</p>
      <div v-if="kind === 'download' && supported" class="speed-budget">
        <label for="node-speed-budget">每个节点的流量上限</label>
        <el-select v-if="budgets.length > 1" id="node-speed-budget" v-model="budget"
          aria-label="每个节点的流量上限" :disabled="Boolean(progress)">
          <el-option v-for="bytes in budgets" :key="bytes" :value="bytes" :label="sizeLabel(bytes)" />
        </el-select>
        <span v-else>{{ sizeLabel(budgets[0]) }}<template v-if="tester?.online"> · 升级 Agent 可选更大流量</template></span>
        <p v-if="activeTargets.length > 1" class="speed-hint">本轮最多使用 {{ sizeLabel(activeBudget * activeTargets.length) }} 下载流量。</p>
      </div>
      <div v-if="progress" class="speed-progress" role="status">
        <span>{{ progress.done }} / {{ progress.total }} 个节点</span>
        <el-progress :percentage="Math.floor(progress.done * 100 / progress.total)" :show-text="false" />
      </div>
      <p v-else-if="activeTargets.length > 1" class="speed-hint">共 {{ activeTargets.length }} 个节点</p>
      <ul class="speed-nodes" aria-label="测速结果">
        <li v-for="node in activeTargets" :key="node.id">
          <span>{{ node.name }}</span>
          <span class="speed-value">{{ readingText(node.id) }}</span>
        </li>
      </ul>
    </div>
    <template #footer>
      <el-button @click="open = false">关闭</el-button>
      <el-button type="primary" :loading="Boolean(progress)" :disabled="!tester?.online || !supported || !activeTargets.length"
        @click="$emit('measure', activeTargets, method, kind === 'download' ? activeBudget : undefined)">开始测速</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { defaultBudget, isDownloadTest, latencyText, speedTests } from '../../utils/nodeLatency';

const open = defineModel({ type: Boolean, required: true });
const props = defineProps({
  testers: Array, tester: Object, progress: Object, targets: Array, allTargets: Array, resultFor: Function,
});
defineEmits(['choose', 'manage', 'measure']);
const method = ref('proxy');
const scope = ref('current');
const budget = ref(defaultBudget);
const activeTargets = computed(() => scope.value === 'all' ? props.allTargets : props.targets);
const budgets = computed(() => props.tester?.downloadBudgets ?? [defaultBudget]);
const activeBudget = computed(() => budgets.value.includes(budget.value) ? budget.value : budgets.value[0]);
watch(() => props.targets, targets => {
  scope.value = targets.length && targets.length < props.allTargets.length ? 'current' : 'all';
});
watch(budgets, values => { if (!values.includes(budget.value)) budget.value = values[0]; });
const kind = computed({
  get: () => isDownloadTest(method.value) ? 'download' : 'latency',
  set: value => { method.value = value === 'download' ? 'download' : 'proxy'; },
});
const options = computed(() => speedTests.filter(test => Boolean(test.streams) === (kind.value === 'download')));
const supported = computed(() => method.value === 'proxy' || props.tester?.testMethods?.includes(method.value));

function readingText(id) {
  const result = props.resultFor(id)?.get(method.value);
  if (!result) return '待测';
  const text = latencyText(result);
  return isDownloadTest(method.value) && result.status === 'ok'
    ? `${text} · ${(result.bytesPerSecond * 8 / 1_000_000).toFixed(1)} Mbps`
    : text;
}
const sizeLabel = bytes => bytes >= 1_000_000_000
  ? `${bytes / 1_000_000_000} GB` : `${bytes / 1_000_000} MB`;
</script>

<style scoped>
.speed-settings { display: grid; gap: 16px; }
.speed-source {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}
.speed-source label { font-weight: 600; white-space: nowrap; }
.speed-source .el-button { padding-inline: 5px; }
.speed-options { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.speed-budget { display: grid; gap: 6px; }
.speed-hint, .speed-progress { margin: 0; color: var(--el-text-color-secondary); }
.speed-progress { display: grid; gap: 6px; font-variant-numeric: tabular-nums; }
.speed-nodes {
  list-style: none;
  padding: 0;
  margin: 0;
  border-block: 1px solid var(--el-border-color-lighter);
  max-height: min(250px, 30dvh);
  overflow: auto;
}
.speed-nodes li { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 9px 4px; }
.speed-nodes li + li { border-top: 1px solid var(--el-border-color-lighter); }
.speed-nodes li > :first-child { overflow-wrap: anywhere; min-width: 0; }
.speed-value { flex: none; font-variant-numeric: tabular-nums; }
@media (max-width: 768px) {
  .speed-settings :deep(.el-radio-button__inner) {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding-inline: 10px;
  }
}
</style>

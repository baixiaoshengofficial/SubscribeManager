<template>
  <section ref="chainList">
    <div class="ws-toolbar">
      <div>
        <h2>链式代理</h2>
        <p class="ws-hint">
          从前置到落地依次连接。节点可在不同代理链中重复使用，也可互换角色。
        </p>
      </div>
      <el-button type="primary" @click="addChain"><el-icon aria-hidden="true"><Plus /></el-icon>新建代理链</el-button>
    </div>
    <div v-if="!settings.chains.length" class="ws-empty">
      <el-icon class="ws-empty-icon" aria-hidden="true"><Connection /></el-icon>
      <h3>还没有代理链</h3>
      <p>例如：香港节点 → 美国节点。每一跳都可以选择多个候选节点。</p>
      <el-button @click="addChain">新建代理链</el-button>
    </div>
    <article
      v-for="(chain, index) in settings.chains"
      :key="chain.id"
      class="ws-chain"
      :data-chain-id="chain.id"
    >
      <header class="ws-toolbar">
        <div class="ws-actions">
          <el-switch
            v-model="chain.enabled"
            :aria-label="`启用代理链 ${index + 1}`"
            @change="changed"
          /><el-input
            :model-value="chainName(chain, referenceNodes)"
            aria-label="代理链名称"
            placeholder="代理链名称"
            @input="(value) => rename(chain, value)"
          />
        </div>
        <div class="ws-actions">
          <el-button v-if="!automaticChainName(chain)" text @click="useAutomaticName(chain)">自动命名</el-button>
          <el-button text @click="duplicate(chain)">复制</el-button
          ><el-button
            text
            type="danger"
            @click="
              settings.chains.splice(index, 1);
              changed();
            "
            >删除</el-button
          >
        </div>
      </header>
      <p class="ws-hint">{{ automaticChainName(chain) ? '名称随节点顺序自动更新' : '已使用自定义名称' }}</p>
      <div class="ws-chain-stages">
        <template v-for="(stage, hop) in chain.stages" :key="hop">
          <span v-if="hop" class="ws-chain-arrow">→</span>
          <div class="ws-stage">
            <div class="ws-toolbar">
              <strong><span class="ws-hop-number">{{ String(hop + 1).padStart(2, '0') }}</span>{{
                hop === 0
                  ? '前置'
                  : hop === chain.stages.length - 1
                    ? '落地'
                    : `第 ${hop + 1} 跳`
              }}</strong
              ><el-button
                v-if="chain.stages.length > 2"
                size="small"
                text
                @click="
                  chain.stages.splice(hop, 1);
                  changed();
                "
                >移除</el-button
              >
            </div>
            <el-select
              v-model="stage.nodeIds"
              multiple
              filterable
              collapse-tags
              :max-collapse-tags="2"
              placeholder="选择节点，可多选"
              :aria-label="`代理链 ${index + 1} 第 ${hop + 1} 跳节点`"
              @change="changed"
              style="width: 100%"
            >
              <el-option
                v-for="node in nodes"
                :key="node.id"
                :data-node-id="node.id"
                :label="node.name"
                :value="node.id"
                :disabled="chainNodeDisabled(node, stage.nodeIds)"
              >
                <span>{{ node.name }}</span><small v-if="chainNodeReason(node)" class="ws-chain-node-reason"> · {{ chainNodeReason(node) }}</small>
              </el-option>
              <el-option
                v-for="node in selectedReferences(stage)"
                v-show="false"
                :key="'reference:' + node.id"
                :label="node.name"
                :value="node.id"
              />
            </el-select>
            <p class="ws-hint" v-if="missing(stage).length">
              {{ missing(stage).length }} 个节点已删除，请重新选择。
            </p>
            <el-select
              v-model="stage.strategy"
              aria-label="节点选择方式"
              @change="changed"
              style="width: 100%"
              ><el-option value="select" label="手动选择" /><el-option
                value="url-test"
                label="自动测速" /><el-option value="fallback" label="故障切换"
            /></el-select>
          </div>
        </template>
        <el-button
          v-if="chain.stages.length < 5"
          @click="
            chain.stages.splice(chain.stages.length - 1, 0, {
              nodeIds: [],
              strategy: 'select',
            });
            changed();
          "
          >＋ 加一跳</el-button
        >
      </div>
      <p class="ws-hint">
        {{
          chain.stages
            .map((stage) => `${stage.nodeIds.length} 个候选`)
            .join(' → ')
        }}
        · 同一路径中的重复节点会自动排除。
      </p>
    </article>
  </section>
</template>
<script setup>
import { computed, onMounted, ref } from 'vue';
import { Plus, Connection } from '@element-plus/icons-vue';
import { automaticChainName, chainName } from '../../utils/chainNames';
import { chainNodeReason, chainNodeDisabled } from '../../utils/chainCapabilities';
const props = defineProps({
  settings: Object, nodes: { type: Array, required: true }, inventory: { type: Array, default: () => [] },
  focusId: String,
});
const chainList = ref();
onMounted(() => {
  if (!props.focusId) return;
  const entry = chainList.value.querySelector(`[data-chain-id="${CSS.escape(props.focusId)}"]`);
  entry?.querySelector('input[aria-label="代理链名称"]')?.focus({ preventScroll: true });
  entry?.scrollIntoView({ block: 'center' });
});
const referenceNodes = computed(() => [...new Map([...props.inventory, ...props.nodes].map(node => [node.id, node])).values()]);
const emit = defineEmits(['change']);
const changed = () => {
  for (const chain of props.settings.chains) {
    if (automaticChainName(chain)) {
      chain.autoName = true;
      chain.name = chainName(chain, referenceNodes.value).slice(0, 80);
    }
  }
  emit('change');
};
function selectedReferences(stage) {
  // Keep labels for legacy selections, but never offer another subscription's
  // nodes as candidates. Hidden cached options still allow tag removal.
  const localIds = new Set(props.nodes.map(node => node.id));
  const byId = new Map(referenceNodes.value.map(node => [node.id, node]));
  return stage.nodeIds.filter(id => !localIds.has(id)).map(id => {
    const node = byId.get(id);
    return node && !node.source_excluded ? node : { id, name: '已删除节点' };
  });
}
function missing(stage) {
  return stage.nodeIds.filter(
    (id) => !referenceNodes.value.some((n) => n.id === id && !n.source_excluded),
  );
}
function addChain() {
  props.settings.chains.push({
    id: crypto.randomUUID(),
    name: '自动命名',
    autoName: true,
    enabled: true,
    stages: [
      { nodeIds: [], strategy: 'select' },
      { nodeIds: [], strategy: 'select' },
    ],
  });
  changed();
}
function duplicate(chain) {
  props.settings.chains.push({
    ...JSON.parse(JSON.stringify(chain)),
    id: crypto.randomUUID(),
    name: automaticChainName(chain) ? '自动命名' : `${chain.name.slice(0, 77)} 副本`,
  });
  changed();
}
function rename(chain, value) {
  chain.name = value || '自动命名';
  chain.autoName = !value;
  changed();
}
function useAutomaticName(chain) {
  chain.name = '自动命名';
  chain.autoName = true;
  changed();
}
</script>

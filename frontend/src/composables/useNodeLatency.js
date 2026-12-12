import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { agentsApi as api } from "../api/agents";
import { batchSize, isDownloadTest } from '../utils/nodeLatency';

const testerKey = 'sm-preferred-speed-tester';

function pause(ms, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export function useNodeLatency(workspace, openAgents) {
  const testers = ref([]);
  const testerId = ref(localStorage.getItem(testerKey) || '');
  const results = ref([]);
  const progress = ref(null);
  let controller;
  let refreshTimer;
  let listRequest = 0;
  let readingsRequest = 0;
  let mounted = true;

  const tester = computed(() => testers.value.find(item => item.id === testerId.value));
  const byId = computed(() => {
    const readings = new Map();
    for (const result of results.value) {
      if (!readings.has(result.nodeId)) readings.set(result.nodeId, new Map());
      readings.get(result.nodeId).set(result.method || 'proxy', result);
    }
    return readings;
  });
  const resultFor = id => byId.value.get(id);
  const completedTests = computed(() => new Set(results.value
    .filter(result => result.status === 'ok').map(result => result.method || 'proxy')));

  function choose(id) {
    if (progress.value || id === testerId.value) return;
    testerId.value = id;
    localStorage.setItem(testerKey, id);
  }

  async function reload(showError = false) {
    const number = ++listRequest;
    try {
      const { data } = await api.agents();
      if (number !== listRequest || !mounted) return;
      testers.value = data;
      if (!tester.value) choose(data.find(item => item.online)?.id || data[0]?.id || '');
    } catch (error) {
      if (showError && mounted) ElMessage.error(error.message || '测速端列表加载失败');
    }
  }

  async function refreshResults(path, id, signal) {
    const number = ++readingsRequest;
    if (!id) { results.value = []; return; }
    const { data } = await api.latencyReadings(path, id, signal);
    if (number === readingsRequest && mounted && !signal?.aborted &&
        workspace().subscription.path === path && id === testerId.value) results.value = data;
  }

  watch([() => workspace().subscription.path, testerId, () => workspace().nodes],
    ([path, id], [oldPath, oldId], onCleanup) => {
      if (path !== oldPath || id !== oldId) {
        results.value = [];
        if (path !== oldPath || progress.value) controller?.abort();
      }
      const pending = new AbortController();
      onCleanup(() => pending.abort());
      refreshResults(path, id, pending.signal).catch(() => {});
    }, { immediate: true });

  onMounted(() => {
    reload();
    refreshTimer = setInterval(() => {
      if (!document.hidden) reload();
    }, 3500);
  });

  async function waitForJob(id, signal) {
    while (!signal.aborted) {
      const { data } = await api.latencyJob(id, signal);
      if (data.status === 'ready') return;
      if (data.status === 'failed') throw new Error(data.error);
      await pause(900, signal);
    }
    signal.throwIfAborted();
  }

  async function measure(nodes, method = 'proxy', downloadBytes) {
    if (controller || !nodes.length) return;
    controller = new AbortController();
    const { signal } = controller;
    try {
      await reload(true);
      signal.throwIfAborted();
      if (!tester.value?.online) { openAgents(); return; }
      if (method !== 'proxy' && !tester.value.testMethods?.includes(method)) {
        ElMessage.info('请在 Agent 管理里重新安装当前 Agent，再使用此测速方式。');
        return;
      }
      const id = tester.value.id;
      const path = workspace().subscription.path;
      const size = isDownloadTest(method) ? 1 : batchSize;
      progress.value = { method, done: 0, total: nodes.length };
      for (let offset = 0; offset < nodes.length; offset += size) {
        const batch = nodes.slice(offset, offset + size);
        const { data: job } = await api.measureNodes(path, {
          testerId: id, method, ids: batch.map(node => node.id),
          ...(downloadBytes !== undefined ? { downloadBytes } : {}),
        }, signal);
        await waitForJob(job.id, signal);
        signal.throwIfAborted();
        await refreshResults(path, id, signal);
        signal.throwIfAborted();
        progress.value.done += batch.length;
      }
    } catch (error) {
      if (!signal.aborted) ElMessage.error(error.message || '测速失败');
    } finally {
      controller = null;
      progress.value = null;
    }
  }

  onBeforeUnmount(() => {
    mounted = false;
    clearInterval(refreshTimer);
    controller?.abort();
  });
  return { testers, tester, choose, progress, resultFor, completedTests, measure };
}

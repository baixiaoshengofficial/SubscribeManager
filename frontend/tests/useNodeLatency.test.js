import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp, nextTick, ref } from 'vue';
import { useNodeLatency } from '../src/composables/useNodeLatency';
import { agentsApi as api } from '../src/api/agents';

vi.mock('../src/api/agents', () => ({
  agentsApi: { agents: vi.fn(), latencyReadings: vi.fn(), measureNodes: vi.fn(), latencyJob: vi.fn() },
}));
vi.mock('element-plus', () => ({ ElMessage: { error: vi.fn() } }));

const state = path => ({ subscription: { path }, nodes: [{ id: 1 }] });
const result = ms => ({ data: [{ nodeId: 1, method: 'tcp', status: 'ok', ms }] });
let workspace, app, latency;

beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  workspace = ref(state('first'));
  api.agents.mockResolvedValue({ data: [{ id: 'home', online: true }, { id: 'work', online: true }] });
  api.latencyReadings.mockResolvedValue(result(12));
  app = createApp({
    setup() {
      latency = useNodeLatency(() => workspace.value, vi.fn());
      return () => null;
    },
  });
  app.mount(document.createElement('div'));
  await vi.waitFor(() => expect(latency.completedTests.value.has('tcp')).toBe(true));
});

afterEach(() => {
  app.unmount();
  localStorage.clear();
});

it('refreshes only once per replacement and keeps readings visible for the same subscription', async () => {
  api.latencyReadings.mockImplementationOnce(() => new Promise(() => {}));
  workspace.value = state('first');
  await nextTick();
  expect(api.latencyReadings).toHaveBeenCalledTimes(2);
  expect(latency.resultFor(1).get('tcp').ms).toBe(12);
});

it('ignores late responses after changing agents', async () => {
  let finish;
  api.latencyReadings.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  workspace.value = state('first');
  await nextTick();
  latency.choose('work');
  await nextTick();
  finish(result(99));
  await nextTick();
  expect(api.latencyReadings).toHaveBeenLastCalledWith('first', 'work', expect.any(AbortSignal));
  expect(latency.resultFor(1).get('tcp').ms).toBe(12);
});

it('stops polling an old job when switching subscriptions', async () => {
  api.measureNodes.mockResolvedValue({ data: { id: 'job' } });
  let finish;
  api.latencyJob.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const running = latency.measure(workspace.value.nodes);
  await vi.waitFor(() => expect(api.latencyJob).toHaveBeenCalledOnce());
  workspace.value = state('second');
  await nextTick();
  expect(api.latencyJob.mock.calls[0][1].aborted).toBe(true);
  finish({ data: { status: 'ready' } });
  await running;
  expect(api.latencyReadings).toHaveBeenLastCalledWith('second', 'home', expect.any(AbortSignal));
  expect(latency.progress.value).toBeNull();
});

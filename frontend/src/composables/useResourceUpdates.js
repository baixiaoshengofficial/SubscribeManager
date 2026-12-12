import { onBeforeUnmount, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { templatesApi as api } from "../api/templates";

export const resourceUpdatesKey = Symbol("resourceUpdates");

function waitForUpdate(signal) {
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 700);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function useResourceUpdates(onReady) {
  const updating = reactive({});
  const completed = ref(null);
  const controller = new AbortController();
  const { signal } = controller;
  onBeforeUnmount(() => controller.abort());

  async function track(resourceId, start) {
    if (updating[resourceId] || signal.aborted) return;
    updating[resourceId] = true;
    try {
      const jobId = await start();
      while (!signal.aborted) {
        const job = (await api.resourceUpdate(jobId, signal)).data;
        if (signal.aborted) return;
        if (job.status === "ready") {
          await onReady();
          if (signal.aborted) return;
          completed.value = jobId;
          const label = job.kind === "template" ? "模板" : "规则";
          ElMessage.success(job.result.changed ? `${label}已更新` : `已是最新${label}`);
          return;
        }
        if (job.status === "failed") throw new Error(`更新未完成，原有内容仍可使用：${job.error || "请稍后重试"}`);
        await waitForUpdate(signal);
      }
    } catch (error) {
      if (!signal.aborted) ElMessage.error(error.message);
    } finally {
      delete updating[resourceId];
    }
  }

  return {
    updating,
    completed,
    followUpdate: (jobId, resourceId) => track(resourceId, () => jobId),
    updateResource: (kind, resource) => track(resource.id, async () => {
      const { data } = await api.startResourceUpdate(kind, resource.id, resource.revision);
      return data.id;
    }),
  };
}

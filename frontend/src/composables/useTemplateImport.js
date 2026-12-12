import { reactive, ref, computed, watch, onBeforeUnmount } from "vue";
import { ElMessage } from "element-plus";
import { templatesApi as api } from "../api/templates";
import { importName } from "../utils/templateSetup";

export function useTemplateImport(open, { allowUse, onSaved, onUse }) {
  const blankForm = () => ({
      name: "",
      url: "",
      text: "",
      fileName: "",
      sourceUrl: "",
  });
  const source = ref("url"),
    form = reactive(blankForm());
  const job = ref(null),
    history = ref([]),
    saving = ref(false),
    starting = ref(false);
  const running = computed(
    () => starting.value || ["queued", "running"].includes(job.value?.status),
  );
  let timer;
  let dialogCycle = 0;
  async function readFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return ElMessage.error("模板文件最大 2 MB");
    const cycle = dialogCycle;
    try {
      const text = await file.text();
      if (cycle !== dialogCycle) return;
      form.text = text;
      form.fileName = file.name;
    } catch {
      if (cycle === dialogCycle) ElMessage.error("文件没能读到，请重新选择");
    }
  }
  async function loadHistory(cycle) {
    const result = await api.templateImports();
    if (cycle === dialogCycle) history.value = result.data;
  }
  async function openJob(id, cycle = dialogCycle) {
    if (cycle !== dialogCycle) return;
    clearTimeout(timer);
    try {
      const result = await api.templateImport(id);
      if (cycle !== dialogCycle) return;
      job.value = result.data;
      if (["queued", "running"].includes(job.value.status))
        timer = setTimeout(() => openJob(id, cycle), 700);
      else await loadHistory(cycle);
    } catch (error) {
      if (cycle === dialogCycle) ElMessage.error(error.message);
    }
  }
  async function start() {
    if (running.value) return;
    if (source.value === "url" && !form.url.trim())
      return ElMessage.warning("请先粘贴模板网址");
    if (source.value !== "url" && !form.text.trim())
      return ElMessage.warning("请先上传文件或粘贴模板内容");
    const cycle = dialogCycle;
    starting.value = true;
    job.value = null;
    try {
      const result = await api.startTemplateImport({
        name: importName({
          name: form.name,
          fileName: source.value === "file" ? form.fileName : "",
          url: source.value === "url" ? form.url : form.sourceUrl,
        }),
        url:
          (source.value === "url" ? form.url : form.sourceUrl).trim() ||
          undefined,
        text: source.value === "url" ? undefined : form.text,
        fileName: source.value === "file" ? form.fileName : undefined,
      });
      await openJob(result.data.id, cycle);
    } catch (error) {
      if (cycle === dialogCycle) ElMessage.error(error.message);
    } finally {
      if (cycle === dialogCycle) starting.value = false;
    }
  }
  async function retry() {
    if (running.value) return;
    const cycle = dialogCycle;
    const id = job.value.id;
    starting.value = true;
    try {
      await api.retryTemplateImport(id);
      await openJob(id, cycle);
    } catch (error) {
      if (cycle === dialogCycle) ElMessage.error(error.message);
    } finally {
      if (cycle === dialogCycle) starting.value = false;
    }
  }
  function returnToImport() {
    if (job.value.status === "ready") Object.assign(form, blankForm());
    job.value = null;
  }
  async function commit(use) {
    if (saving.value) return;
    const cycle = dialogCycle;
    saving.value = true;
    try {
      const result = await api.commitTemplateImport(job.value.id);
      const id = result.data.id;
      onSaved(id);
      if (cycle !== dialogCycle) return;
      job.value.templateId = id;
      if (use && allowUse()) {
        open.value = false;
        onUse(id);
        return;
      }
      ElMessage.success(job.value.status === "incomplete" ? "模板已保存，完成下载后才能使用" : "模板已保存");
      await loadHistory(cycle);
    } catch (error) {
      if (cycle === dialogCycle) ElMessage.error(error.message);
    } finally {
      if (cycle === dialogCycle) saving.value = false;
    }
  }
  watch(open, (visible) => {
    const cycle = ++dialogCycle;
    clearTimeout(timer);
    if (!visible) return;
    Object.assign(form, blankForm());
    source.value = "url";
    job.value = null;
    history.value = [];
    starting.value = saving.value = false;
    loadHistory(cycle).catch(error => {
      if (cycle === dialogCycle) ElMessage.error(error.message);
    });
  }, { immediate: true, flush: "sync" });
  onBeforeUnmount(() => {
    ++dialogCycle;
    clearTimeout(timer);
  });
  return { source, form, job, history, saving, running, readFile, openJob, start, retry, returnToImport, commit };
}

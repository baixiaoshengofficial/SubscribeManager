import { reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { workspaceApi as api } from "../api/workspace";

export function useWorkspaceNodes({ path, data, busy, mutate, showSources }) {
  const nodeDialog = ref(false);
  const importDialog = ref(false);
  const nodeForm = reactive({ id: null, name: "", content: "", group_id: null });
  const importForm = reactive({ urls: "", group_id: null, source: null, name: "", failures: [], feedback: "" });
  const updatingSource = ref(null);

  function saveLayout(layout) {
    mutate(() => api.saveLayout(path.value, layout));
  }
  function sortNodes(options) {
    mutate(() => api.sortNodes(path.value, options), "节点顺序已保存");
  }
  function changeGroup(action, id, input) {
    mutate(() =>
      action === "create"
        ? api.createGroup(path.value, input.name)
        : action === "delete"
          ? api.deleteGroup(path.value, id)
          : api.updateGroup(path.value, id, input),
    );
  }
  function openNode(groupId, node) {
    if (busy.value) return;
    Object.assign(nodeForm, {
      id: node?.id || null,
      name: node?.name || "",
      content: node?.original_link || "",
      group_id: groupId ?? data.value.groups.find((g) => g.is_default).id,
    });
    nodeDialog.value = true;
  }
  async function saveNode() {
    if (!nodeForm.content.trim()) return ElMessage.warning("请粘贴节点链接");
    const success = await mutate(
      () =>
        nodeForm.id
          ? api.editWorkspaceNode(path.value, nodeForm.id, nodeForm)
          : api.addWorkspaceNode(path.value, nodeForm),
      "节点已保存",
    );
    if (success) nodeDialog.value = false;
  }
  function openImport() {
    if (busy.value) return;
    clearImportForm();
    importForm.group_id = data.value.groups.find((g) => g.is_default).id;
    importDialog.value = true;
  }
  function clearImportForm() {
    Object.assign(importForm, {
      urls: "", group_id: null, source: null, name: "", failures: [], feedback: "",
    });
  }
  function editSource(source) {
    if (busy.value) return;
    clearImportForm();
    Object.assign(importForm, {
      source, name: source.name,
      group_id: source.group_id ?? data.value.groups.find((g) => g.is_default).id,
    });
    importDialog.value = true;
  }
  function describeNodeChanges(report) {
    const changes = [
      [report.importedCount, "新增"],
      [report.updatedCount, "更新"],
      [report.removedCount, "删除"],
      [report.failedCount, "无法解析"],
    ].filter(([count]) => count).map(([count, label]) => `${label} ${count} 个`);
    return changes.join("，") || "节点没有变化";
  }
  async function submitImport() {
    const source = importForm.source;
    if (source) {
      if (!importForm.name.trim()) return ElMessage.warning("请输入来源名称");
      if (!importForm.urls.trim() && !source.connected)
        return ElMessage.warning("请输入完整的订阅地址");
      const ok = await updateSource(source, {
        url: importForm.urls.trim(), name: importForm.name.trim(), groupId: importForm.group_id,
      });
      if (ok) importDialog.value = false;
      return;
    }
    const urls = importForm.urls.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!urls.length) return ElMessage.warning("请输入订阅地址");
    let report;
    const success = await mutate(async () => {
      const result = await api.importWorkspaceNodes(path.value, {
        group_id: importForm.group_id,
        importUrls: urls,
      });
      report = result.result;
      return result;
    });
    if (!success) return;
    if (report.failedSourceCount) {
      importForm.urls = report.failures.map(({ index }) => urls[index]).join("\n");
      importForm.failures = report.failures.map(({ message }) => message);
      const total = report.sourceCount - report.failedSourceCount;
      if (total) showSources();
      importForm.feedback = `${total ? `已同步 ${total} 个来源，` : ""}${report.failedSourceCount} 个地址导入失败。${report.failures.length === 1 ? report.failures[0].message : "修改保留的地址后可重试。"}`;
      return;
    }
    importDialog.value = false;
    showSources();
    ElMessage.success(describeNodeChanges(report));
  }
  async function updateSource(source, changes = {}) {
    if (busy.value) return false;
    updatingSource.value = source.id;
    let report;
    try {
      const success = await mutate(async () => {
        const result = await api.updateNodeSource(path.value, source.id, {
          revision: source.revision, ...changes,
        });
        report = result.result;
        return result;
      });
      if (success) ElMessage.success(describeNodeChanges(report));
      return success;
    } finally {
      updatingSource.value = null;
    }
  }
  async function sourceAction(command, source) {
    if (command === "edit") return editSource(source);
    if (command === "restore") {
      await mutate(() => api.restoreSourceNodes(path.value, source.id), "节点已恢复");
      return;
    }
    try {
      await ElMessageBox.confirm(
        `移除“${source.name}”？现有节点会保留为自行添加的节点。`,
        "移除来源",
        { type: "warning", confirmButtonText: "移除来源", cancelButtonText: "取消" },
      );
      await mutate(() => api.removeNodeSource(path.value, source.id), "来源已移除");
    } catch {}
  }
  async function deleteNode(node) {
    try {
      await ElMessageBox.confirm(
        `删除“${node.name}”？订阅将自动更新。`,
        "删除节点",
        { type: "warning" },
      );
      await mutate(() => api.deleteNode(path.value, node.id));
    } catch {}
  }
  function toggleNode(node, enabled) {
    mutate(() => api.toggleNode(path.value, node.id, enabled));
  }

  async function batchNodes({ action, ids }) {
    if (action === "delete") {
      try {
        await ElMessageBox.confirm(
          `删除选中的 ${ids.length} 个节点？订阅将自动更新。`,
          "批量删除节点",
          {
            type: "warning",
            confirmButtonText: "删除节点",
            cancelButtonText: "取消",
          },
        );
      } catch {
        return;
      }
    }
    await mutate(
      () => api.batchWorkspaceNodes(path.value, { action, ids }),
      action === "delete"
        ? "节点已删除"
        : action === "enable"
          ? "节点已启用"
          : "节点已停用",
    );
  }

  return {
    nodeDialog, importDialog, nodeForm, importForm, updatingSource, saveLayout,
    sortNodes, changeGroup, openNode, saveNode, openImport, clearImportForm, editSource,
    submitImport, updateSource, sourceAction, deleteNode, toggleNode, batchNodes,
  };
}

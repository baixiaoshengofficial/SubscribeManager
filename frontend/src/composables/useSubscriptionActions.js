import { reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { subscriptionsApi as api } from "../api/subscriptions";
import { subscriptionStorageKey } from "./useWorkspaceNavigation";

export function useSubscriptionActions({
  path, busy, data, settings, address, unsaved, saving, scheduleSave, flushSettings,
  subscriptions, refreshSubscriptions, openSubscription, onError,
}) {
  const createDialog = ref(false);
  const createForm = reactive({ name: "", path: "" });

  function createSubscription() {
    Object.assign(createForm, {
      name: "",
      path: `sub-${crypto.randomUUID().slice(0, 12)}`,
    });
    createDialog.value = true;
  }
  async function submitCreateSubscription() {
    const name = createForm.name.trim(),
      nextPath = createForm.path.trim();
    if (!name) return ElMessage.warning("请输入订阅名称");
    if (!/^[a-z0-9-]{5,50}$/.test(nextPath))
      return ElMessage.warning("访问路径需为 5–50 位小写字母、数字或连字符");
    if (busy.value) return;
    busy.value = true;
    let created = false;
    try {
      await flushSettings();
      await api.createSubscription({ name, path: nextPath });
      await refreshSubscriptions();
      createDialog.value = false;
      created = true;
    } catch (e) {
      onError(e);
    } finally {
      busy.value = false;
    }
    if (created) await openSubscription(nextPath);
  }

  async function changeSubscriptionAddress(nextPath) {
    if (busy.value || (nextPath === path.value && address.value === path.value)) return;
    if (address.value === nextPath && (unsaved.value || saving.value)) return;
    address.value = nextPath;
    scheduleSave();
    try {
      await flushSettings();
    } catch (e) {
      onError(e);
    }
  }
  async function deleteSubscription() {
    try {
      await ElMessageBox.confirm(
        `删除“${data.value.subscription.name}”及其中的全部节点、分组和代理链？`,
        "删除订阅",
        {
          type: "warning",
          confirmButtonText: "删除订阅",
          cancelButtonText: "取消",
        },
      );
    } catch {
      return;
    }
    if (busy.value) return;
    busy.value = true;
    let deleted = false;
    try {
      await flushSettings();
      await api.deleteSubscription(path.value);
      data.value = null;
      path.value = "";
      settings.value = { chains: [], rules: "" };
      unsaved.value = false;
      localStorage.removeItem(subscriptionStorageKey);
      await refreshSubscriptions();
      deleted = true;
      ElMessage.success("订阅已删除");
    } catch (e) {
      onError(e);
    } finally {
      busy.value = false;
    }
    if (deleted && subscriptions.value.length)
      await openSubscription(subscriptions.value[0].path);
  }

  return { createDialog, createForm, createSubscription, submitCreateSubscription, changeSubscriptionAddress, deleteSubscription };
}

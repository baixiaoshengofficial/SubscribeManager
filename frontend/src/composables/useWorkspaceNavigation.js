import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { subscriptionsApi } from "../api/subscriptions";
import { workspaceApi } from "../api/workspace";

export const subscriptionStorageKey = "sm-workspace-subscription";
const resourceRoutes = { agents: "#/agents", templates: "#/library", rulesets: "#/library/rulesets", import: "#/library/import" };
const readResourcePage = () => Object.keys(resourceRoutes).find(view => resourceRoutes[view] === window.location.hash) || null;

export function useWorkspaceNavigation({ path, busy, onSubscriptionChange, data, accept, unsaved, flushSettings, refreshWorkspace, onError }) {
  const subscriptions = ref([]);
  const loading = ref(false);
  const resourcePage = ref(readResourcePage());
  const resourceView = computed(() => resourcePage.value !== null);
  const agentsActive = computed(() => resourcePage.value === "agents");
  const libraryActive = computed(() => resourceView.value && !agentsActive.value);

  watch(() => data.value?.subscription, (sub) => {
    if (!sub) return;
    const existing = subscriptions.value.find((item) => item.id === sub.id);
    if (existing) Object.assign(existing, sub);
  });
  watch(path, (value) => {
    if (value) localStorage.setItem(subscriptionStorageKey, value);
  });

  async function refreshSubscriptions() {
    subscriptions.value = (await subscriptionsApi.subscriptions()).data;
  }
  let subscriptionRequest = 0;
  async function openSubscription(nextPath, record = true) {
    if (busy.value) return;
    const request = ++subscriptionRequest;
    const switching = nextPath !== path.value;
    if (!switching && !resourceView.value) {
      loading.value = false;
      return;
    }
    loading.value = true;
    try {
      await flushSettings();
      if (request !== subscriptionRequest) return;
      const result = await workspaceApi.workspace(switching ? nextPath : path.value);
      if (request !== subscriptionRequest || (!record && readResourcePage())) return;
      path.value = result.data.subscription.path;
      setResourcePage(null, record);
      accept(result);
      unsaved.value = false;
      if (switching) onSubscriptionChange();
    } catch (e) {
      if (request === subscriptionRequest) onError(e);
    } finally {
      if (request === subscriptionRequest) loading.value = false;
    }
  }
  function setResourcePage(view, record = true, replace = false) {
    const hash = resourceRoutes[view] || "";
    if (record && window.location.hash !== hash) {
      const url = new URL(window.location.href);
      url.hash = hash;
      const state = { ...window.history.state, libraryFrom: resourcePage.value };
      if (replace) window.history.replaceState(state, "", url);
      else window.history.pushState(state, "", url);
    }
    resourcePage.value = view;
  }
  function navigateLibrary(view) {
    if (view === "templates" && resourcePage.value === "import") {
      if (window.history.state?.libraryFrom === "templates") window.history.back();
      else setResourcePage(view, true, true);
    } else setResourcePage(view);
  }
  function openLibrary() {
    return openResourcePage("templates");
  }
  function openAgents() {
    return openResourcePage("agents");
  }
  async function openResourcePage(view, record = true) {
    const request = ++subscriptionRequest;
    loading.value = false;
    if (resourceView.value) {
      if (record) navigateLibrary(view);
      else setResourcePage(view, false);
      return;
    }
    try {
      await flushSettings();
      if (request === subscriptionRequest && (record || readResourcePage() === view))
        setResourcePage(view, record);
    } catch (errorValue) {
      if (request === subscriptionRequest) onError(errorValue);
    }
  }
  function preferredSubscription() {
    const saved = localStorage.getItem(subscriptionStorageKey);
    return subscriptions.value.find(sub => sub.path === saved) || subscriptions.value[0];
  }
  function returnToSubscription(record = true) {
    const currentPath = path.value || preferredSubscription()?.path;
    if (currentPath) return openSubscription(currentPath, record);
    setResourcePage(null, record);
  }
  function applyBrowserRoute() {
    const view = readResourcePage();
    if (view === resourcePage.value) return;
    if (view) openResourcePage(view, false);
    else returnToSubscription(false);
  }

  async function refreshCurrent() {
    if (busy.value || loading.value) return;
    loading.value = true;
    try {
      await flushSettings();
      await refreshSubscriptions();
      if (path.value && !resourceView.value) await refreshWorkspace();
    } catch (e) {
      onError(e);
    } finally {
      loading.value = false;
    }
  }

  onMounted(async () => {
    window.addEventListener("popstate", applyBrowserRoute);
    loading.value = true;
    try {
      await refreshSubscriptions();
    } catch (e) {
      onError(e);
    } finally {
      loading.value = false;
    }
    const sub = preferredSubscription();
    if (sub && resourceView.value) path.value = sub.path;
    else if (sub) await openSubscription(sub.path);
  });
  onBeforeUnmount(() => {
    ++subscriptionRequest;
    window.removeEventListener("popstate", applyBrowserRoute);
  });

  return {
    subscriptions, loading, resourcePage, resourceView, agentsActive, libraryActive,
    openSubscription, openLibrary, openAgents, returnToSubscription, navigateLibrary,
    refreshCurrent, refreshSubscriptions,
  };
}

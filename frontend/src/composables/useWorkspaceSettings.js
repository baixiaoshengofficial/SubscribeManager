import { ref } from "vue";
import { editablePreferences, serializePreferences } from "../utils/subscriptionPreferences";

// Own the settings revision, save queue and stale-read boundary together. Views
// supply navigation and messages; delayed responses never own local edits.
export function useWorkspaceSettings({ path, api, onError = () => {} }) {
  const data = ref(null),
    settings = ref({ chains: [], rules: "" }),
    preferences = ref(null),
    address = ref(null),
    saveError = ref(null);
  const saving = ref(false),
    unsaved = ref(false);
  let timer,
    changeNumber = 0,
    pendingSave;
  function accept(result, replaceSettings = true) {
    if (
      data.value?.subscription.path === result.data.subscription.path &&
      result.data.revision < data.value.revision
    )
      return false;
    data.value = result.data;
    if (replaceSettings && !unsaved.value) {
      settings.value = structuredClone(result.data.settings);
      preferences.value = editablePreferences(result.data.subscription);
      address.value = result.data.subscription.path;
    }
    return true;
  }
  function scheduleSave() {
    changeNumber++;
    unsaved.value = true;
    saveError.value = null;
    clearTimeout(timer);
    timer = setTimeout(() => flushSettings().catch((error) => {
      if (error.code !== "INVALID_PREFERENCES") onError(error);
    }), 700);
  }
  async function flushSettings() {
    clearTimeout(timer);
    if (pendingSave) {
      await pendingSave;
      if (unsaved.value) return flushSettings();
      return;
    }
    if (!unsaved.value || !data.value) return;
    const number = changeNumber;
    saving.value = true;
    try {
      const input = {
        revision: data.value.revision,
        settings: JSON.parse(JSON.stringify(settings.value)),
        preferences: serializePreferences(preferences.value),
        ...(address.value !== path.value ? { address: address.value } : {}),
      };
      pendingSave = api.saveWorkspace(path.value, input);
      const result = await pendingSave;
      // Acknowledging our own write must not replace objects bound to open
      // editors and dropdowns. Only explicit reads replace the editing model.
      accept(result, false);
      path.value = result.data.subscription.path;
      if (number === changeNumber) {
        Object.assign(preferences.value, editablePreferences(result.data.subscription));
        address.value = result.data.subscription.path;
        unsaved.value = false;
        saveError.value = null;
      }
    } catch (error) {
      saveError.value = error;
      throw error;
    } finally {
      saving.value = false;
      pendingSave = null;
    }
    if (unsaved.value) return flushSettings();
  }
  async function refreshWorkspace() {
    await flushSettings();
    const requestedPath = path.value,
      number = changeNumber;
    const result = await api.workspace(requestedPath);
    if (
      path.value !== requestedPath ||
      number !== changeNumber ||
      unsaved.value ||
      saving.value
    )
      return false;
    if (
      data.value?.subscription.path === requestedPath &&
      result.data.revision < data.value.revision
    )
      return false;
    accept(result);
    return true;
  }
  const dispose = () => clearTimeout(timer);
  return {
    data,
    settings,
    preferences,
    address,
    saveError,
    saving,
    unsaved,
    accept,
    scheduleSave,
    flushSettings,
    refreshWorkspace,
    dispose,
  };
}

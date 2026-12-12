import { computed, ref, watch } from "vue";
import { workspaceApi as api } from "../api/workspace";
import { getSubscriptionUrl } from "../utils/subscriptionUrl";
import { exportFormats, restoreOutputFormat, formatUnavailableReason } from "../utils/exportOptions";

export function useSubscriptionOutput(props, onCopy) {
  const unavailable = format => formatUnavailableReason(format, props.data.nodes);
  const selectedKey = ref(restoreOutputFormat(localStorage.getItem("sm-export-format")));
  const resolvedKey = ref("mihomo");
  localStorage.removeItem("sm-export-client");
  localStorage.removeItem("sm-output-format");
  const visible = ref(false), mode = ref("export"), preparing = ref(false), loading = ref(false), ready = ref(false), content = ref(""), error = ref("");
  const effectiveKey = computed(() => selectedKey.value === "auto" ? resolvedKey.value : selectedKey.value);
  const format = computed(() => exportFormats.find(item => item.key === effectiveKey.value));
  const url = computed(() => getSubscriptionUrl(props.path, selectedKey.value));
  const blocked = computed(() => props.pending || Boolean(props.saveError) || Boolean(error.value) || preparing.value || loading.value || (effectiveKey.value === "mihomo" && !props.data.output.available));
  let requestNumber = 0;
  function open(nextMode) {
    mode.value = nextMode;
    visible.value = true;
  }
  async function prepare() {
    const request = ++requestNumber;
    error.value = "";
    content.value = "";
    ready.value = false;
    preparing.value = true;
    loading.value = false;
    try {
      await props.beforeRead();
      if (request !== requestNumber || !visible.value) return;
      const preview = mode.value === "preview";
      preparing.value = !preview;
      loading.value = preview;
      const readOutput = preview ? api.previewOutput : api.checkOutput;
      const { data } = await readOutput(props.path, selectedKey.value);
      if (request !== requestNumber || !visible.value) return;
      resolvedKey.value = data.format || (selectedKey.value === "auto" ? "mihomo" : selectedKey.value);
      if (preview) {
        content.value = data.content;
        ready.value = true;
      }
    } catch (value) {
      if (request === requestNumber) error.value = value.message;
    } finally {
      if (request === requestNumber) {
        preparing.value = false;
        loading.value = false;
      }
    }
  }
  watch(selectedKey, value => localStorage.setItem("sm-export-format", value), { immediate: true });
  watch([visible, mode, selectedKey, () => props.path, () => props.data.signature, () => props.pending], () => {
    if (visible.value) prepare();
    else {
      requestNumber++;
      content.value = "";
      ready.value = false;
      preparing.value = false;
      loading.value = false;
    }
  });
  async function copyUrl() {
    if (blocked.value) return;
    const path = props.path, key = selectedKey.value;
    try {
      await props.beforeRead();
      if (blocked.value || path !== props.path || key !== selectedKey.value) return;
      onCopy(url.value);
    } catch (value) { error.value = value.message; }
  }
  function download() {
    if (blocked.value || !ready.value) return;
    const type = format.value.extension === "yaml" ? "text/yaml;charset=utf-8" : "text/plain;charset=utf-8";
    const objectUrl = URL.createObjectURL(new Blob([content.value], { type }));
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `${props.path}.${format.value.extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  return { selectedKey, effectiveKey, format, url, visible, mode, preparing, loading, ready, content, error, blocked, unavailable, open, prepare, copyUrl, download };
}

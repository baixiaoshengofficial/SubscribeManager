<template>
  <section>
    <h2>订阅设置</h2>
    <p class="ws-hint">普通设置修改后自动保存，订阅内容会随之更新。</p>
    <div class="ws-setting-card">
      <h3>订阅名称</h3>
      <el-input v-model="preferences.name" aria-label="订阅名称" maxlength="80" :disabled="busy" @input="$emit('change')" />
      <p v-if="!preferences.name.trim()" class="ws-form-error">请输入订阅名称，填写后会自动保存。</p>
      <p class="ws-hint">仅用于区分订阅，修改名称不会改变订阅地址。</p>
    </div>
    <div class="ws-setting-card">
      <h3>订阅地址</h3>
      <el-form label-position="top" @submit.prevent="changeAddress">
        <el-form-item label="访问路径">
          <span class="ws-address-origin">{{ origin }}/</span>
          <el-input v-model="nextPath" aria-label="访问路径" :disabled="busy || addressChanging" @change="changeAddress" @keydown.enter.prevent="changeAddress" @keydown.esc.prevent="resetAddress" />
        </el-form-item>
      </el-form>
      <p v-if="localError || addressError" class="ws-form-error" role="alert">地址未更改：{{ localError || addressError }}</p>
      <p v-else-if="addressChanging" class="ws-hint" role="status">正在更新订阅地址…</p>
      <p v-else-if="addressUpdated && nextPath.trim() === data.subscription.path" class="ws-hint" role="status">订阅地址已更新，各格式链接已同步。</p>
      <p class="ws-hint">离开输入框或按回车后自动更新，旧地址随即失效。</p>
      <code class="ws-subscription-address">{{ origin }}/{{ data.subscription.path }}</code>
    </div>
    <div class="ws-setting-card ws-danger-zone">
      <h3>删除订阅</h3>
      <p class="ws-hint">删除此订阅及其中的节点、分组和代理链，订阅链接也将失效。</p>
      <el-button type="danger" plain :disabled="busy" @click="$emit('delete')">删除订阅</el-button>
    </div>
  </section>
</template>
<script setup>
import { ref, watch } from "vue";
const props = defineProps({ data: Object, preferences: Object, busy: Boolean, pending: Boolean, addressChanging: Boolean, addressError: String });
const emit = defineEmits(["change", "address", "delete"]);
const origin = window.location.origin;
const nextPath = ref(props.data.subscription.path), localError = ref(""), addressUpdated = ref(false);
function changeAddress() {
  if (props.addressChanging || props.busy) return;
  const path = nextPath.value.trim();
  if (path !== props.data.subscription.path && (!/^[a-z0-9-]{5,50}$/.test(path) || ["assets", "version"].includes(path))) {
    localError.value = "访问路径需为 5–50 位小写字母、数字或连字符，且不能使用保留路径";
    return;
  }
  localError.value = "";
  nextPath.value = path;
  emit("address", path);
}
function resetAddress() {
  nextPath.value = props.data.subscription.path;
  localError.value = "";
  emit("address", nextPath.value);
}
watch(() => props.data.subscription.path, (value) => {
  nextPath.value = value;
  localError.value = "";
  addressUpdated.value = true;
});
</script>

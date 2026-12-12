<template>
  <section class="ws-routing">
    <header class="ws-routing-heading">
      <h2>分流设置</h2>
      <el-button :disabled="busy || pending || !data.output.available" @click="tester.open()">测试网站</el-button>
    </header>
    <TemplateBinding
      :settings="settings"
      :data="data"
      :busy="busy"
      :pending="pending"
      :updating="updatingTemplate"
      @change="$emit('change')"
      @choose="$emit('choose', $event)"
      @manage="picker = true"
      @nodes="$emit('nodes')"
      @edit="editTemplateId = $event"
      @update="$emit('update-template', $event)"
    />
    <WebsiteRules
      :model-value="settings.rules"
      :busy="busy"
      :can-test="data.output.available"
      @update:model-value="updateRules"
      @advanced="showAdvancedRules"
      @test="domain => tester.open(domain)"
    />
    <RuleTester ref="tester" :path="data.subscription.path" :before-read="beforeRead" />
    <el-dialog v-model="rulesEditor" title="原始规则" width="720px" :close-on-click-modal="false">
      <p class="ws-hint">这里保留网站例外和已有的 IP、端口等规则。修改后自动保存。</p>
      <el-input :model-value="settings.rules" type="textarea" :rows="12" aria-label="自定义分流规则" @input="updateRules" />
      <template #footer>
        <span class="ws-save-state">{{ saveError ? '保存未完成' : pending ? '正在保存…' : '已保存' }}</span>
        <el-button @click="rulesEditor = false">完成</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="picker" title="选择分流模板" width="960px" class="ws-routing-picker" destroy-on-close :close-on-click-modal="false">
      <p class="ws-hint">用于当前订阅「{{ data.subscription.name }}」。选用后自动保存，网站例外会保留。</p>
      <RuleLibrary
        picker
        :current-template-id="settings.templateId || ''"
        @use="choose"
        @nodes="showNodes"
      />
    </el-dialog>
    <RuleLibrary
      v-if="editTemplateId"
      :edit-template-id="editTemplateId"
      :subscription-path="data.subscription.path"
      :subscription-name="data.subscription.name"
      @changed="$emit('changed')"
      @edit-close="editTemplateId = null"
    />
  </section>
</template>
<script setup>
import { defineAsyncComponent, ref } from "vue";
import TemplateBinding from "./TemplateBinding.vue";
import WebsiteRules from "./WebsiteRules.vue";
import RuleTester from "./RuleTester.vue";
const RuleLibrary = defineAsyncComponent(() => import("./RuleLibrary.vue"));
const props = defineProps({ settings: Object, data: Object, busy: Boolean, pending: Boolean, updatingTemplate: Boolean, saveError: Object, beforeRead: Function });
const emit = defineEmits(["change", "choose", "changed", "nodes", "update-template"]);
const picker = ref(false), rulesEditor = ref(false), tester = ref(), editTemplateId = ref(null);
function updateRules(value) {
  props.settings.rules = value;
  emit("change");
}
function choose(id) {
  if (!picker.value) return;
  picker.value = false;
  emit("choose", id);
}
function showNodes() {
  picker.value = false;
  emit("nodes");
}
function showAdvancedRules() {
  rulesEditor.value = true;
}
</script>

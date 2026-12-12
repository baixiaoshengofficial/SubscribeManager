<template>
  <section class="ws-setting-card ws-website-rules" aria-label="单独设置网站">
    <div class="ws-toolbar">
      <div>
        <h3>网站例外</h3>
        <p class="ws-hint">单独指定某个网站的去向，优先于模板。</p>
      </div>
      <el-button :disabled="busy" @click="open()">添加网站</el-button>
    </div>
    <ul v-if="rules.length" class="ws-website-list">
      <li v-for="rule in rules" :key="rule.index">
        <div>
          <strong>{{ rule.domain }}</strong
          ><small>{{
            rule.type === "DOMAIN-SUFFIX" ? "包括子域名" : "仅这个域名"
          }}</small>
        </div>
        <span class="ws-badge">{{
          connectionOptions.find((option) => option.value === rule.target).label
        }}</span>
        <div class="ws-actions">
          <el-button text :disabled="busy || !canTest" @click="$emit('test', rule.domain)">测试</el-button>
          <el-button text :disabled="busy" @click="open(rule)">编辑</el-button
          ><el-button text :disabled="busy" @click="remove(rule)"
            >删除</el-button
          >
        </div>
      </li>
    </ul>
    <p v-if="advancedCount" class="ws-hint">
      另有 {{ advancedCount }} 条高级规则。<button
        class="ws-inline-action"
        @click="$emit('advanced')"
      >
        查看原始规则
      </button>
    </p>
    <el-dialog
      v-model="visible"
      :title="original ? '修改网站设置' : '添加网站设置'"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top" @submit.prevent="save">
        <el-form-item label="网站域名或网址"
          ><el-input
            v-model="form.domain"
            aria-label="网站域名或网址"
            placeholder="例如 example.com，也可以粘贴完整网址"
          />
          <p class="ws-hint">只按域名设置连接方式，网址中的路径不参与匹配。</p>
        </el-form-item>
        <el-form-item label="连接方式"
          ><el-select
            v-model="form.target"
            aria-label="网站连接方式"
            style="width: 100%"
            ><el-option
              v-for="option in connectionOptions"
              :key="option.value"
              :value="option.value"
              :label="option.label"
          /></el-select>
          <p class="ws-hint">
            {{
              connectionOptions.find((option) => option.value === form.target)
                .help
            }}
          </p>
        </el-form-item>
        <el-checkbox v-model="includeSubdomains"
          >同时用于它的子域名（如 www.example.com）</el-checkbox
        >
        <p v-if="error" class="ws-form-error" role="alert">{{ error }}</p>
      </el-form>
      <template #footer
        ><el-button @click="visible = false">取消</el-button
        ><el-button type="primary" :disabled="busy" @click="save"
          >保存网站设置</el-button
        ></template
      >
    </el-dialog>
  </section>
</template>
<script setup>
import { computed, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import {
  connectionOptions,
  websiteRules,
  saveWebsiteRule,
  removeWebsiteRule,
} from "../../utils/websiteRules";
const props = defineProps({
  modelValue: { type: String, default: "" },
  busy: Boolean,
  canTest: Boolean,
});
const emit = defineEmits(["update:modelValue", "advanced", "test"]);
const visible = ref(false),
  original = ref(null),
  error = ref("");
const form = reactive({ domain: "", target: "代理选择" });
const includeSubdomains = ref(true);
const rules = computed(() => websiteRules(props.modelValue));
const advancedCount = computed(
  () =>
    props.modelValue
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.trim().startsWith("#")).length -
    rules.value.length,
);
function open(rule = null) {
  original.value = rule;
  form.domain = rule?.domain || "";
  form.target = rule?.target || "代理选择";
  includeSubdomains.value = rule?.type !== "DOMAIN";
  error.value = "";
  visible.value = true;
}
function save() {
  try {
    emit(
      "update:modelValue",
      saveWebsiteRule(
        props.modelValue,
        { ...form, type: includeSubdomains.value ? "DOMAIN-SUFFIX" : "DOMAIN" },
        original.value,
      ),
    );
    visible.value = false;
  } catch (e) {
    error.value = e.message;
  }
}
function remove(rule) {
  try {
    emit("update:modelValue", removeWebsiteRule(props.modelValue, rule));
  } catch (e) {
    ElMessage.error(e.message);
  }
}
defineExpose({ open });
</script>

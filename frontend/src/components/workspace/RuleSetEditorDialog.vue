<template>
    <el-dialog
      v-model="setDialog"
      :title="setForm.id ? '编辑规则集' : '新建规则集'"
      width="850px"
      append-to-body
      :close-on-click-modal="false"
      ><el-form label-position="top"
        ><el-form-item label="规则集名称"
          ><el-input
            v-model="setForm.name"
            aria-label="规则集名称" /></el-form-item
        ><el-form-item label="说明"
          ><el-input v-model="setForm.description" /></el-form-item
        ><el-form-item label="更新地址（选填）">
          <el-input v-model="setForm.updateUrl" aria-label="规则集更新地址" placeholder="已有来源默认沿用；也可填写新的规则地址" />
        </el-form-item
        >
        <RuleEntryForm v-if="setDialog" @add="appendRule" />
        <el-form-item label="规则内容"
          ><el-input
            v-model="setForm.text"
            type="textarea"
            :rows="18"
            aria-label="规则集内容"
            placeholder="DOMAIN-SUFFIX,example.com,PROXY&#10;IP-CIDR,192.168.0.0/16,DIRECT,no-resolve" /></el-form-item
      ></el-form>
      <p class="ws-hint">
        每行一条，格式为 类型,匹配内容,去向[,no-resolve]。PROXY 表示代理选择。以
        # disabled: 开头的规则保留原文并停用。
      </p>
      <p v-if="setForm.source?.url" class="ws-resource-source">
        来源：{{ setForm.source.url }} ·
        {{ setForm.source.license || "未声明许可" }}
      </p>
      <template #footer
        ><el-button @click="setDialog = false">取消</el-button
        ><el-button type="primary" :loading="saving" @click="saveSet"
          >保存规则集</el-button
        ></template
      ></el-dialog
    >
</template>

<script setup>
import { reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { templatesApi as api } from "../../api/templates";
import RuleEntryForm from "./RuleEntryForm.vue";

const emit = defineEmits(["saved"]);
const setDialog = ref(false), saving = ref(false);
const setForm = reactive({
  id: null,
  name: "",
  description: "",
  text: "",
  revision: 0,
});
const attachNewSet = ref(false);

async function open(id, attach = false) {
  try {
    Object.assign(
      setForm,
      id
        ? (await api.libraryResource("rulesets", id)).data
        : {
            id: null,
            name: "",
            description: "",
            text: "",
            revision: 0,
            source: null,
          },
    );
    setForm.updateUrl = setForm.source?.updateUrl || setForm.source?.url || '';
    attachNewSet.value = attach;
    setDialog.value = true;
  } catch (error) {
    ElMessage.error(error.message);
  }
}
function appendRule(line) {
  setForm.text = [setForm.text.trimEnd(), line].filter(Boolean).join("\n");
}
async function saveSet() {
  saving.value = true;
  try {
    const { data: saved } = await api.saveLibraryResource("rulesets", setForm.id, {
      name: setForm.name,
      description: setForm.description,
      text: setForm.text,
      revision: setForm.revision,
      updateUrl: setForm.updateUrl,
    });
    setDialog.value = false;
    emit("saved", { id: saved.id, attach: attachNewSet.value });
  } catch (error) {
    ElMessage.error(error.message);
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>

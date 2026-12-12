<template>
  <el-dialog
    v-model="nodeDialog"
    :title="nodeForm.id ? '编辑节点' : '添加节点'"
    width="560px"
    :close-on-click-modal="false"
    ><el-form label-position="top" @submit.prevent="$emit('save-node')"
      ><el-form-item label="添加到分组"
        ><el-select
          v-model="nodeForm.group_id"
          aria-label="添加到分组"
          style="width: 100%"
          ><el-option
            v-for="group in groups"
            :key="group.id"
            :label="`${group.name}${group.is_default ? '（默认）' : ''}`"
            :value="group.id" /></el-select></el-form-item
      ><el-form-item label="节点名称（可留空，使用链接内的名称）"
        ><el-input
          v-model="nodeForm.name"
          aria-label="节点名称" /></el-form-item
      ><el-form-item label="节点链接"
        ><el-input
          v-model="nodeForm.content"
          type="textarea"
          :rows="5"
          placeholder="ss://、vless://、trojan://…"
          aria-label="节点链接" /></el-form-item></el-form
    ><template #footer
      ><el-button @click="nodeDialog = false">取消</el-button
      ><el-button type="primary" :loading="busy" @click="$emit('save-node')">{{
        nodeForm.id ? "保存节点" : "添加节点"
      }}</el-button></template
    ></el-dialog
  >
  <el-dialog
    v-model="importDialog"
    :title="importForm.source ? '编辑来源' : '导入订阅'"
    width="560px"
    :close-on-click-modal="false"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    @closed="$emit('clear-import')"
    ><el-form label-position="top" :disabled="busy" @submit.prevent="$emit('submit-import')"
      ><el-form-item v-if="importForm.source" label="来源名称">
        <el-input v-model="importForm.name" aria-label="来源名称" maxlength="80" />
      </el-form-item>
      <el-form-item label="新节点添加到"
        ><el-select v-model="importForm.group_id" aria-label="新节点添加到" style="width: 100%"
          ><el-option
            v-for="group in groups"
            :key="group.id"
            :label="`${group.name}${group.is_default ? '（默认）' : ''}`"
            :value="group.id" /></el-select></el-form-item
      ><el-form-item :label="importForm.source ? '订阅地址' : '订阅地址，每行一个'"
        ><el-input
          v-if="importForm.source"
          v-model="importForm.urls"
          type="password"
          :placeholder="importForm.source.connected ? '留空沿用当前地址' : '粘贴服务商提供的完整地址'"
          aria-label="订阅地址"
          autocomplete="off"
          show-password
        /><el-input
          v-else
          v-model="importForm.urls"
          type="textarea"
          :rows="6"
          aria-label="订阅地址" /></el-form-item
    ></el-form>
    <div v-if="importForm.failures.length" class="ws-import-feedback" role="status">
      <p>{{ importForm.feedback }}</p>
      <ul v-if="importForm.failures.length > 1">
        <li v-for="(message, index) in importForm.failures" :key="index">
          第 {{ index + 1 }} 个地址 · {{ message }}
        </li>
      </ul>
    </div>
    <p v-else class="ws-hint">已有节点留在原分组。</p>
    <template #footer
      ><el-button :disabled="busy" @click="importDialog = false">{{ importForm.failures.length ? '关闭' : '取消' }}</el-button
      ><el-button type="primary" :loading="busy" @click="$emit('submit-import')"
        >{{ importForm.source ? '保存并更新' : importForm.failures.length ? '重试导入' : '开始导入' }}</el-button
      ></template
    ></el-dialog
  >
</template>

<script setup>
const nodeDialog = defineModel("nodeOpen", { type: Boolean, required: true });
const importDialog = defineModel("importOpen", { type: Boolean, required: true });
defineProps({ nodeForm: Object, importForm: Object, groups: Array, busy: Boolean });
defineEmits(["save-node", "submit-import", "clear-import"]);
</script>

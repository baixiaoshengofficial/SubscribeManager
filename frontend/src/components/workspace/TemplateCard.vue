<template>
  <article class="ws-setting-card ws-template-card" :class="{ 'is-current': entry.current }" :data-template-id="entry.local?.id" :data-builtin="entry.builtin?.id">
    <header class="ws-template-card-heading">
      <h3>{{ entry.title }}</h3>
      <el-tag v-if="entry.current" type="primary" size="small">当前使用</el-tag>
    </header>
    <p v-if="entry.description" class="ws-template-card-description">{{ entry.description }}</p>
    <p class="ws-template-card-meta">
      <span v-if="entry.builtin?.author">来源 {{ entry.builtin.author }} · </span>
      {{ entry.ruleCount.toLocaleString() }} 条规则<span v-if="entry.groupCount"> · {{ entry.groupCount }} 个分组</span>
    </p>
    <div class="ws-template-card-actions">
      <el-button v-if="picker && !entry.current" @click="$emit('use', entry)">使用模板</el-button>
      <el-button v-if="!picker" @click="$emit('edit', entry)">编辑模板</el-button>
      <el-button v-if="updatable" :loading="updating" :disabled="updating" @click="$emit('update', entry.local)">更新模板</el-button>
      <el-dropdown trigger="click" @command="command => $emit(command, entry)">
        <el-button aria-label="模板操作">更多<el-icon aria-hidden="true"><ArrowDown /></el-icon></el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="details">查看详情</el-dropdown-item>
            <template v-if="!picker">
              <el-dropdown-item command="copy">复制模板</el-dropdown-item>
              <el-dropdown-item command="export">导出备份</el-dropdown-item>
              <el-dropdown-item command="delete" divided>删除模板</el-dropdown-item>
            </template>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </article>
</template>
<script setup>
import { ArrowDown } from '@element-plus/icons-vue';
defineProps({ entry: { type: Object, required: true }, picker: Boolean, updating: Boolean, updatable: Boolean });
defineEmits(['use', 'update', 'details', 'edit', 'copy', 'export', 'delete']);
</script>

<template>
  <section aria-label="模板分流规则">
    <div class="template-rule-toolbar">
      <el-select
        :model-value="undefined"
        filterable
        placeholder="添加已有规则集"
        aria-label="添加已有规则集"
        @change="id => $emit('attach', id)">
        <el-option v-for="set in available" :key="set.id" :label="set.name" :value="set.id" />
      </el-select>
      <el-button @click="$emit('edit')">新建规则集</el-button>
    </div>
    <p class="ws-hint">规则从上到下匹配，命中后使用这一项的去向。</p>
    <p v-if="!ids.length" class="template-rule-empty">当前模板还没有规则集。</p>
    <ol v-else class="template-rule-list">
      <li v-for="(id, index) in ids" :key="id" class="template-rule-item">
        <div class="template-rule-name">
          <strong>{{ byId.get(id)?.name || id }}</strong>
          <small v-if="byId.has(id)">{{ byId.get(id).count.toLocaleString() }} 条规则</small>
        </div>
        <el-select :model-value="targets[id] || ''"
          :aria-label="`规则集 ${index + 1} 去向`" @change="target => $emit('target', id, target)">
          <el-option label="沿用规则内的去向" value="" />
          <el-option v-for="item in policies" :key="item.value" :label="item.label" :value="item.value" />
        </el-select>
        <div class="template-rule-actions">
          <el-button text :aria-label="`编辑 ${byId.get(id)?.name || '规则集'}`" @click="$emit('edit', id)">编辑</el-button>
          <el-button v-if="byId.get(id)?.source?.url || byId.get(id)?.source?.updateUrl" text
            :aria-label="`更新 ${byId.get(id).name}`" :loading="Boolean(updating?.[id])" :disabled="Boolean(updating?.[id])"
            @click="$emit('update', byId.get(id))">更新规则</el-button>
          <el-dropdown trigger="click" @command="command => $emit('order', id, command)">
            <el-button text :aria-label="`规则集 ${index + 1} 操作`">更多</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="up" :disabled="index === 0">上移</el-dropdown-item>
                <el-dropdown-item command="down" :disabled="index === ids.length - 1">下移</el-dropdown-item>
                <el-dropdown-item command="remove" divided>从模板移除</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </li>
    </ol>
  </section>
</template>

<script setup>
import { computed } from "vue";
const props = defineProps({ ids: Array, targets: Object, ruleSets: Array, updating: Object, policies: Array });
defineEmits(["attach", "edit", "update", "target", "order"]);
const byId = computed(() => new Map(props.ruleSets.map(set => [set.id, set])));
const available = computed(() => props.ruleSets.filter(set => !props.ids.includes(set.id)));
</script>

<style scoped>
.template-rule-toolbar, .template-rule-actions { display: flex; align-items: center; gap: 8px; }
.template-rule-toolbar .el-select { width: min(100%, 360px); }
.template-rule-list { margin: 12px 0 0; padding-left: 28px; }
.template-rule-item { margin-bottom: 6px; border-bottom: 1px solid var(--el-border-color-lighter); padding: 8px 0 10px 6px; }
.template-rule-item::marker { color: var(--el-text-color-secondary); }
.template-rule-name { margin-bottom: 8px; overflow-wrap: anywhere; }
.template-rule-name small { padding-left: 8px; color: var(--el-text-color-secondary); }
.template-rule-item > .el-select { width: min(100%, 260px); vertical-align: middle; }
.template-rule-actions { display: inline-flex; vertical-align: middle; margin-left: 8px; }
.template-rule-empty { padding: 16px 12px; background: var(--el-fill-color-light); border-radius: 8px; }
@media (max-width: 600px) {
  .template-rule-actions { margin: 6px 0 0; display: flex; justify-content: flex-end; }
}
</style>

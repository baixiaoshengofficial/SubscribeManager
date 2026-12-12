<template>
  <aside class="ws-sidebar">
    <div class="ws-mobile-subscription">
      <el-button v-if="resourceView" @click="$emit('return')">返回订阅</el-button>
      <template v-else>
        <div class="ws-mobile-subscription-heading">
          <label for="mobile-subscription">当前订阅</label>
          <div class="ws-actions">
            <el-button
              text
              :disabled="busy || loading"
              aria-label="刷新订阅"
              @click="$emit('refresh')"
              >刷新</el-button
            >
            <el-button text aria-label="新建订阅" @click="$emit('create')"
              >＋ 新建</el-button
            >
          </div>
        </div>
        <div class="ws-mobile-subscription-picker">
          <el-select
            id="mobile-subscription"
            :model-value="path"
            :disabled="busy || loading || !subscriptions.length"
            placeholder="先新建订阅"
            aria-label="当前订阅"
            @change="$emit('select', $event)"
          >
            <el-option
              v-for="sub in subscriptions"
              :key="sub.id"
              :label="`${sub.name} · ${sub.nodeCount} 个节点`"
              :value="sub.path"
            />
          </el-select>
        </div>
        <div class="ws-mobile-resource-links">
          <el-button @click="$emit('library')">规则与模板</el-button>
          <el-button @click="$emit('agents')">Agent 管理</el-button>
        </div>
      </template>
    </div>
    <nav class="ws-desktop-nav" aria-label="工作区导航">
      <button
        class="ws-resource-nav"
        :class="{ active: libraryActive }"
        :aria-current="libraryActive ? 'page' : undefined"
        @click="$emit('library')"
      >
        <el-icon aria-hidden="true"><Collection /></el-icon> 规则与模板
      </button>
      <button class="ws-resource-nav" :class="{ active: agentsActive }"
        :aria-current="agentsActive ? 'page' : undefined" @click="$emit('agents')">
        <el-icon aria-hidden="true"><Monitor /></el-icon> Agent 管理
      </button>
      <div class="ws-sidebar-top">
        <span>我的订阅</span>
        <div class="ws-actions">
          <button type="button" class="ws-sidebar-action" aria-label="刷新订阅" title="刷新订阅"
            :disabled="busy || loading" @click="$emit('refresh')"><el-icon aria-hidden="true"><Refresh /></el-icon></button>
          <button type="button" class="ws-sidebar-action" aria-label="新建订阅" title="新建订阅"
            @click="$emit('create')"><el-icon aria-hidden="true"><Plus /></el-icon></button>
        </div>
      </div>
      <div class="ws-sub-list">
        <button
          v-for="sub in subscriptions"
          :key="sub.id"
          class="ws-sub-item"
          :data-subscription-id="sub.id"
          :class="{ active: !resourceView && path === sub.path }"
          :aria-current="!resourceView && path === sub.path ? 'page' : undefined"
          @click="$emit('select', sub.path)"
        >
          <el-icon class="ws-sub-icon" aria-hidden="true"><FolderOpened /></el-icon>
          <span><strong>{{ sub.name }}</strong><small>{{ sub.nodeCount }} 个节点</small></span>
        </button>
      </div>
    </nav>
  </aside>
</template>

<script setup>
import { Collection, FolderOpened, Plus, Refresh, Monitor } from "@element-plus/icons-vue";

defineProps({
  subscriptions: Array, path: String, busy: Boolean, loading: Boolean,
  resourceView: Boolean, libraryActive: Boolean, agentsActive: Boolean,
});
defineEmits(["return", "refresh", "create", "select", "library", "agents"]);
</script>

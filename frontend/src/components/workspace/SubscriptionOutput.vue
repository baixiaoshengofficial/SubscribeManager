<template>
  <el-dialog v-model="visible" :title="mode === 'export' ? '导出链接' : '预览配置'" :width="mode === 'export' ? '640px' : '850px'" class="ws-subscription-output" :close-on-click-modal="false">
    <el-form label-position="top">
      <el-form-item label="订阅类型">
        <el-select v-model="selectedKey" aria-label="订阅类型" style="width: 100%">
          <el-option value="auto" label="自动识别（推荐）" />
          <el-option-group v-for="group in exportFormatGroups" :key="group.name" :label="group.name">
            <el-option v-for="item in group.formats" :key="item.key" :value="item.key" :label="item.name" :disabled="Boolean(unavailable(item))">
              <span>{{ item.name }}</span><small v-if="unavailable(item)"> · {{ unavailable(item) }}</small>
            </el-option>
          </el-option-group>
        </el-select>
      </el-form-item>
    </el-form>
    <dl v-if="selectedKey !== 'auto' || mode === 'preview'" class="ws-export-summary">
      <div><dt>订阅格式</dt><dd>{{ format.name }}</dd></div>
      <div><dt>导出内容</dt><dd>{{ outputContents(format) }}</dd></div>
    </dl>
    <div v-if="saveError || error" class="ws-form-error" role="alert">
      {{ saveError?.message || error }}
      <el-button text @click="prepare">重试</el-button>
      <el-button v-if="selectedKey !== 'auto'" text @click="selectedKey = 'auto'">返回自动识别</el-button>
    </div>
    <p v-else-if="pending" class="ws-output-message" role="status">正在保存并更新订阅…</p>
    <p v-else-if="preparing" class="ws-output-message" role="status">正在检查导出内容…</p>
    <p v-else-if="effectiveKey === 'mihomo' && !data.output.current" class="ws-output-message" role="status">
      {{ data.output.available ? '本次配置尚未生成，当前提供上次可用内容。' : data.output.error || '添加节点并完成设置后即可使用。' }}
    </p>
    <template v-if="mode === 'export'">
      <label for="ws-export-url" class="ws-export-url-label">订阅地址</label>
      <el-input id="ws-export-url" :model-value="blocked ? '' : url" type="textarea" :rows="3" readonly aria-label="订阅链接" placeholder="检查通过后显示链接" />
      <p class="ws-hint">{{ selectedKey === 'auto' ? '同一地址可用于不同客户端，更新订阅时自动匹配格式。' : '修改配置后，在客户端更新订阅即可；更改访问路径后需替换地址。' }}</p>
    </template>
    <template v-else>
      <p v-if="loading" class="ws-output-message" role="status">正在生成预览…</p>
      <pre v-else-if="ready" class="ws-config">{{ content }}</pre>
    </template>
    <template #footer>
      <template v-if="mode === 'export'">
        <el-button @click="visible = false">关闭</el-button>
        <el-button type="primary" :disabled="blocked" @click="copyUrl">复制链接</el-button>
      </template>
      <template v-else>
        <el-button :disabled="blocked || !ready" @click="$emit('copy', content)">复制配置</el-button>
        <el-button type="primary" :disabled="blocked || !ready" @click="download">下载文件</el-button>
      </template>
    </template>
  </el-dialog>
</template>
<script setup>
import { exportFormatGroups, outputContents } from "../../utils/exportOptions";
import { useSubscriptionOutput } from "../../composables/useSubscriptionOutput";

const props = defineProps({ path: String, data: Object, pending: Boolean, saveError: Object, beforeRead: Function });
const emit = defineEmits(["copy"]);
const {
  selectedKey, effectiveKey, format, url, visible, mode, preparing, loading, ready,
  content, error, blocked, unavailable, open, prepare, copyUrl, download,
} = useSubscriptionOutput(props, url => emit("copy", url));

defineExpose({ open });
</script>

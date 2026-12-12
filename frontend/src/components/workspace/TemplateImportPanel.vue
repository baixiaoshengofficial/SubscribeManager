<template>
  <el-dialog
    v-model="open"
    title="导入模板"
    width="min(910px, calc(100vw - 32px))"
    class="ws-template-editor ws-template-import-dialog"
    append-to-body
    destroy-on-close
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
  >
    <p v-if="!job" class="ws-hint ws-import-kind-help">
      支持 INI、TOML 和妙妙屋 V3 YAML。<button
        v-if="allowUse"
        class="ws-inline-action"
        @click="$emit('nodes')"
      >
        去导入节点</button
      >
    </p>
    <el-form v-if="!job" label-position="top" @submit.prevent="start">
      <el-form-item label="导入方式"
        ><el-radio-group v-model="source" :disabled="running"
          ><el-radio-button value="url">模板网址</el-radio-button
          ><el-radio-button value="file">上传文件</el-radio-button
          ><el-radio-button value="paste"
            >粘贴内容</el-radio-button
          ></el-radio-group
        ></el-form-item
      >
      <el-form-item v-if="source === 'url'" label="粘贴模板网址"
        ><el-input
          v-model="form.url"
          aria-label="导入模板地址"
          :disabled="running"
          placeholder="GitHub 文件页面或 Raw 网址都可以"
        /></el-form-item
      >
      <el-form-item v-if="source === 'file'" label="上传模板文件"
        ><input
          type="file"
          accept=".ini,.toml,.yaml,.yml,text/plain"
          aria-label="选择模板文件"
          :disabled="running"
          @change="readFile"
        />
        <p class="ws-hint">
          {{ form.fileName || "文件最大 2 MB" }}
        </p></el-form-item
      >
      <el-form-item v-if="source === 'paste'" label="粘贴模板内容"
        ><el-input
          v-model="form.text"
          type="textarea"
          :rows="9"
          aria-label="模板内容"
          :disabled="running"
          placeholder="把模板文件里的内容全部粘贴到这里，格式会自动识别。"
      /></el-form-item>
      <el-form-item label="模板名称（可选）"
        ><el-input
          v-model="form.name"
          aria-label="导入模板名称"
          :disabled="running"
          maxlength="100"
          placeholder="留空时使用文件名"
      /></el-form-item>
      <details v-if="source !== 'url'" class="ws-import-advanced">
        <summary>设置原文件网址（可选）</summary>
        <el-form-item label="原文件网址"
          ><el-input
            v-model="form.sourceUrl"
            aria-label="模板来源地址"
            :disabled="running"
            placeholder="用于追溯来源、解析相对资源路径"
        /></el-form-item>
      </details>
    </el-form>
    <section v-else aria-label="模板导入报告">
      <h3>{{ reportTitle }}</h3>
      <p class="ws-import-summary" role="status">{{ reportText }}</p>
      <p v-if="running && job.progress?.length" class="ws-hint">
        已下载 {{ downloaded }} /
        {{ job.progress.length }}
        个规则文件。关闭弹窗后仍会继续，可从导入记录查看。
      </p>
      <p v-if="job.result && !running" class="ws-hint">
        已识别 {{ job.result.groupCount }} 个分组，{{
          job.result.ruleCount.toLocaleString()
        }}
        条规则。
      </p>
      <details v-if="!running && job.status !== 'ready'" class="ws-import-details">
        <summary>
          查看详细报告{{
            job.result?.issues.length
              ? `（${job.result.issues.length} 项提示）`
              : ""
          }}
        </summary>
        <p v-if="job.error" class="ws-resource-source">{{ job.error }}</p>
        <div v-if="job.result?.issues.length" class="ws-import-issues">
          <p v-for="(issue, index) in job.result.issues" :key="index">
            <strong>{{ issue.location }} · {{ issue.key }}</strong
            ><br />{{
              typeof issue.value === "string"
                ? issue.value
                : JSON.stringify(issue.value)
            }}
          </p>
        </div>
        <div
          v-for="resource in job.progress || job.result?.resources || []"
          :key="resource.url"
          class="ws-dependency-row"
        >
          <el-tag
            size="small"
            :type="
              resource.status === 'ready'
                ? 'success'
                : resource.status === 'failed'
                  ? 'danger'
                  : 'info'
            "
            >{{
              resource.status === "ready"
                ? "已下载"
                : resource.status === "failed"
                  ? "下载失败"
                  : "下载中"
            }}</el-tag
          ><span>{{ resource.url }}</span
          ><small v-if="resource.error">{{ resource.error }}</small>
        </div>
        <el-button
          v-if="job.status === 'incomplete' && !running"
          style="margin-top: 16px"
          :loading="saving"
          @click="commit(false)"
          >保存模板</el-button
        >
      </details>
    </section>
    <details v-if="!job && history.length" class="ws-import-history">
      <summary>查看以前导入的记录</summary>
      <div v-for="item in history" :key="item.id" class="ws-version-row">
        <strong>{{ item.name || "导入记录" }}</strong
        ><span>{{ new Date(item.updatedAt).toLocaleString() }}</span
        ><span>{{ statusLabel(item.status) }}</span
        ><el-button text @click="openJob(item.id)">查看</el-button>
      </div>
    </details>
    <template #footer>
      <el-button :disabled="saving" @click="open = false">{{ job?.templateId ? "关闭" : "取消" }}</el-button>
      <el-button v-if="!job" type="primary" :loading="running" @click="start">开始导入</el-button>
      <template v-else-if="!running">
        <el-button text :disabled="saving" @click="returnToImport">
          {{ job.status === "ready" ? "导入另一个模板" : "修改导入内容" }}
        </el-button>
        <el-button v-if="['failed', 'interrupted', 'incomplete'].includes(job.status)"
          type="primary" :disabled="saving" @click="retry">重新下载未完成的文件</el-button>
        <el-button v-if="job.status === 'ready' && !job.templateId"
          :type="allowUse ? 'default' : 'primary'" :loading="saving" @click="commit(false)">
          {{ allowUse ? "只保存模板，稍后再用" : "保存模板" }}
        </el-button>
        <el-button v-if="allowUse && job.status === 'ready'" type="primary"
          :loading="saving" @click="commit(true)">
          {{ job.templateId ? "使用此模板" : "保存并使用" }}
        </el-button>
      </template>
    </template>
  </el-dialog>
</template>
<script setup>
import { computed } from "vue";
import { useTemplateImport } from "../../composables/useTemplateImport";

const emit = defineEmits(["saved", "use", "nodes"]);
const open = defineModel({ type: Boolean, default: false });
const props = defineProps({ allowUse: Boolean });
const { source, form, job, history, saving, running, readFile, openJob, start, retry, returnToImport, commit } =
  useTemplateImport(open, {
    allowUse: () => props.allowUse,
    onSaved: id => emit("saved", id),
    onUse: id => emit("use", id),
  });

const downloaded = computed(
  () =>
    (job.value?.progress || []).filter(
      (resource) => resource.status === "ready",
    ).length,
);
const reportTitle = computed(() =>
  running.value
    ? "正在导入，请稍候"
    : job.value?.status === "ready"
      ? "模板已读入，可以使用了"
      : job.value?.status === "incomplete"
        ? "还有规则文件没下载完成"
        : "这次导入没有完成",
);
const reportText = computed(() => {
  if (running.value) return "正在读取模板和下载规则文件，不需要手动操作。";
  if (job.value?.status === "ready")
    return job.value.templateId
      ? "模板已保存到模板库。"
      : "规则文件已下载，可以保存模板。";
  if (job.value?.status === "incomplete")
    return `有 ${job.value.result?.missingFileCount || "部分"} 个规则文件没有读到，可以重新下载。`;
  return "请确认网址能打开、文件内容完整，再重试；也可以展开详细报告查看具体原因。";
});
const statusLabel = (status) =>
  ({
    queued: "等待读取",
    running: "导入中",
    ready: "已读入",
    incomplete: "尚未完成",
    failed: "需要重试",
    interrupted: "可继续重试",
  })[status] || status;
</script>

<template>
  <section :class="{ 'ws-library': !editTemplateId }" v-loading="loading">
    <template v-if="!editTemplateId">
      <header v-if="!picker" class="ws-section-heading ws-library-heading">
        <h1>规则与模板</h1>
        <div v-if="tab === 'templates'" class="ws-actions">
          <el-button type="primary" @click="importOpen = true">
            <el-icon aria-hidden="true"><Download /></el-icon>导入模板
          </el-button>
          <el-dropdown trigger="click" @command="libraryAction">
            <el-button aria-label="模板库操作">更多</el-button>
            <template #dropdown><el-dropdown-menu>
              <el-dropdown-item command="create">新建模板</el-dropdown-item>
              <el-dropdown-item command="notices">来源与许可</el-dropdown-item>
            </el-dropdown-menu></template>
          </el-dropdown>
        </div>
      </header>
      <nav v-if="!picker" class="ws-page-tabs ws-library-tabs" aria-label="规则与模板页面">
        <button v-for="item in tabs" :key="item.id" :class="{ active: tab === item.id }" :aria-current="tab === item.id ? 'page' : undefined" @click="tab = item.id">{{ item.name }}</button>
      </nav>
      <template v-if="tab === 'templates' && library">
        <div class="ws-toolbar ws-template-search">
          <el-input v-model="search" clearable placeholder="搜索模板" aria-label="搜索模板" />
          <el-button v-if="picker" @click="importOpen = true">导入模板</el-button>
        </div>
        <el-empty v-if="!filteredTemplates.length" description="没有找到匹配的模板。" />
        <div class="ws-template-grid">
          <TemplateCard v-for="entry in pagedTemplates" :key="entry.local.id" :entry="entry" :picker="picker" :updatable="!picker && entry.local.updatable" :updating="Boolean(updating[entry.local.id])"
            @use="entry => $emit('use', entry.local.id)" @update="value => updateResource('templates', value)"
            @details="detailsEntry = $event" @edit="entry => editor.open(entry.local.id)" @copy="entry => copyResource('templates', entry.local.id)"
            @export="entry => exportTemplate(entry.local)" @delete="entry => remove('templates', entry.local)" />
        </div>
        <el-pagination v-if="filteredTemplates.length > templatePageSize" v-model:current-page="page" :page-size="templatePageSize" :total="filteredTemplates.length" layout="prev, pager, next" />
      </template>
      <template v-else-if="tab === 'rulesets' && library">
        <div class="ws-toolbar">
          <el-input
            v-model="search"
            placeholder="搜索规则集"
            aria-label="搜索规则集"
            style="max-width: 300px"
          />
          <el-button type="primary" @click="ruleSetEditor.open()">新建规则集</el-button>
        </div>
        <el-empty v-if="!filteredSets.length" description="还没有本地规则集。" />
        <article
          v-for="set in pagedSets"
          :key="set.id"
          class="ws-setting-card ws-ruleset-card"
          :data-ruleset-id="set.id"
        >
          <div class="ws-toolbar">
            <h3>{{ set.name }}</h3>
            <span class="ws-badge"
              >{{ set.count.toLocaleString() }} 条 · 第
              {{ set.revision }} 版</span
            >
          </div>
          <p class="ws-hint">{{ setUsage(set.id) }}{{ set.incomplete ? ' · 有文件未下载完成' : '' }}</p>
          <div class="ws-actions">
            <el-button @click="ruleSetEditor.open(set.id)">编辑规则</el-button>
            <el-button v-if="set.source?.url || set.source?.updateUrl" :loading="updating[set.id]" :disabled="Boolean(updating[set.id])" @click="updateResource('rulesets', set)">更新规则</el-button>
            <el-dropdown trigger="click" @command="command => command === 'copy' ? copyResource('rulesets', set.id) : remove('rulesets', set)">
              <el-button aria-label="规则集操作">更多</el-button>
              <template #dropdown><el-dropdown-menu><el-dropdown-item command="copy">复制规则集</el-dropdown-item><el-dropdown-item command="delete" divided>删除规则集</el-dropdown-item></el-dropdown-menu></template>
            </el-dropdown>
          </div>
        </article>
        <el-pagination
          v-if="filteredSets.length > 15"
          v-model:current-page="page"
          :page-size="15"
          :total="filteredSets.length"
          layout="prev, pager, next"
        />
      </template>
      <TemplateImportPanel
        v-model="importOpen"
        :allow-use="picker"
        @saved="showImportedTemplate"
        @use="(id) => $emit('use', id)"
        @nodes="$emit('nodes')"
      />
      <el-dialog :model-value="Boolean(detailsEntry)" title="模板详情" width="620px" @close="detailsEntry = null">
        <template v-if="detailsEntry">
          <h3>{{ detailsEntry.title }}</h3><p>{{ detailsEntry.description }}</p>
          <p class="ws-hint">{{ detailsEntry.ruleCount.toLocaleString() }} 条规则 · {{ detailsEntry.groupCount }} 个分组</p>
          <p v-if="detailsEntry.local" class="ws-hint">已保存在本地 · 第 {{ detailsEntry.local.revision }} 版</p>
          <p v-if="detailsEntry.local?.updateUrl || detailsEntry.local?.defaultUpdateUrl" class="ws-resource-source">更新地址：{{ detailsEntry.local.updateUrl || detailsEntry.local.defaultUpdateUrl }}</p>
          <template v-if="detailsEntry.builtin">
            <p><a :href="detailsEntry.builtin.sourceUrl" target="_blank" rel="noopener">{{ detailsEntry.builtin.author }}</a> · {{ detailsEntry.builtin.license }}</p>
            <p class="ws-hint">内置目录快照 {{ detailsEntry.builtin.updatedAt }}</p>
            <p v-for="reference in detailsEntry.builtin.referenceProjects || []" :key="reference.name"><a :href="reference.url" target="_blank" rel="noopener">{{ reference.name }}</a>：{{ reference.relationship }}</p>
            <p v-for="note in detailsEntry.builtin.adaptations || []" :key="note">{{ note }}</p>
          </template>
        </template>
      </el-dialog>
    </template>
    <TemplateEditor
      v-if="!picker"
      ref="editor"
      :rule-sets="library?.ruleSets || []"
      :updating-rule-sets="updating"
      :subscription-path="subscriptionPath"
      :subscription-name="subscriptionName"
      @saved="reload"
      @closed="finishContextEdit"
      @edit-set="id => ruleSetEditor.open(id, !id)"
      @update-set="set => updateResource('rulesets', set)"
    />
    <RuleSetEditorDialog v-if="!picker" ref="ruleSetEditor" @saved="ruleSetSaved" />
  </section>
</template>
<script setup>
import { ref, reactive, computed, watch, onMounted, inject } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Download } from "@element-plus/icons-vue";
import { templatesApi as api } from "../../api/templates";
import { resourceUpdatesKey } from "../../composables/useResourceUpdates";
import TemplateEditor from "./TemplateEditor.vue";
import TemplateImportPanel from "./TemplateImportPanel.vue";
import RuleSetEditorDialog from "./RuleSetEditorDialog.vue";
import TemplateCard from "./TemplateCard.vue";
import { templateCatalog, searchTemplates } from "../../utils/templateCatalog";
const props = defineProps({
  view: { type: String, default: "templates" },
  picker: Boolean,
  subscriptionName: String,
  subscriptionPath: String,
  currentTemplateId: String,
  editTemplateId: String,
});
const emit = defineEmits(["use", "changed", "preview", "nodes", "edit-close", "navigate"]);
const library = ref(null),
  loading = ref(false),
  pickerImport = ref(false),
  editor = ref(),
  ruleSetEditor = ref();
const tab = computed({
  get: () => props.view === "rulesets" ? "rulesets" : "templates",
  set: (view) => emit("navigate", view),
});
const importOpen = computed({
  get: () => props.picker ? pickerImport.value : props.view === "import",
  set: (open) => {
    if (props.picker) pickerImport.value = open;
    else emit("navigate", open ? "import" : "templates");
  },
});
const lists = reactive({
  templates: { search: "", page: 1 },
  rulesets: { search: "", page: 1 },
});
const activeList = computed(() => tab.value === "rulesets" ? lists.rulesets : lists.templates);
const search = computed({
  get: () => activeList.value.search,
  set: (value) => {
    activeList.value.search = value;
    activeList.value.page = 1;
  },
});
const page = computed({
  get: () => activeList.value.page,
  set: (value) => { activeList.value.page = value; },
});
const { updating, completed, updateResource, followUpdate } = inject(resourceUpdatesKey);
watch(completed, reload);
const tabs = [{ id: 'templates', name: '模板' }, { id: 'rulesets', name: '规则集' }];
const detailsEntry = ref(null);
const templatePageSize = 8;
const entries = computed(() => templateCatalog(library.value, props.picker ? props.currentTemplateId : null));
const filteredTemplates = computed(() => searchTemplates(entries.value, lists.templates.search));
const pagedTemplates = computed(() => filteredTemplates.value.slice((lists.templates.page - 1) * templatePageSize, lists.templates.page * templatePageSize));
function libraryAction(command) {
  if (command === 'create') editor.value.open(null);
  else if (command === 'notices') showNotices();
}
function setUsage(id) {
  const names = library.value.templates.filter(template => template.ruleSetIds.includes(id)).map(template => template.name);
  return names.length ? `用于 ${names.length} 个模板` : '未被模板使用';
}
const filteredSets = computed(
  () =>
    library.value?.ruleSets.filter((set) =>
      set.name.toLowerCase().includes(lists.rulesets.search.trim().toLowerCase()),
    ) || [],
);
const pagedSets = computed(() =>
  filteredSets.value.slice((lists.rulesets.page - 1) * 15, lists.rulesets.page * 15),
);
watch(() => filteredTemplates.value.length, count => {
  lists.templates.page = Math.min(lists.templates.page, Math.max(1, Math.ceil(count / templatePageSize)));
});
watch(() => filteredSets.value.length, count => {
  lists.rulesets.page = Math.min(lists.rulesets.page, Math.max(1, Math.ceil(count / 15)));
});
async function showImportedTemplate(id) {
  await reload();
  if (!filteredTemplates.value.some(entry => entry.local.id === id)) lists.templates.search = "";
  const index = filteredTemplates.value.findIndex(entry => entry.local.id === id);
  if (index >= 0) lists.templates.page = Math.floor(index / templatePageSize) + 1;
}

let libraryRequest = 0;
async function reload() {
  const request = ++libraryRequest;
  loading.value = true;
  try {
    const { data } = await api.library();
    if (request !== libraryRequest) return;
    library.value = data;
    for (const job of library.value.updates || []) {
      if (job.status === 'running') followUpdate(job.id, job.resourceId);
    }
    emit("changed");
  } catch (error) {
    if (request === libraryRequest) ElMessage.error(error.message);
  } finally {
    if (request === libraryRequest) loading.value = false;
  }
}
async function copyResource(kind, id) {
  try {
    await api.copyLibraryResource(kind, id);
    await reload();
    ElMessage.success("已创建副本");
  } catch (error) {
    ElMessage.error(error.message);
  }
}
async function remove(kind, value) {
  try {
    await ElMessageBox.confirm(
      `删除“${value.name}”？正在被引用的资源不能删除。`,
      "删除资源",
      { confirmButtonText: "删除", cancelButtonText: "取消", type: "warning" },
    );
  } catch {
    return;
  }
  try {
    await api.deleteLibraryResource(kind, value.id);
    await reload();
  } catch (error) {
    ElMessage.error(error.message);
  }
}
async function ruleSetSaved({ id, attach }) {
  await reload();
  if (attach) editor.value?.attachRuleSet(id);
  ElMessage.success("规则集已保存");
}
async function exportTemplate(template) {
  try {
    const data = (await api.exportTemplate(template.id)).data;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ schema: 1, ...data }, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = template.name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    ElMessage.error(error.message);
  }
}
async function showNotices() {
  try {
    const data = (await api.libraryNotices()).data;
    emit("preview", {
      title: "规则来源与许可",
      content: [
        data.readme,
        ...data.licenses.map((license) => license.file + "\n" + license.text),
      ].join("\n\n"),
      extension: "txt",
    });
  } catch (error) {
    ElMessage.error(error.message);
  }
}
function finishContextEdit() {
  if (props.editTemplateId) emit("edit-close");
}
onMounted(async () => {
  await reload();
  if (props.editTemplateId && !(await editor.value?.open(props.editTemplateId)))
    finishContextEdit();
});
</script>

<template>
    <el-dialog v-model="installOpen" title="安装 Agent" width="600px" @closed="$emit('closed')">
      <template v-if="activeInstall">
        <div class="agent-install-heading">
          <strong>{{ activeInstall.name }}</strong>
          <el-tag :type="installed ? 'success' : 'info'" effect="plain">{{ installed ? '已上线' : '等待连接' }}</el-tag>
        </div>
        <template v-if="!installed">
          <el-form label-position="top">
            <el-form-item label="设备系统">
              <el-select v-model="platform" aria-label="设备系统">
                <el-option v-for="item in platforms" :key="item.id" :label="item.label" :value="item.id" />
              </el-select>
            </el-form-item>
          </el-form>
          <p>在目标设备的 {{ instructions[platform] }} 运行这条命令。安装完成后，此处会显示上线。</p>
          <el-input :model-value="command" readonly type="textarea" :rows="4" aria-label="Agent 安装命令" />
        </template>
        <p v-else>回到订阅的节点页即可使用这台 Agent 测速。</p>
      </template>
      <template #footer>
        <el-button @click="installOpen = false">关闭</el-button>
        <el-button v-if="!installed" type="primary" :disabled="!command" @click="copyCommand">复制安装命令</el-button>
      </template>
    </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';

const props = defineProps({ activeInstall: Object, installed: Boolean });
const installOpen = defineModel({ type: Boolean, required: true });
defineEmits(['closed']);

const platforms = [
  { id: 'windows', label: 'Windows' },
  { id: 'darwin', label: 'macOS' },
  { id: 'linux', label: 'Linux' },
  { id: 'openwrt', label: 'OpenWrt' },
];
const instructions = { windows: 'PowerShell', darwin: '终端', linux: '终端', openwrt: 'SSH 终端' };
const browserPlatform = navigator.userAgentData?.platform || navigator.platform;
const platform = ref(/Win/i.test(browserPlatform) ? 'windows' : /Mac/i.test(browserPlatform) ? 'darwin' : 'linux');
const command = computed(() => {
  if (!props.activeInstall) return '';
  const { installer, ticket } = props.activeInstall;
  const server = window.location.origin;
  const source = new URL(installer, server).href;
  const mirror = installer.startsWith('/');
  if (platform.value === 'windows') {
    const assets = mirror ? ` -Assets '${source}'` : '';
    return `$smAgentInstall = [IO.Path]::GetTempFileName(); try { Invoke-WebRequest -UseBasicParsing '${source}/install.ps1' -OutFile $smAgentInstall; & ([scriptblock]::Create([IO.File]::ReadAllText($smAgentInstall))) -Server '${server}'${assets} -Token '${ticket}' } finally { Remove-Item -LiteralPath $smAgentInstall -Force }`;
  }
  const fetch = platform.value === 'openwrt' ? 'wget -qO' : 'curl -fsSL -o';
  const assets = mirror ? ` --assets '${source}'` : '';
  return `(sm_agent_install=$(mktemp) && trap 'rm -f "$sm_agent_install"' EXIT && ${fetch} "$sm_agent_install" '${source}/install.sh' && sh "$sm_agent_install" --server '${server}'${assets} --token '${ticket}')`;
});
async function copyCommand() {
  try {
    await navigator.clipboard.writeText(command.value);
    ElMessage.success('安装命令已复制');
  } catch {
    ElMessage.info('可以在文本框中选中并复制命令。');
  }
}

</script>

<style scoped>
.agent-install-heading { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
.agent-install-heading strong { overflow-wrap: anywhere; }
</style>

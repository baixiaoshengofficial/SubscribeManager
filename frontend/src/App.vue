<template>
  <div class="app-root">
    <a href="#app-main" class="skip-link" @click.prevent="focusMain">跳到主要内容</a>
    <el-container class="app-container">
      <el-header class="app-header">
        <div class="header-inner">
          <div class="brand">
            <img class="brand-icon" :src="brandMark" width="36" height="36" alt="" />
            <span class="brand-text">{{ t("navbar.brand") }}</span>
          </div>

          <div class="header-utilities">
            <el-dropdown @command="onLangChange" trigger="click">
              <el-button class="util-btn" :aria-label="currentLangLabel">
                <el-icon aria-hidden="true"><ChatDotRound /></el-icon>
                <span class="util-label">{{ currentLangLabel }}</span>
                <el-icon class="caret" aria-hidden="true"><ArrowDown /></el-icon>
              </el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item
                    v-for="item in availableLocales"
                    :key="item.value"
                    :command="item.value"
                    :disabled="item.value === locale"
                    >{{ item.label }}</el-dropdown-item
                  >
                </el-dropdown-menu>
              </template>
            </el-dropdown>

            <el-button
              class="util-btn theme-toggle"
              @click="toggleTheme"
              :aria-label="
                theme === 'dark' ? t('theme.to_light') : t('theme.to_dark')
              "
              :title="
                theme === 'dark' ? t('theme.to_light') : t('theme.to_dark')
              "
            >
              <el-icon aria-hidden="true"
                ><Sunny v-if="theme === 'dark'" /><Moon v-else
              /></el-icon>
              <span class="util-label">{{
                theme === "dark" ? t("theme.to_light") : t("theme.to_dark")
              }}</span>
            </el-button>

            <a
              class="util-btn github-link"
              href="https://github.com/baixiaoshengofficial/SubscribeManager"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              title="GitHub"
            >
              <svg
                class="utility-icon"
                viewBox="0 0 16 16"
                aria-hidden="true"
                focusable="false"
                fill="currentColor"
              >
                <path
                  d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"
                />
              </svg>
              <span class="util-label">GitHub</span>
            </a>

            <el-button
              v-if="authed"
              class="util-btn util-btn-danger"
              type="danger"
              :title="t('navbar.logout')"
              :aria-label="t('navbar.logout')"
              @click="logout"
            >
              <el-icon aria-hidden="true"><SwitchButton /></el-icon>
              <span class="util-label">{{ t("navbar.logout") }}</span>
            </el-button>
          </div>
        </div>
      </el-header>

      <el-main id="app-main" class="app-main" tabindex="-1">
        <div
          v-if="checking"
          class="auth-loading"
          v-loading="true"
          :element-loading-text="t('common.loading')"
        ></div>
        <template v-else-if="!authed">
          <LoginView @success="onLoggedIn" />
        </template>
        <template v-else>
          <WorkspaceView ref="workspaceRef" />
        </template>
      </el-main>
    </el-container>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ElMessage } from "element-plus";
import { sessionApi as api } from "./api/session";
import { availableLocales, setLocale } from "./i18n";
import { theme, toggleTheme } from "./composables/useTheme";
import brandMark from "./assets/brand-mark.png";
import {
  ArrowDown,
  ChatDotRound,
  Moon,
  Sunny,
  SwitchButton,
} from "@element-plus/icons-vue";
import LoginView from "./views/LoginView.vue";
const WorkspaceView = defineAsyncComponent(
  () => import("./views/WorkspaceView.vue"),
);

const { t, locale } = useI18n();
const authed = ref(false);
const workspaceRef = ref(null);
const checking = ref(true);

const currentLangLabel = computed(
  () =>
    availableLocales.find((l) => l.value === locale.value)?.label || "简体中文",
);

function onLangChange(value) {
  setLocale(value);
}
function focusMain() {
  document.getElementById("app-main")?.focus();
}

function onLoggedIn() {
  authed.value = true;
}

async function logout() {
  try {
    await workspaceRef.value?.flushSettings();
    await api.logout();
    authed.value = false;
    ElMessage.success(t("logout_sucess"));
  } catch {
    ElMessage.warning(t("logout_failed"));
  }
}

onMounted(async () => {
  try {
    await api.me();
    authed.value = true;
  } catch {
    authed.value = false;
  } finally {
    checking.value = false;
  }
});
</script>

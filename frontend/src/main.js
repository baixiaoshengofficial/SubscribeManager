import { createApp } from "vue";
import { installElementPlus } from "./plugins/elementPlus";
import "element-plus/dist/index.css";
import "element-plus/theme-chalk/dark/css-vars.css";
import App from "./App.vue";
import i18n from "./i18n";
import "./styles.css";
import "./mobile.css";

const app = createApp(App);

installElementPlus(app);
app.use(i18n);
app.mount("#app");

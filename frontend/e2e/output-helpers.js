import { expect } from "@playwright/test";
import { createRequire } from "node:module";
const formats = createRequire(import.meta.url)("../../config/output-formats.json");
const names = Object.fromEntries(formats.formats.filter(item => item.scope !== "legacy-conversion").map(item => [item.key, item.name]));
export const outputFormats = Object.keys(names);
export async function selectFormat(page, dialog, key) {
  await dialog.locator(".el-select").filter({ has: page.getByRole("combobox", { name: "订阅类型", exact: true }) }).click();
  await page.getByRole("option", { name: key === "auto" ? "自动识别（推荐）" : names[key], exact: true }).click();
}
export async function openExport(page, key) {
  await page.getByRole("button", { name: "导出链接", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "导出链接", exact: true });
  await expect(dialog).toBeVisible();
  if (key) await selectFormat(page, dialog, key);
  return dialog;
}
export async function openPreview(page, key) {
  await page.getByRole("button", { name: "预览配置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "预览配置", exact: true });
  await expect(dialog).toBeVisible();
  if (key) await selectFormat(page, dialog, key);
  return dialog;
}
export async function closeOutput(dialog) {
  await dialog.locator(".el-dialog__headerbtn").click();
  await expect(dialog).not.toBeVisible();
}

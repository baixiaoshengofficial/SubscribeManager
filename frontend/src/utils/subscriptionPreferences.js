export function editablePreferences(subscription) {
  return {
    name: subscription.name || "",
  };
}

export function preferenceError(value) {
  if (typeof value?.name !== "string" || !value.name.trim() || value.name.trim().length > 80)
    return { field: "name", message: "请输入 1–80 个字符的订阅名称" };
  return null;
}

export function serializePreferences(value) {
  const invalid = preferenceError(value);
  if (invalid) {
    const error = new Error(invalid.message);
    error.code = "INVALID_PREFERENCES";
    throw error;
  }
  return {
    name: value.name.trim(),
  };
}

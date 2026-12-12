export async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  const text = await response.text();
  let payload;
  try { payload = text ? JSON.parse(text) : null; }
  catch { throw new Error(`服务器返回异常（HTTP ${response.status}），请稍后重试`); }

  if (!response.ok || payload?.success === false) {
    const message = payload?.message || payload?.error?.message || response.statusText || '请求失败';
    const error = new Error(message);
    error.code = payload?.error?.code || response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

export function jsonBody(data) {
  return data === undefined ? undefined : JSON.stringify(data);
}

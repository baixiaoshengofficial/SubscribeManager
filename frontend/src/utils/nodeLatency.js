import config from '../../../config/node-tests.json';

export const { methods: speedTests, batchSize } = config;
export const defaultBudget = config.downloadBudgets[0];
export const isSpeedOrder = by => speedTests.some(test => test.orderBy === by);

export const isDownloadTest = method => speedTests.some(test => test.method === method && test.streams);

export function latencyTone({ status, ms }) {
  if (status !== 'ok' || !Number.isFinite(ms) || ms > 300) return 'red';
  if (ms < 150) return 'green';
  if (ms <= 200) return 'yellow';
  return 'orange';
}

export function latencyText(result) {
  if (result.status === 'ok') {
    if (isDownloadTest(result.method)) {
      const speed = result.bytesPerSecond;
      return speed < 1_000_000 ? `${(speed / 1000).toFixed(1)} KB/s`
        : `${(speed / 1_000_000).toFixed(2)} MB/s`;
    }
    return `${result.ms} ms`;
  }
  return {
    timeout: '超时',
    unreachable: '连接失败',
    probe_failed: '测速站响应异常',
    unsupported: '此节点不支持',
    unavailable: 'ICMP 不可用',
    restricted: '地址不可检测',
    invalid: '节点地址无效',
  }[result.status] || '检测失败';
}

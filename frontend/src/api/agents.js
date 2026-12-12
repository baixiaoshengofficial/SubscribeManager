import { request, jsonBody } from './request';

export const agentsApi = {
  measureNodes: (path, data, signal) => request(`/api/subscriptions/${path}/workspace/node-latency`, { method: 'POST', body: jsonBody(data), signal }),
  agents: () => request('/api/agents'),
  createAgent: name => request('/api/agents', { method: 'POST', body: jsonBody({ name }) }),
  updateAgent: (id, name) => request(`/api/agents/${id}`, { method: 'PUT', body: jsonBody({ name }) }),
  pairAgent: id => request(`/api/agents/${id}/install`, { method: 'POST', body: '{}' }),
  removeAgent: id => request(`/api/agents/${id}`, { method: 'DELETE' }),
  latencyJob: (jobId, signal) => request(`/api/node-latency/jobs/${jobId}`, { signal }),
  latencyReadings: (path, testerId, signal) => request(`/api/subscriptions/${path}/workspace/node-latency?testerId=${encodeURIComponent(testerId)}`, { signal }),
};

import { request, jsonBody } from './request';

export const workspaceApi = {
  testWebsite: (path, data) => request(`/api/subscriptions/${path}/workspace/test-website`, { method: 'POST', body: jsonBody(data) }),
  batchWorkspaceNodes: (path, data) => request(`/api/subscriptions/${path}/workspace/nodes/batch`, { method: 'POST', body: jsonBody(data) }),
  previewOutput: (path, format, settings) => request(`/api/subscriptions/${path}/workspace/output/${format}`, { method: 'POST', body: jsonBody({ settings }) }),
  checkOutput: (path, format) => request(`/api/subscriptions/${path}/workspace/output/${format}`, { method: 'POST', body: jsonBody({ checkOnly: true }) }),
  workspace: (path) => request(`/api/subscriptions/${path}/workspace`),
  saveWorkspace: (path, data) => request(`/api/subscriptions/${path}/workspace`, { method: 'PUT', body: jsonBody(data) }),
  createGroup: (path, name) => request(`/api/subscriptions/${path}/groups`, { method: 'POST', body: jsonBody({ name }) }),
  updateGroup: (path, id, data) => request(`/api/subscriptions/${path}/groups/${id}`, { method: 'PUT', body: jsonBody(data) }),
  deleteGroup: (path, id) => request(`/api/subscriptions/${path}/groups/${id}`, { method: 'DELETE' }),
  saveLayout: (path, data) => request(`/api/subscriptions/${path}/layout`, { method: 'PUT', body: jsonBody(data) }),
  sortNodes: (path, data) => request(`/api/subscriptions/${path}/workspace/node-order`, { method: 'PUT', body: jsonBody(data) }),
  addWorkspaceNode: (path, data) => request(`/api/subscriptions/${path}/workspace/nodes`, { method: 'POST', body: jsonBody(data) }),
  editWorkspaceNode: (path, id, data) => request(`/api/subscriptions/${path}/workspace/nodes/${id}`, { method: 'PUT', body: jsonBody(data) }),
  importWorkspaceNodes: (path, data) => request(`/api/subscriptions/${path}/workspace/import`, { method: 'POST', body: jsonBody(data) }),
  updateNodeSource: (path, id, data) => request(`/api/subscriptions/${path}/workspace/sources/${id}/update`, { method: 'POST', body: jsonBody(data) }),
  restoreSourceNodes: (path, id) => request(`/api/subscriptions/${path}/workspace/sources/${id}/restore`, { method: 'POST', body: '{}' }),
  removeNodeSource: (path, id) => request(`/api/subscriptions/${path}/workspace/sources/${id}`, { method: 'DELETE' }),
  deleteNode: (path, id) => request(`/api/subscriptions/${path}/nodes/${id}`, { method: 'DELETE' }),
  toggleNode: (path, id, enabled) => request(`/api/subscriptions/${path}/nodes/${id}`, { method: 'PATCH', body: jsonBody({ enabled }) }),
};

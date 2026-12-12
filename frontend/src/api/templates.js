import { request, jsonBody } from './request';

export const templatesApi = {
  previewTemplateGroup: (data) => request('/api/template-library/preview-group', { method: 'POST', body: jsonBody(data) }),
  library: () => request('/api/template-library'),
  startResourceUpdate: (kind, id, revision) => request(`/api/template-library/${kind}/${id}/update`, { method: 'POST', body: jsonBody({ revision }) }),
  resourceUpdate: (id, signal) => request(`/api/template-library/updates/${id}`, { signal }),
  libraryNotices: () => request('/api/template-library/notices'),
  libraryResource: (kind, id) => request(`/api/template-library/${kind}/${id}`),
  saveLibraryResource: (kind, id, data) => request(`/api/template-library/${kind}${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: jsonBody(data) }),
  copyLibraryResource: (kind, id) => request(`/api/template-library/${kind}/${id}/copy`, { method: 'POST', body: '{}' }),
  deleteLibraryResource: (kind, id) => request(`/api/template-library/${kind}/${id}`, { method: 'DELETE' }),
  exportTemplate: (id) => request(`/api/template-library/templates/${id}/export`),
  startTemplateImport: (data) => request('/api/template-library/imports', { method: 'POST', body: jsonBody(data) }),
  templateImports: () => request('/api/template-library/imports'),
  templateImport: (id) => request(`/api/template-library/imports/${id}`),
  retryTemplateImport: (id) => request(`/api/template-library/imports/${id}/retry`, { method: 'POST', body: '{}' }),
  commitTemplateImport: (id) => request(`/api/template-library/imports/${id}/commit`, { method: 'POST', body: '{}' }),
};

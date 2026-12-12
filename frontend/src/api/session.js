import { request, jsonBody } from './request';

export const sessionApi = {
  login: (data) => request('/api/auth/login', { method: 'POST', body: jsonBody(data) }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  me: () => request('/api/auth/me'),
};

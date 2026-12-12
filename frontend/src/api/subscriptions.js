import { request, jsonBody } from './request';

export const subscriptionsApi = {
  subscriptions: () => request('/api/subscriptions'),
  createSubscription: (data) => request('/api/subscriptions', { method: 'POST', body: jsonBody(data) }),
  deleteSubscription: (path) => request(`/api/subscriptions/${path}`, { method: 'DELETE' }),
};

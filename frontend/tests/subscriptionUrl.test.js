import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getSubscriptionOrigin, getSubscriptionUrl } from '../src/utils/subscriptionUrl.js';

describe('subscriptionUrl', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('always uses window.location.origin', () => {
    expect(getSubscriptionOrigin()).toBe(window.location.origin);
  });

  it.each([['universal', ''], ['auto', '/auto'], ['mihomo', '/mihomo']])('builds the %s export URL', (format, suffix) => {
    expect(getSubscriptionUrl('prosubscribe', format)).toBe(window.location.origin + '/prosubscribe' + suffix);
  });

  it('joins a path onto the origin', () => {
    expect(getSubscriptionUrl('prosubscribe')).toBe(`${window.location.origin}/prosubscribe`);
    expect(getSubscriptionUrl('/prosubscribe/clash')).toBe(`${window.location.origin}/prosubscribe/clash`);
  });
});

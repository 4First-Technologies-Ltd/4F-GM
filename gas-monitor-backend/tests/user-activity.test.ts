import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));

import { ACTIVITY_RULES, describe as describeEntry, matchRule, USER_ACTIONS } from '../src/lib/userActivity';
import { scrub } from '../src/lib/signInErrors';

const run = (method: string, path: string, body: unknown = {}, result: unknown = {}) => {
  const hit = matchRule(method, path);
  return hit ? describeEntry(hit.rule, hit.params, body, result) : null;
};

describe('user activity rules', () => {
  it('records a vendor accepting an order, with the order id', () => {
    const e = run('POST', '/api/vendor/orders/0f3a9c2e-1111-2222-3333-444455556666/accept');
    expect(e).toMatchObject({ action: 'ORDER_ACCEPTED', role: 'VENDOR', resource: 'order', resourceId: '0f3a9c2e-1111-2222-3333-444455556666' });
    expect(e!.summary).toBe('Accepted order #0f3a9c2e');
  });

  it('tells a rider pickup from a delivery and never writes the PIN', () => {
    const picked = run('PATCH', '/api/rider/orders/abc12345/', { status: 'OUT_FOR_DELIVERY' });
    expect(picked).toMatchObject({ action: 'ORDER_PICKED_UP', role: 'RIDER' });
    const delivered = run('PATCH', '/api/rider/orders/abc12345', { status: 'DELIVERED', pin: '4821' });
    expect(delivered!.action).toBe('ORDER_DELIVERED');
    expect(JSON.stringify(delivered)).not.toContain('4821');
  });

  it('lists changed profile fields without their values, and drops secret fields', () => {
    const e = run('PATCH', '/api/auth/me', { name: 'Ada Obi', phone: '08030000000', password: 'hunter2' });
    expect(e!.summary).toBe('Updated their profile: name, phone');
    expect(JSON.stringify(e)).not.toMatch(/Ada Obi|0803|hunter2/);
  });

  it('records a failed password sign-in and a successful one differently', () => {
    expect(run('POST', '/api/auth/login', { email: 'a@b.c', password: 'x' }, { error: 'Invalid email or password' })).toMatchObject({
      action: 'SIGN_IN_FAILED',
      summary: 'Sign-in failed: wrong password'
    });
    expect(run('POST', '/api/auth/login', {}, { accessToken: 't', user: { id: 'u' } })!.action).toBe('SIGNED_IN');
  });

  it('records Google sign-up versus sign-in', () => {
    expect(run('POST', '/api/auth/google', {}, { isNewAccount: true })).toMatchObject({ action: 'SIGNED_UP', summary: 'Created an account with Google' });
    expect(run('POST', '/api/auth/apple', {}, { isNewAccount: false })).toMatchObject({ action: 'SIGNED_IN', summary: 'Signed in with Apple' });
  });

  it('does not record admin routes, reads or unknown paths', () => {
    expect(matchRule('POST', '/api/admin/vendors/x/approve')).toBeNull();
    expect(matchRule('GET', '/api/vendor/orders')).toBeNull();
    expect(matchRule('POST', '/api/orders/abc/messages')).toBeNull();
  });

  it('names every action a rule can produce in USER_ACTIONS (the admin filter)', () => {
    const fixed = ACTIVITY_RULES.map((r) => r.action).filter((a): a is string => typeof a === 'string');
    for (const a of fixed) expect(USER_ACTIONS).toContain(a);
    const svc = ['accept', 'decline', 'start', 'cancel', 'complete'].map((x) => run('POST', `/api/vendor/services/requests/r1/${x}`)!.action);
    for (const a of svc) expect(USER_ACTIONS).toContain(a);
  });
});

describe('sign-in error scrubbing', () => {
  it('removes anything shaped like a token and caps the length', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    expect(scrub(`bad token ${jwt} here`, 200)).toBe('bad token [token removed] here');
    expect(scrub('x'.repeat(50), 10)).toHaveLength(10);
    expect(scrub('   ', 10)).toBeNull();
  });
});

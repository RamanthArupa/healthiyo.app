import test from 'node:test';
import assert from 'node:assert/strict';
import { requireAdmin } from './admin';

function mockRes(userId?: string, isAnonymous?: boolean) {
  const res: Record<string, unknown> = { locals: {}, statusCode: 0, headers: {} as Record<string, string>, body: null, calls: [] as string[] };
  res.locals = { userId, isAnonymous };
  res.setHeader = (name: string, value: string) => {
    (res.headers as Record<string, string>)[name] = value;
  };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body: unknown) => {
    res.body = body;
    (res.calls as string[]).push('json');
    return res;
  };
  return res;
}

test('requireAdmin returns 403 for a normal user and an anonymous user', async () => {
  // Without a service-role admin client configured, no role can be verified -> 403.
  for (const [label, userId, isAnonymous] of [
    ['anonymous user', 'guest-1', true],
    ['normal user', 'user-1', false],
    ['no user', undefined, false],
  ] as [string, string | undefined, boolean | undefined][]) {
    const res = mockRes(userId, isAnonymous);
    let nexted = false;
    await requireAdmin({ path: '/api/admin/dashboard' } as never, res as never, () => {
      nexted = true;
    });
    assert.equal(res.statusCode, 403, `${label} gets 403`);
    assert.deepEqual(res.body, { error: 'Admin access required' }, `${label} denied`);
    assert.equal(nexted, false, `${label} never reaches the handler`);
  }
});

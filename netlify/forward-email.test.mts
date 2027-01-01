import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import forward from './functions/forward-email.mts';

const SECRET = Buffer.from('a secret for the tests').toString('base64');
const event = (type = 'email.received') => JSON.stringify({ type, data: { email_id: 'abc' } });
const call = (body: string, { secret = SECRET, age = 0, sentBody = body } = {}) => {
  const time = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac('sha256', Buffer.from(secret, 'base64')).update(`id1.${time}.${body}`).digest('base64');
  return forward(new Request('https://x.test/', { method: 'POST', body: sentBody, headers: { 'svix-id': 'id1', 'svix-timestamp': time, 'svix-signature': `v1,AAAA v1,${signature}` } }));
};
const mail = { from: 'Ana Ruiz <ana@example.com>', to: ['hello@code-jorge.com'], subject: 'Hi', reply_to: null as string[] | null, html: '<p>Hello</p>', text: 'Hello' };
let files: unknown[] = [];
let calls: { url: string; init?: RequestInit }[] = [];
const sent = () => calls.filter((c) => c.url.endsWith('/emails')).map((c) => JSON.parse(String(c.init!.body)));

beforeEach(() => {
  files = [];
  calls = [];
  mail.reply_to = null;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Response.json(url.includes('/attachments') ? { data: files } : url.includes('/receiving/') ? mail : { id: 'sent' });
  }) as typeof fetch;
  Object.assign(process.env, { RESEND_WEBHOOK_SECRET: `whsec_${SECRET}`, RESEND_INBOUND_KEY: 'key', FORWARD_TO: 'me@inbox.test' });
});

describe('forwarding email', () => {
  it('sends it on, so that a reply goes to whoever wrote', async () => {
    assert.equal((await call(event())).status, 200);
    assert.equal(sent().length, 1);
    const { from, to, reply_to, subject, html } = sent()[0];
    assert.deepEqual({ from, to, reply_to, subject }, { from: '"Ana Ruiz" <hello@code-jorge.com>', to: ['me@inbox.test'], reply_to: ['Ana Ruiz <ana@example.com>'], subject: 'Hi' });
    assert.ok(html.includes('From Ana Ruiz &lt;ana@example.com&gt; to hello@code-jorge.com'));
  });
  it('keeps the address the sender wants replies at, and the attachments', async () => {
    mail.reply_to = ['team@example.com'];
    files = [{ filename: 'a.png', content_type: 'image/png', content_id: '<pic>', download_url: 'https://files.test/a' }];
    await call(event());
    assert.deepEqual(sent()[0].reply_to, ['team@example.com']);
    assert.deepEqual(sent()[0].attachments, [{ filename: 'a.png', path: 'https://files.test/a', content_type: 'image/png', content_id: 'pic' }]);
  });
  it('takes calls from Resend only', async () => {
    assert.equal((await call(event(), { secret: Buffer.from('another').toString('base64') })).status, 401);
    assert.equal((await call(event(), { sentBody: event().replace('abc', 'abd') })).status, 401);
    assert.equal((await call(event(), { age: 600 })).status, 401);
    assert.equal((await forward(new Request('https://x.test/', { method: 'POST', body: event() }))).status, 401);
    assert.equal(calls.length, 0);
  });
  it('ignores other events, and never forwards to its own domain', async () => {
    assert.equal((await call(event('email.sent'))).status, 200);
    process.env.FORWARD_TO = 'hello@code-jorge.com';
    assert.equal((await call(event())).status, 500);
    assert.equal(calls.length, 0);
  });
});

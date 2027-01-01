import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { forwardNew } from './lib/forward.mts';

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const listed = (id: string, hours = 1, to = 'hello@code-jorge.com') => ({ id, created_at: ago(hours), to: [to], cc: null, bcc: null, received_for: [to] });
const mail = { from: 'Ana Ruiz <ana@example.com>', to: ['hello@code-jorge.com'], subject: 'Hi', reply_to: null as string[] | null, html: '<p>Hello</p>', text: 'Hello' };
let pages: unknown[][] = [];
let files: unknown[] = [];
let answer = () => Response.json({ id: 'sent' });
let sent: { body: any; key: string }[] = [];
let done = new Map<string, string>();
const run = (to = 'me@inbox.test') => forwardNew({ key: 'key', to, done: { get: async (id) => done.get(id) ?? null, set: async (id, v) => done.set(id, v) } });

beforeEach(() => {
  pages = [[listed('a')]];
  files = [];
  sent = [];
  done = new Map();
  mail.reply_to = null;
  answer = () => Response.json({ id: 'sent' });
  console.error = () => {};
  globalThis.fetch = (async (address: string, init: RequestInit) => {
    const url = new URL(address);
    if (url.pathname === '/emails') {
      sent.push({ body: JSON.parse(String(init.body)), key: (init.headers as Record<string, string>)['Idempotency-Key'] });
      return answer();
    }
    if (url.pathname.endsWith('/attachments')) return Response.json({ data: files });
    if (url.pathname !== '/emails/receiving') return Response.json(mail);
    const i = url.searchParams.has('after') ? pages.findIndex((p) => (p.at(-1) as { id: string }).id === url.searchParams.get('after')) + 1 : 0;
    return Response.json({ data: pages[i], has_more: i < pages.length - 1 });
  }) as typeof fetch;
});

describe('forwarding email', () => {
  it('sends it on, so that a reply goes to whoever wrote', async () => {
    assert.deepEqual(await run(), { received: 1, ours: 1, sent: 1, failed: 0 });
    const { from, to, reply_to, subject, html } = sent[0].body;
    assert.deepEqual({ from, to, reply_to, subject }, { from: '"Ana Ruiz" <hello@code-jorge.com>', to: ['me@inbox.test'], reply_to: ['Ana Ruiz <ana@example.com>'], subject: 'Hi' });
    assert.ok(html.includes('From Ana Ruiz &lt;ana@example.com&gt; to hello@code-jorge.com'));
  });
  it('keeps the address the sender wants replies at, and the attachments', async () => {
    mail.reply_to = ['team@example.com'];
    files = [{ filename: 'a.png', content_type: 'image/png', content_id: '<pic>', download_url: 'https://files.test/a' }];
    await run();
    assert.deepEqual(sent[0].body.reply_to, ['team@example.com']);
    assert.deepEqual(sent[0].body.attachments, [{ filename: 'a.png', path: 'https://files.test/a', content_type: 'image/png', content_id: 'pic' }]);
  });
  it('sends each one once, the oldest first', async () => {
    pages = [[listed('c', 1), listed('b', 2)], [listed('a', 3)]];
    assert.deepEqual(await run(), { received: 3, ours: 3, sent: 3, failed: 0 });
    assert.deepEqual(sent.map((s) => s.key), ['forward-a', 'forward-b', 'forward-c']);
    assert.deepEqual(await run(), { received: 3, ours: 3, sent: 0, failed: 0 });
  });
  it('leaves alone what is for other domains or over a week old', async () => {
    pages = [[listed('x', 1, 'me@other.test'), listed('y', 1, 'me@notcode-jorge.com'), listed('z', 200)]];
    assert.deepEqual(await run(), { received: 3, ours: 0, sent: 0, failed: 0 });
  });
  it('tries again the next time if sending fails, but not if it had been sent', async () => {
    answer = () => new Response('{}', { status: 500 });
    assert.deepEqual(await run(), { received: 1, ours: 1, sent: 0, failed: 1 });
    answer = () => Response.json({ name: 'invalid_idempotent_request' }, { status: 409 });
    assert.deepEqual(await run(), { received: 1, ours: 1, sent: 1, failed: 0 });
    assert.deepEqual(await run(), { received: 1, ours: 1, sent: 0, failed: 0 });
  });
  it('never forwards to its own domain', async () => {
    await assert.rejects(run('hello@code-jorge.com'));
    assert.equal(sent.length, 0);
  });
});

/**
 * Passes on the email sent to any address at code-jorge.com (hello@code-jorge.com is the contact address of all
 * the apps). Resend receives it and calls this webhook, which sends a copy to a private inbox. Replying to the copy
 * answers whoever wrote: Resend's own forward() is not used because it leaves the original sender out.
 *
 * Environment (Netlify site settings):
 *   RESEND_WEBHOOK_SECRET  the signing secret of the webhook for `email.received` (whsec_...)
 *   RESEND_INBOUND_KEY     an API key with full access, needed to read received email
 *   FORWARD_TO             the private inbox
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.resend.com';
const DOMAIN = 'code-jorge.com';
const SENDER = `hello@${DOMAIN}`;
/** Seconds a signature stays good, so that an old call cannot be repeated. */
const TOLERANCE = 300;

type Received = {
  from: string;
  to: string[];
  subject: string | null;
  reply_to: string[] | null;
  html: string | null;
  text: string | null;
};
type Attachment = { filename?: string | null; content_type: string; content_id?: string | null; download_url: string };

/** Resend signs `id.timestamp.body`; the header can hold several signatures, as `v1,<base64>` separated by spaces. */
function signed(req: Request, body: string, secret: string) {
  const id = req.headers.get('svix-id'), time = req.headers.get('svix-timestamp'), given = req.headers.get('svix-signature');
  if (!id || !time || !given || !(Math.abs(Date.now() / 1000 - Number(time)) <= TOLERANCE)) return false;
  const expected = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${time}.${body}`).digest();
  return given.split(' ').some((s) => {
    const [version, signature = ''] = s.split(',');
    const bytes = Buffer.from(signature, 'base64');
    return version === 'v1' && bytes.length === expected.length && timingSafeEqual(bytes, expected);
  });
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const reply = (status: number, text: string) => new Response(text, { status });

export default async (req: Request) => {
  if (req.method !== 'POST') return reply(405, 'method');
  const secret = process.env.RESEND_WEBHOOK_SECRET, key = process.env.RESEND_INBOUND_KEY;
  const to = process.env.FORWARD_TO;
  // An inbox at the same domain would forward to itself for ever.
  if (!secret || !key || !to || to.toLowerCase().includes(`@${DOMAIN}`)) return reply(500, 'config');

  const body = await req.text();
  if (!signed(req, body, secret)) return reply(401, 'signature');
  const event = JSON.parse(body) as { type: string; data: { email_id: string } };
  if (event.type !== 'email.received') return reply(200, 'ignored');

  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const path = `${API}/emails/receiving/${encodeURIComponent(event.data.email_id)}`;
  // Pictures inside the text stay attachments (`cid`): Gmail does not show them as data.
  const [got, files] = await Promise.all([fetch(`${path}?html_format=cid`, { headers }), fetch(`${path}/attachments?limit=100`, { headers })]);
  if (!got.ok || !files.ok) {
    console.error('reading the email failed', got.status, files.status);
    return reply(502, 'read');
  }
  const mail = (await got.json()) as Received;
  const attachments = ((await files.json()) as { data: Attachment[] }).data;

  const name = mail.from.replace(/<[^>]*>/, '').replace(/["<>\r\n]/g, '').trim() || mail.from.replace(/[<>\s]/g, '');
  const note = `From ${mail.from} to ${mail.to.join(', ')}`;
  const sent = await fetch(`${API}/emails`, {
    method: 'POST',
    // If Resend calls twice about the same email, it is still sent on once.
    headers: { ...headers, 'Idempotency-Key': `forward-${event.data.email_id}` },
    body: JSON.stringify({
      from: `"${name.replace('@', ' at ')}" <${SENDER}>`,
      to: [to],
      reply_to: mail.reply_to?.length ? mail.reply_to : [mail.from],
      subject: mail.subject || '(no subject)',
      text: `${note}\n\n${mail.text ?? ''}`,
      ...(mail.html ? { html: `<p style="color:#777;font:13px sans-serif">${escape(note)}</p>${mail.html}` } : {}),
      ...(attachments.length
        ? { attachments: attachments.map((a) => ({ filename: a.filename || 'attachment', path: a.download_url, content_type: a.content_type, ...(a.content_id ? { content_id: a.content_id.replace(/^<|>$/g, '') } : {}) })) }
        : {}),
    }),
  });
  if (!sent.ok) {
    console.error('sending it on failed', sent.status);
    return reply(502, 'send');
  }
  return reply(200, 'sent');
};

export const config = { path: '/api/inbound-email' };

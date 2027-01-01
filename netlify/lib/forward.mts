/**
 * Passes on the email Resend received for code-jorge.com (hello@code-jorge.com is the contact address of all the
 * games) to a private inbox. Replying to the copy answers whoever wrote: Resend's own forward() is not used because it
 * leaves the original sender out.
 */
const API = 'https://api.resend.com';
const DOMAIN = 'code-jorge.com';
const SENDER = `hello@${DOMAIN}`;
/** One that could not be sent on is tried again every hour for this long. */
const DAYS = 7;
/** A scheduled function has 30 seconds; the rest wait for the next hour. */
const AT_ONCE = 10;

type Listed = { id: string; created_at: string; to: string[]; cc: string[] | null; bcc: string[] | null; received_for?: string[] | null };
type Received = { from: string; to: string[]; subject: string | null; reply_to: string[] | null; html: string | null; text: string | null };
type Attachment = { filename?: string | null; content_type: string; content_id?: string | null; download_url: string };
/** Remembers what has been sent on (Netlify Blobs). */
type Done = { get(id: string): Promise<unknown>; set(id: string, value: string): Promise<unknown> };

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function forwardNew({ key, to, done }: { key: string; to: string; done: Done }) {
  // An inbox at the same domain would forward to itself for ever.
  if (to.toLowerCase().includes(`@${DOMAIN}`)) throw new Error(`FORWARD_TO cannot be at ${DOMAIN}`);
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const read = async <T,>(path: string): Promise<T> => {
    const res = await fetch(`${API}/emails/receiving${path}`, { headers });
    if (!res.ok) throw new Error(`Resend answered ${res.status} when reading received email`);
    return (await res.json()) as T;
  };

  // Newest first, a page at a time, until they are too old. The account receives email for other domains too.
  const since = Date.now() - DAYS * 86_400_000;
  const old = (m: Listed) => Date.parse(m.created_at) < since;
  const ours = (m: Listed) => [m.to, m.cc, m.bcc, m.received_for].some((list) => list?.some((a) => a.toLowerCase().replace(/>$/, '').endsWith(`@${DOMAIN}`)));
  const found: Listed[] = [];
  let received = 0;
  for (let after = '', more = true; more; ) {
    const page = await read<{ data: Listed[]; has_more: boolean }>(`?limit=100${after && `&after=${encodeURIComponent(after)}`}`);
    received += page.data.length;
    found.push(...page.data.filter((m) => ours(m) && !old(m)));
    after = page.data.at(-1)?.id ?? '';
    more = page.has_more && !!after && !page.data.some(old);
  }

  let sent = 0, failed = 0;
  for (const { id } of found.reverse()) {
    if (sent + failed === AT_ONCE) break;
    if (await done.get(id)) continue;
    try {
      await forward(id);
      await done.set(id, new Date().toISOString());
      sent++;
    } catch (e) {
      console.error(e instanceof Error ? e.message : 'failed');
      failed++;
    }
  }
  return { received, ours: found.length, sent, failed };

  async function forward(id: string) {
    const path = `/${encodeURIComponent(id)}`;
    // Pictures inside the text stay attachments (`cid`): Gmail does not show them as data.
    const mail = await read<Received>(`${path}?html_format=cid`);
    const { data: attachments } = await read<{ data: Attachment[] }>(`${path}/attachments?limit=100`);
    const name = mail.from.replace(/<[^>]*>/, '').replace(/["<>\r\n]/g, '').trim() || mail.from.replace(/[<>\s]/g, '');
    const note = `From ${mail.from} to ${mail.to.join(', ')}`;
    const res = await fetch(`${API}/emails`, {
      method: 'POST',
      // In case it was sent but could not be remembered.
      headers: { ...headers, 'Idempotency-Key': `forward-${id}` },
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
    if (res.ok) return;
    // Sent before, with other download links for the attachments.
    if (res.status === 409 && ((await res.json()) as { name?: string }).name === 'invalid_idempotent_request') return;
    throw new Error(`Resend answered ${res.status} when sending an email on`);
  }
}

/** Whether the key's account has the domain and receives its email: what to look at when nothing arrives. */
export async function domainStatus(key: string) {
  const res = await fetch(`${API}/domains?limit=100`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) return `unknown (${res.status})`;
  const { data } = (await res.json()) as { data: { name: string; status: string; capabilities?: { receiving?: string } }[] };
  const domain = data.find((d) => d.name === DOMAIN);
  return domain ? `${domain.status}, receiving ${domain.capabilities?.receiving ?? 'unknown'}` : `not in this account (${data.length} others)`;
}

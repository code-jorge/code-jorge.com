/**
 * Every hour, passes on the email sent to code-jorge.com since the last time (lib/forward.mts). It asks Resend instead
 * of being called by it, so it needs no webhook. To run it at once: Netlify > Functions > forward-email > Run now.
 *
 * Environment (Netlify site settings):
 *   RESEND_INBOUND_KEY  a Resend API key with full access, needed to read received email
 *   FORWARD_TO          the private inbox
 */
import { getStore } from '@netlify/blobs';
import { domainStatus, forwardNew } from '../lib/forward.mts';

export default async () => {
  const { RESEND_INBOUND_KEY: key, FORWARD_TO: to } = process.env;
  if (!key || !to) throw new Error('RESEND_INBOUND_KEY and FORWARD_TO have to be set');
  const done = getStore({ name: 'forwarded-email', consistency: 'strong' });
  const { received, ours, sent, failed } = await forwardNew({ key, to, done });
  // Only numbers: the log never shows who writes.
  console.log(`forwarded ${sent}, failed ${failed}; Resend has ${received} recent, ${ours} for this domain`);
  if (!ours) console.log(`domain: ${await domainStatus(key)}`);
};

export const config = { schedule: '@hourly' };

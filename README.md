# code-jorge.com

The home page of code-jorge.com: one static page that shows Puzzle Rush, Pentadrop and Knightmania and links to their sites.
No build step: edit `web/index.html` and `web/site.css`.

- Logos and screens in `web/assets/` are copies from each app (`brand/icon-full.svg` and `web/assets/`).
- When Pentadrop or Knightmania goes public on Google Play, replace its "Coming soon" line with a link like Puzzle Rush's.

## Email

`hello@code-jorge.com` is the contact address of the three games. Resend receives everything sent to the domain, and every hour
`netlify/functions/forward-email.mts` sends a copy of what is new to a private inbox; replying to the copy answers the
sender. What has been sent on is remembered in Netlify Blobs. To check at once: Netlify > Functions > forward-email > Run now.

The Netlify site needs `RESEND_INBOUND_KEY` (a Resend API key with full access) and `FORWARD_TO` (the inbox).

Tests: `npm test` (Node 22.18 or later).

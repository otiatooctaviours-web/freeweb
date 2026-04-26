# Freeweb Landing Page

Standalone Cloudflare Pages landing page for the G&G Marketing free web redesign offer.

## Stack

- Static HTML, CSS, and vanilla JavaScript
- Cloudflare Pages Functions for form handling

## Form behavior

- Accepts only full `https://` website URLs
- Accepts screenshot uploads in `png`, `jpg`, or `webp`
- Sends submissions to `info@ggmarketing.co.ke`
- Enforces a maximum of 5 submissions

## Required Cloudflare configuration

Email delivery:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_EMAIL_API_TOKEN`
- `EMAIL_FROM`

Submission limit persistence, choose one:

- `SUBMISSIONS_DB` as a D1 binding
- `SUBMISSIONS_KV` as a KV binding

Without `SUBMISSIONS_DB` or `SUBMISSIONS_KV`, the submission counter falls back to in-memory storage and will not be reliable across deploys or cold starts.

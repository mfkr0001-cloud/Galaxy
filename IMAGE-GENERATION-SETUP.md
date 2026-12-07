# Galaxy image generation setup (Cloudflare Workers AI)

Galaxy uses Cloudflare Workers AI for image generation by default. The selected model is `@cf/black-forest-labs/flux-1-schnell`.

## Render environment variables

Add these variables to the Galaxy web service in Render → Environment:

- `IMAGE_PROVIDER=cloudflare`
- `CLOUDFLARE_ACCOUNT_ID` — the Account ID shown on the Cloudflare Workers AI page.
- `CLOUDFLARE_API_TOKEN` — a private API token with `Workers AI - Read` and `Workers AI - Edit` permissions.
- `CLOUDFLARE_IMAGE_MODEL=@cf/black-forest-labs/flux-1-schnell` (optional; this is the default).

Keep the API token only in Render Environment. Do not put it in GitHub, browser files, screenshots, or chat messages.

Cloudflare documents a free allocation of 10,000 Neurons per day for Workers AI. Requests above the free daily allocation are not processed on the Free plan; paid usage requires upgrading. The allowance resets daily at 00:00 UTC. This is a free allowance, not unlimited generation.

Official documentation:
- Model and API: https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/
- Free allocation and pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- REST API token setup: https://developers.cloudflare.com/workers-ai/get-started/rest-api/

After adding the variables, save the Environment settings and redeploy the Render service.

# DryRun Keep-Alive Worker

Standalone Cloudflare Worker that pings `GET https://dryrun-api.onrender.com/health` every 10 minutes from 02:00–19:50 UTC (07:30–01:20 IST) to keep the Render free-tier API warm.

Deploy once from this directory:

```bash
npx wrangler login && npx wrangler deploy
```

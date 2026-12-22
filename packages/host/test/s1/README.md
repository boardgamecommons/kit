# Spike S-1: the hostile suite on Cloudflare

`../sandbox.test.ts` runs this suite's isolation and parity halves on local workerd in CI. CPU, memory and subrequest
limits exist only on Cloudflare, so `limits()` needs a deployed copy. S-1 passes when `run.ts` exits 0.

You need a Workers Paid account (Dynamic Workers are not on the free plan). From this folder:

```sh
export PROBE_TOKEN=$(openssl rand -hex 32)
npx wrangler@4 deploy
printf %s "$PROBE_TOKEN" | npx wrangler@4 secret put PROBE_TOKEN
node run.ts https://bgc-s1-probe.<your subdomain>.workers.dev
npx wrangler@4 delete
```

Always run the last line. The probe runs whatever rules its token holder sends; it holds no data and has no bindings
to anything that does.

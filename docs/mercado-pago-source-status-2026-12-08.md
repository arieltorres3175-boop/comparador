# Mercado Pago source status — 2026-12-08

## Verified failure evidence

The latest official-source capture run is:
https://github.com/arieltorres3175-boop/comparador/actions/runs/48071482965

Job 147495179602 (batch 11) recorded:

- promociones.mercadopago.com.ar: dns.lookup returned ENOTFOUND.
- dns.resolve4 returned ENODATA.
- Google DNS-over-HTTPS and Cloudflare DNS-over-HTTPS returned no A answer (only the parent-zone SOA authority record).
- curl returned HTTP status 000 with Could not resolve host.
- The apex mercadopago.com.ar resolved, but the unrelated www.mercadopago.com.ar control request returned HTTP 403 from the AWS load balancer. This is not evidence that the promotions subdomain is usable.
- Capture result: 0 documents, 0 interpreted candidates, 1 failed source. No Mercado Pago promotion was verified.

This is not a transient DNS outage proven by the evidence. The configured promotions hostname had no published A/AAAA record at the time of the run. Retrying the same URL cannot repair a missing DNS record.

## Official alternatives and limitations

The official Mercado Pago web property is also indexed under https://www.mercadopago.com.ar/, including promotion/category pages. Search indexing confirms pages such as /promociones/categorias/otros/ and /c/promocionesqr, but those pages do not establish a supermarket-specific offer or complete legal terms. They must not be substituted as if they were a verified supermarket feed.

Retailer-specific legal pages already registered for Coto, Carrefour, Jumbo, Disco, Vea, DIA, ChangoMás and wholesalers remain independent sources. A benefit may only be associated with a chain when that chain's own official terms or a clearly retailer-specific Mercado Pago campaign names it.

## Safe handling

- The collector now classifies permanent no-record DNS outcomes separately from transient resolver errors.
- A permanent no-record result stops futile retries and reports the affected hostname explicitly.
- The source remains failed/unverified until an official, reachable Mercado Pago endpoint for supermarket promotions is established.
- No private API, login flow, CAPTCHA bypass, fabricated promotion, or assumed accumulation is used.
- Do not replace the dead hostname with a guessed URL. Verify the new URL and its supermarket category/terms before changing the registry.

## Remaining external blocker

The official promotions hostname must be confirmed by Mercado Pago or replaced with a currently reachable official endpoint whose supermarket filter and legal disclosures can be reproduced. The existing evidence does not identify a documented public API/feed.

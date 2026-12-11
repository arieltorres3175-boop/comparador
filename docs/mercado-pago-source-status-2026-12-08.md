# Mercado Pago and supermarket source status — 2026-12-08

## Executive result

The official-source registry and the six-batch workflow cover 56 configured source IDs. The latest coverage-validation workflow passed on commit `50097b4f7fa4ea71a346653586a1162b7b5dc5c0`, but that validates configuration and code, not complete website capture.

Manual inspection of the available evidence artifacts found:
- 47 source-level result reports across five batches.
- 455 captured documents in those reports.
- 5,547 interpreted text candidates and 88 legal-document references.
- 274 image assets, of which 231 had OCR output.
- 42 sources reported partial capture, 3 completed only their discovered crawl scope, and 2 failed in the available reports.
- The Jumbo batch has a partial ZIP with captured documents but no final source manifest/report yet. Its job was still in progress at the time of this audit. Therefore, the 9 source IDs in that batch are not yet included in the 47 source-level results above.

The reports explicitly say exhaustive site coverage is not demonstrated. Page, depth, time and OCR budgets were reached; some pages/documents could not be accessed or rendered. A completed discovered crawl scope does not prove that every promotion on a site was captured.

All interpreted candidates remain `pending_legal_verification` and `calculatorEligible: false`. None is approved for price calculation.

## Official promotion evidence found

### ChangoMás / Más Online — Mercado Pago

The retailer's captured official page/legal text states:
- 15% discount on Tuesdays in December 2026.
- Payment by scanning the QR code with the Mercado Pago app.
- No discount cap.
- In-person at HiperChangoMás, ChangoMás and MásGo; online at masonline.com.ar only when selecting online payment.
- The retailer funds the discount and applies it to the cash price.
- Not combinable with other current promotions or clearance products.
- Extensive exclusions include butcher/farm/chicken/prepared foods/sausages, listed cheese types, fruit and vegetables, eggs, cooking oils, flour, fluid milk, sugar, named beverage brands/categories, electronics, appliances, IT, phones, climate control, pharmacy medicines, autocenter services, batteries and tires.
- The captured legal text does not state a minimum purchase. Keep minimum as unknown; do not infer “no minimum”.

Evidence file: `changomas-online-offers-04-www-masonline-com-ar.html.txt` in artifact `16179269346`.

### Diarco — MODO (not Mercado Pago)

The official captured Diarco promotions page shows separate December 2026 weekend campaigns:
- 15% at a listed set of selected wholesale branches, paid in person by MODO QR or participating bank app; no cap and no minimum.
- A separate 20% campaign at a different selected branch list, with a $35,000 minimum and no cap.
- The captured legal text says these offers are not combinable with other offers, promotions, bank benefits or other wallet discounts; excludes wholesale prices and specified meat/sausage categories.
- These are MODO offers, not Mercado Pago. The two branch groups and minimum conditions must not be merged.

Evidence file: `diarco-official-promotions-01-www-diarco-com-ar.html.txt` in artifact `16182432666`.

### Naranja X benefit surfaced on the ChangoMás page

The captured page lists a Tuesday supermarket cashback promotion for November and December 2026, or until a total stock of 80,000 reimbursements is exhausted:
- Plan Inicial: 20%, cap $3,000 per week.
- Plan Turbo: 25%, cap $9,500 per week.
- Plan Épico: 30%, cap $12,000 per week.
- Eligible payment methods are Naranja X credit card or Naranja X Visa debit; reimbursement to the Naranja X account within 10 days.
- The terms refer to participating supermarket merchants; verify the merchant's participation and user's plan before applying.
- This is Naranja X, not Mercado Pago.

Evidence file: `changomas-online-offers-04-www-masonline-com-ar.html.txt` in artifact `16179269346`.

### Older Mercado Pago offers — do not mark current

The previously captured examples from Coto (November 27), MaxiConsumo (September) and Makro (December 4–5) are outside their stated validity dates as of December 8, 2026. They must not be offered as current without a fresh official legal capture.

## Confirmed failure of the configured central Mercado Pago host

Diagnostic run: https://github.com/arieltorres3175-boop/comparador/actions/runs/48071482965

Job 147495179602 recorded:
- `promociones.mercadopago.com.ar`: `dns.lookup` returned `ENOTFOUND`.
- `dns.resolve4` returned `ENODATA`.
- Google and Cloudflare DNS-over-HTTPS returned no A answer (only the parent-zone SOA authority record).
- `curl` returned HTTP 000 with “Could not resolve host”.
- The apex domain resolved, but the unrelated `www` control request returned HTTP 403; this does not establish that the configured promotions subdomain works.

Do not invent a replacement endpoint, bypass authentication/CAPTCHA, or treat the failed source as successfully captured. Retailer-published legal pages remain the primary evidence for retailer-specific benefits.

## Extraction quality and safeguards

The candidate extractor is deliberately conservative about activation, but the capture demonstrates substantial noise:
- General payment-method copy, QR references and generic bank content can produce candidates even when they are not discounts.
- Supervielle pages produce thousands of text fragments; Naranja X pages can include unrelated offers.
- OCR output is evidence to review, not legal verification.
- The 5,547 candidates are not 5,547 distinct promotions.

Before a candidate can enter the calculator, require complete official terms with merchant, geography/branch list, validity, days, discount or reimbursement mechanic, exact payment method, minimum, cap (or explicit no-cap clause), exclusions, channel and stacking rules. Unknown conditions remain unknown. Never infer accumulation, minimums, caps, merchant participation or product coverage.

## CI, capture and merge status

- On commit `50097b4f7fa4ea71a346653586a1162b7b5dc5c0`, the coverage workflow and collector tests passed.
- Android/Web MVP builds were still in progress at the time of the audit.
- The long-running push capture had completed five batch jobs, but the Jumbo batch was still installing PDF/OCR tools and had not produced its final report. Newer push runs were queued.
- PR #25 remains open and depends on PR #22 (`feat/persistent-shopping-profile`), which is still open/draft. Do not merge PR #25 independently into `main`.
- No production deployment or release was made.

## Next verification work

1. Finish the Jumbo batch and obtain its final manifest/source results.
2. Reduce false positives and split generic payment information from real promotion candidates.
3. Re-run the capture and build workflows on the final commit.
4. Review every candidate's complete official legal text before marking any promotion calculator-eligible.


## Addendum — Coto direct discount terms source

The source registry now also includes the exact official URL supplied for Coto's in-store and online discount terms: `https://www.coto.com.ar/terminos-descuentos` (`coto-discounts-terms`). It is scheduled separately from the general Coto legal catalogue (`coto-retailer-legal`) and the TCI card legal page (`coto-tci-legal`). The dedicated Mercado Pago coverage workflow schedules all three Coto legal sources in batch 1.

This is a source-registration change only. It does not mark any promotion verified or calculator-eligible. The next capture must produce a successful, current snapshot and complete legal evidence; dates, payment instrument, channel, minimum, cap, exclusions and stacking remain subject to legal review.

# Operación del recolector multifuente

## Punto de entrada único

Desde `promotions-collector/`:

- `npm run collect:official-sources`: recolector multifuente explícito.
- `npm run collect:legal`: alias compatible con el workflow programado que históricamente invocaba ese nombre; ahora ejecuta el mismo recolector multifuente real.
- `npm run collect:all`: alias explícito para una captura multifuente completa (sujeta a lotes y límites configurados).
- `npm run collect:carrefour`: recolector específico de Carrefour, no debe utilizarse como sustituto de la captura general.
- `npm test`: pruebas unitarias y de contrato.

## Aislamiento por fuente

El registro oficial contiene fuentes independientes por comercio, proveedor de pagos y banco. La ejecución puede limitarse mediante `SOURCE_IDS` o dividirse con `SOURCE_BATCH_INDEX` y `SOURCE_BATCH_SIZE`. Cada fuente genera `source-<id>-result.json`; el resumen `weekly-source-report.json` conserva estado, documentos, fallos, candidatos, OCR, auditoría semanal y límites alcanzados.

Un error HTTP, DNS, TLS, timeout, redirección no permitida, texto vacío, OCR incompleto o renderizado fallido debe conservarse como fallo/parcial de esa fuente. El reporte no puede declarar cobertura total del sitio: el estado `crawl_completed_discovered_scope` solo significa que se recorrieron los enlaces oficiales descubiertos dentro de los límites configurados.

## Mercado Pago

La fuente central del proveedor se mantiene como fuente complementaria y diagnóstico. La cobertura de descuentos aplicables a supermercados se obtiene principalmente de las páginas y legales oficiales de cada cadena. No se usa un endpoint interno no documentado, no se automatiza login ni se eluden CAPTCHA/WAF. Los beneficios personalizados que no tengan legal público verificable quedan no verificados.

## Interpretación y cálculo

Cada candidato conserva fuente, URL solicitada/final, hash, fecha observada, fragmento de evidencia y condiciones extraídas. La captura y la interpretación no habilitan descuentos. El cálculo requiere legal completo y vigente, cadena/alcance, canal, medio de pago, vigencia, mínimo, tope (o ausencia explícita), exclusiones, elegibilidad y regla expresa de acumulación. La acumulación desconocida nunca se trata como acumulable.

## Ejecución segura

La captura produce artefactos para revisión; no escribe promociones aprobadas en producción, no cambia secretos, no despliega y no publica releases. Revisar siempre cada resultado individual y el resumen, no solo el estado verde del workflow.

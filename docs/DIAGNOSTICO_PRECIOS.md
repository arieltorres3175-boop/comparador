# Diagnóstico de precios VTEX

## EAN 7790970000065 — Leche Gándara Entera

Consulta directa a los catálogos VTEX desde GitHub Actions el 29/11/2026:

| Cadena | Price | ListPrice | AvailableQuantity | IsAvailable |
|---|---:|---:|---:|---|
| Jumbo | 0,55 | 0,55 | 0 | false |
| Disco | 0,55 | 0,55 | 0 | false |
| Vea | 0,55 | 0,55 | 0 | false |

Los tres catálogos devolvieron el mismo EAN y enlaces de producto válidos. Sin embargo, el vendedor declara stock cero y disponibilidad falsa. Por eso, el importe de 0,55 no debe ofrecerse como precio de compra.

Carrefour, DIA, ChangoMás y Coto no devolvieron coincidencia exacta para este EAN en esa consulta.

## Decisión implementada

- No se multiplica ni divide el precio por 100 para intentar corregirlo.
- El Worker y el conector Flutter descartan vendedores con `IsAvailable=false` o `AvailableQuantity=0`.
- Si todos los vendedores están no disponibles, el producto no se presenta como una oferta comprable en esa cadena.
- El código fuente del Worker queda identificado como versión 0.2.5; la versión desplegada debe actualizarse antes de repetir la integración.

## Otro control de escala

En una muestra anterior del EAN 7790742335609, los campos `Price` eran valores normales (por ejemplo, Jumbo 3400, Disco 3500 y Vea 3290), mientras que algunos `ListPrice` aparecían cien veces mayores. Esto confirma que no es seguro aplicar una conversión global a todos los campos de precio. `Price` y `ListPrice` deben conservarse como campos independientes y verificarse con muestras reales.

## Regla para futuros diagnósticos

Antes de modificar el parser de importes, registrar por EAN y supermercado los datos crudos de cada vendedor: ID y nombre, `Price`, `ListPrice`, `AvailableQuantity`, `IsAvailable`, canal y URL del producto. Distinguir siempre:
- error de escala/formato del precio;
- vendedor sin stock;
- producto sin coincidencia exacta;
- catálogo que rechazó la solicitud;
- precio publicado por sucursal/canal diferente.

Este diagnóstico es una muestra puntual, no una garantía de stock actual. Volver a consultar antes de comprar.

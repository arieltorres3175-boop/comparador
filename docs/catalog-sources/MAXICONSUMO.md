# Fuente candidata: Maxiconsumo

**Estado:** fuente oficial confirmada para investigación de catálogo; todavía no integrada al motor ni habilitada para comparaciones automáticas.

## Fuente consultada

- Sitio oficial: https://www.maxiconsumo.com/
- Categoría de leche larga vida: https://www.maxiconsumo.com/sucursal_moreno/almacen/leche-larga-vida.html
- Consulta: 15 de diciembre de 2026.

## Datos que publica el sitio

- Permite consultar el catálogo sin iniciar sesión.
- El sitio informa que, sin iniciar sesión, los precios corresponden a la sucursal Moreno.
- Distingue los perfiles **Consumidor final** y **Categorizado**; no deben mezclarse sus precios.
- En la categoría consultada informa 59 artículos, con paginación.
- Los listados muestran nombre, SKU interno, indicador de stock y valores separados para compra por bulto cerrado y precio unitario.
- La página presenta productos de varias marcas y presentaciones dentro de la misma categoría.

## Reglas para una futura integración

1. Mantener separados los precios de consumidor final y categorizado.
2. Mantener separados precio unitario y precio por bulto cerrado; el bulto debe incluir su cantidad mínima/unidades para calcular el costo real.
3. Registrar sucursal de referencia y fecha/hora de consulta. No presentar el precio Moreno como precio nacional ni como precio de Castelar.
4. El SKU interno de Maxiconsumo no reemplaza al EAN. Hasta obtener un EAN verificable desde el detalle oficial del producto u otra fuente oficial, la oferta debe quedar sin comparación automática con otras cadenas.
5. No asumir disponibilidad por la sola presencia del producto; conservar el estado de stock publicado y su significado exacto.
6. La propia página de ofertas aclara que los precios web son exclusivos de la página, que las promociones web no se acumulan con otras promociones vigentes y que las promociones bancarias con tarjeta de crédito no son válidas pagando desde la web. Estas condiciones deben mantenerse separadas de las promociones presenciales y volver a verificarse en cada vigencia.
7. La captura debe ser de solo lectura y respetar las condiciones del sitio. No iniciar sesión ni simular compras.

## Próximo paso técnico

Crear un adaptador independiente que capture el HTML público y pagine categorías, primero en modo diagnóstico. Validar extracción de nombre, SKU, precio unitario, precio por bulto, cantidad por bulto, sucursal y stock contra varias páginas reales. Investigar si el detalle oficial expone EAN. Solo después de validar esos campos se podrá proponer su integración al buscador; las ofertas sin EAN seguirán identificadas como no comparables por código exacto.

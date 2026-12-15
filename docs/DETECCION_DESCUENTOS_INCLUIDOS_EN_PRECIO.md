# Detección de descuentos ya incluidos en el precio

Esta regla es transversal y obligatoria para todos los supermercados, mayoristas, canales online y presenciales. No depende del nombre de una cadena ni del tipo de promoción.

## Objetivo

Evitar contabilizar dos veces el mismo beneficio: una vez porque el precio publicado ya lo refleja y otra vez porque el motor vuelve a restar el porcentaje de la promoción.

## Estados obligatorios de cada precio observado

Cada precio debe conservar evidencia de cómo se relaciona con las promociones vigentes:

- `unknown`: no se pudo determinar si el importe ya incluye una o más promociones. Se conserva como precio observado, pero no se proyectan descuentos de góndola ni beneficios financieros sobre ese importe hasta aclararlo.
- `confirmedNoEmbeddedPromotions`: la fuente y su presentación permiten confirmar que el importe es un precio sin promociones incorporadas. Las promociones verificadas se evalúan por separado.
- `identifiedEmbeddedPromotions`: el importe ya incluye una o más promociones identificadas. Se guardan los IDs canónicos exactos en `embeddedPromotionIds`; el motor no vuelve a aplicar esas promociones.

Nunca se debe convertir un estado desconocido en “sin descuento incluido” por inferencia.

## Evidencia que debe revisar el extractor por cadena y producto

1. Precio normal/lista, precio promocional y precio final publicado, conservando cada importe y su etiqueta.
2. Texto cercano al importe: “precio final”, “con descuento”, “precio pagando con…”, “en caja”, “en checkout”, “precio socio”, “precio online”, etc.
3. Condiciones del beneficio: medio de pago, membresía, canal, sucursal, cantidad mínima, fechas y topes.
4. Página de producto y carrito/checkout cuando sean públicos y accesibles. Un banner o folleto por sí solo no demuestra que el descuento esté incorporado en el precio del catálogo.
5. Prueba comparativa del mismo EAN, misma sucursal/canal y mismo momento, antes y después de seleccionar el beneficio cuando el sitio lo permita.

## Regla de cálculo

- Si el precio observado ya incluye la promoción A, el precio publicado se usa tal cual y A no se vuelve a restar.
- Una promoción B distinta (por ejemplo, Mercado Pago o un banco) se aplica sobre el precio publicado del producto solo si está verificada, el producto no está excluido y los legales permiten acumularla con las promociones del supermercado. El porcentaje se calcula sobre el importe publicado ya rebajado, sin volver a aplicar la promoción A.
- Los beneficios bancarios o de billeteras se aplican una sola vez y según su modalidad: descuento inmediato reduce el pago en caja; reintegro posterior no lo reduce. La acumulación no se presume: el campo `eligibleAfterShelfPromotions` debe quedar en `true` solo cuando los legales lo autorizan.
- Si no se puede saber si el precio ya incorpora una promoción del supermercado, no se vuelve a aplicar esa promoción. Un beneficio financiero separado puede calcularse únicamente cuando su legal confirma expresamente la acumulación; si no la confirma, queda sin aplicar.
- Si el sitio presenta varios precios (lista, socio, transferencia, QR, tarjeta, online), no se elige uno por conveniencia: cada precio debe vincularse con sus requisitos y no mezclarse con otro beneficio incompatible.
- Un precio de socio solo se considera disponible si la membresía requerida está identificada y se cumplen sus condiciones.
- El extractor conserva la fuente, URL, fecha/hora de observación, EAN, sucursal, canal, etiqueta original y evidencia que justifica el estado.

## Casos de aceptación

| Fuente observada | Resultado correcto |
|---|---|
| Precio normal $1.000; catálogo muestra precio final $750 con 25% ya aplicado | Base $750; descuento A = $0 adicional |
| Precio normal $1.000; catálogo muestra $1.000 y legal confirma 25% en caja | Base $1.000; aplicar A una sola vez: $750 |
| Precio publicado $750 ya con A; banco B ofrece 10% adicional y el legal permite acumulación | Aplicar solo B sobre la base que establezca el legal |
| Precio $750 pero no se sabe si A ya está incorporada | Mantener $750 como observado; no aplicar A ni proyectar beneficios sobre esa base |
| Precio socio $700 y precio general $1.000 | Mantener ambos como ofertas distintas; usar $700 solo con membresía elegible |
| Banner anuncia 25%, pero la ficha ya muestra precio rebajado y no aclara su relación | Estado desconocido hasta verificar ficha/checkout/legal |

## Alcance y control de calidad

La validación se ejecuta por cada retailer, producto/EAN, sucursal y canal. Una prueba aprobada en un supermercado no habilita a los demás. Cada cadena debe aportar evidencia propia y casos de prueba de precios normales, precios rebajados, membresías, descuentos en caja y beneficios financieros. Los casos ambiguos permanecen fuera del total optimizado.

El motor de cálculo ya incluye el estado de tratamiento del precio: ante estado desconocido no vuelve a descontar promociones y tampoco proyecta beneficios financieros sobre esa base; ante una promoción identificada como incorporada, evita aplicarla nuevamente por su ID. El estado predeterminado del modelo es desconocido.

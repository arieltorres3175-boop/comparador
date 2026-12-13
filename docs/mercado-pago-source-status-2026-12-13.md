# Auditoría de Mercado Pago y cobertura oficial — 2026-12-13

## Resultado ejecutivo

**No hay una promoción de Mercado Pago que pueda marcarse hoy como verificada y calculable para todas las cadenas.** La cobertura de fuentes está registrada, pero la cobertura de beneficios vigentes sigue siendo parcial. Las promociones sin términos completos, las campañas vencidas y las páginas que no exponen el legal permanecen fuera del cálculo.

El registro del recolector contiene 56 fuentes oficiales en total, distribuidas entre 19 cadenas minoristas/mayoristas y fuentes de bancos/billeteras. El registro y la ejecución de una captura prueban que una URL fue programada; no prueban que la fuente haya sido leída completamente ni que exista una promoción vigente.

## Fuente central de Mercado Pago

- URL oficial localizada: https://promociones.mercadopago.com.ar/
- La página aparece indexada con filtros por categoría (incluida “Supermercado”) y búsqueda por comercio, pero su apertura directa no estuvo disponible en la consulta del 13/12/2026.
- No se encontró documentación pública oficial que describa una API o feed estable para consultar las promociones de supermercado, paginación o términos completos.
- El diagnóstico histórico de DNS registró ausencia de registros A/AAAA (ENOTFOUND/ENODATA) para el hostname; no se debe inventar otro dominio ni endpoint.
- La ejecución dedicada más reciente disponible, run [48771471495](https://github.com/arieltorres3175-boop/comparador/actions/runs/48771471495), consultó el lote que contiene mercado-pago-promotions: el manifiesto lo marcó failed, con 0 documentos y 0 candidatos. Los seis lotes finalizaron en success, pero eso no convirtió al portal de MP en una fuente capturada; la validación separada quedó skipped por el tipo de evento.

Decisión: mantener el portal central como fuente diagnóstica y secundaria. La aplicabilidad de una promoción de supermercado se decide con el legal oficial del propio comercio, vinculado a ese comercio, canal y ámbito. Una oferta personalizada que solo aparezca en la app de Mercado Pago requiere evidencia oficial verificable; no se simula sesión ni se eluden controles.

## Estado por cadena — consulta 2026-12-13

| Cadena | Fuente oficial consultada/registrada | Resultado de Mercado Pago | Estado en Comparador |
|---|---|---|---|
| Coto | https://www.coto.com.ar/legales/ y https://www.coto.com.ar/terminos-descuentos | La página legal visible hoy conserva el aviso general de que las promociones no acumulan con descuentos bancarios, pero el listado dinámico quedó en “Cargando promociones”. Los resultados indexados disponibles para QR MP corresponden a noviembre (vencidos). | **No verificado hoy.** No aplicar descuento MP ni asumir acumulación. |
| Carrefour | https://www.carrefour.com.ar/promociones y https://www.carrefour.com.ar/descuentos-bancarios?formato=hyper | La página oficial consultada muestra un cupón online del sábado 12/12 (15% sin tope, cupón REGALO), no una promoción MP y ya vencido al 13/12. Su FAQ dice que ningún cupón es acumulable con descuentos bancarios/ANSES; la acumulación de otros cupones depende del legal específico. | **No verificado hoy.** No extender a sucursales ni a otros días. |
| Jumbo | https://www.jumbo.com.ar/legales y https://www.jumbo.com.ar/descuentos-del-dia?type=por-banco | No se verificó un legal MP vigente con términos completos en esta auditoría. | No verificado; fuera del cálculo. |
| Disco | https://www.disco.com.ar/legales y https://www.disco.com.ar/descuentos-del-dia?type=por-banco | No se verificó un legal MP vigente con términos completos en esta auditoría. | No verificado; fuera del cálculo. |
| Vea | https://www.vea.com.ar/terminos-y-condiciones y https://www.vea.com.ar/descuentos-del-dia?type=por-banco | No se verificó un legal MP vigente con términos completos en esta auditoría. | No verificado; fuera del cálculo. |
| DIA | https://diaonline.supermercadosdia.com.ar/medios-de-pago-y-promociones/ y https://diaonline.supermercadosdia.com.ar/legales/ | La página oficial muestra dos tarjetas de Mercado Pago (una rotulada ONLINE TIENDAS y otra TIENDAS), ambas con control “Ver Legales”; la apertura directa quedó interceptada por un modal de sesión/carrito y no expuso el texto legal de esas tarjetas. | No verificado; requiere acceso al legal público desde la ruta oficial. |
| ChangoMás / Más Online | https://www.masonline.com.ar/promociones-bancarias?dia=martes | La página oficial muestra actualmente Mercado Pago con “6 cuotas fijas”; no es un descuento porcentual ni un reintegro. El control “Detalles de la promoción” no expuso términos adicionales en la consulta automatizada. No se reconfirmó el 15% QR de martes observado en evidencia histórica. | Histórico/candidato, no vigente confirmado. |
| MaxiConsumo | https://www.maxiconsumo.com/promociones | La página oficial presenta catálogo y promociones, pero no se recuperó un legal MP completo y vigente para habilitar un beneficio. | No verificado; fuera del cálculo. |
| Makro | https://makro.com.ar/beneficios-bancarios/ | Legal oficial: 10% con Mercado Pago, solo dinero en cuenta, en tiendas Makro de Argentina, únicamente viernes 4 y sábado 5/12/2026; excluye categorías de carnes/aves/embutidos y operaciones facturadas en oficinas de venta; no acumulable con otras promociones. | **Vencido.** Evidencia oficial útil para regresión, no aplicable el 13/12. |
| Libertad | https://www.hiperlibertad.com.ar/ | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Toledo | https://www.toledodigital.com.ar/ | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Yaguar | https://yaguar.com.ar/promociones-especiales/ y https://yaguar.com.ar/terminos-y-condiciones-promocion/ | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| El Nene | https://www.grupoelnene.com.ar/ y https://www.grupoelnene.com.ar/institucional/terminos-y-condiciones | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Vital | https://www.vital.com.ar/ofertas/ y https://www.vital.com.ar/mastercheck/ | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Átomo | https://atomoconviene.com/atomo-ecommerce/833-ofertas y https://atomoconviene.com/atomo-ecommerce/content/3-terminos-y-condiciones | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Nini | https://www.nini.com.ar/promociones | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Diarco | https://www.diarco.com.ar/promociones/ | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| La Anónima | https://mobilenikappviews.laanonimaws.com/empresa/promociones-y-descuentos | No se verificó legal MP vigente en esta auditoría. | No verificado. |
| Cooperativa Obrera | https://www.cooperativaobrera.coop/financiacion-y-promos-bancarias | No se verificó legal MP vigente en esta auditoría. | No verificado. |

“No verificado” no significa que no exista una promoción: significa que no hay evidencia oficial completa y vigente suficiente para aplicarla.

## Reglas de acumulación y cálculo

- No sumar automáticamente MP + banco + fidelidad + oferta de góndola.
- Coto publica un aviso general de no acumulación con descuentos bancarios; el legal concreto debe conservarse para cada campaña.
- Makro declara expresamente que su campaña MP del 4–5/12 no acumulaba con otras promociones, beneficios u ofertas.
- Una promoción en caja, un reintegro posterior y cuotas sin interés son mecánicas distintas. Las cuotas no se cuentan como descuento.
- Tope desconocido no equivale a “sin tope”; mínimo desconocido no equivale a “sin mínimo”.
- La limitación individual por usuario, si aparece en el legal, se conserva como condición del emisor; no se usa para inventar consumos previos del cliente.
- Los candidatos incompletos permanecen con calculatorEligible: false.

## Estado de workflows y evidencia

- [Run 48771471495 — cobertura dedicada Mercado Pago](https://github.com/arieltorres3175-boop/comparador/actions/runs/48771471495): seis lotes de captura en success; el job de validación fue skipped por evento push. El manifiesto del lote 1 registró el portal Mercado Pago como failed, 0 documentos, 0 candidatos.
- [Run 49070080344 — captura oficial general](https://github.com/arieltorres3175-boop/comparador/actions/runs/49070080344): 12 jobs de lotes finalizaron success, pero el lote 11 informó estado partial. El job especial falló: Coto legales y Coto descuentos tuvieron 0 documentos útiles; TCI, Carrefour y MaxiConsumo sí produjeron documentos útiles. No confundir éxito de lote con cobertura completa.
- [PR #25](https://github.com/arieltorres3175-boop/comparador/pull/25): diagnóstico DNS y workflow dedicado; continúa pendiente de integrar con su dependencia.
- [Issue #23](https://github.com/arieltorres3175-boop/comparador/issues/23): prioridad P0 de recuperación y verificación de Mercado Pago.

## Corrección de diagnóstico incluida en esta rama

El resolver DNS-over-HTTPS devolvía el código de estado DNS sin nombrar el caso NXDOMAIN. Se mejora la clasificación para distinguir:
- DNS status 3 / NXDOMAIN → ENOTFOUND, fallo permanente del nombre.
- DNS status 2 / SERVFAIL → EAI_AGAIN, fallo transitorio del resolver.

Se agregan pruebas de regresión para ambas respuestas. Esto no “repara” el dominio de Mercado Pago: evita diagnosticar un NXDOMAIN como fallo genérico o transitorio y conserva el criterio de no reintentar inútilmente un host sin registros.

## Pendientes verificables

1. Ejecutar una captura dedicada nueva y revisar el artefacto por cada fuente, no solo el resumen del workflow.
2. Recuperar los enlaces de legales de las tarjetas MP de DIA mediante el recorrido público permitido, sin acciones de compra ni evasión de sesión.
3. Revalidar las páginas de Carrefour y ChangoMás; los banners/candidatos anteriores no prueban vigencia actual.
4. Repetir Coto cuando el catálogo dinámico esté disponible y confirmar cada opción legal seleccionada.
5. Construir y mantener una matriz equivalente para bancos, MODO, Cuenta DNI, Naranja X, fidelidad, promociones de góndola y mayoristas, con evidencia y reglas de acumulación separadas.

Fuentes de referencia oficiales consultadas:
- Mercado Pago: https://promociones.mercadopago.com.ar/
- Coto: https://www.coto.com.ar/legales/
- Makro: https://makro.com.ar/beneficios-bancarios/
- DIA: https://diaonline.supermercadosdia.com.ar/medios-de-pago-y-promociones/
- MaxiConsumo: https://www.maxiconsumo.com/promociones

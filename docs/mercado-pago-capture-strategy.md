# Estrategia de captura verificable de Mercado Pago y promociones bancarias

## Decisión de arquitectura

No se debe depender de `promociones.mercadopago.com.ar` como única fuente: la captura del 8 de diciembre de 2026 documentó que ese hostname no publica registros A/AAAA (ENOTFOUND/ENODATA). No se reemplaza por un host inventado ni se eluden controles.

Para descuentos de supermercados, la evidencia que define la aplicabilidad suele estar publicada por cada cadena en sus legales, páginas de medios de pago, banners y folletos. La app de Mercado Pago puede mostrar beneficios personalizados por cuenta, ubicación o medio de pago; no se debe simular acceso a esa vista ni presentar un beneficio de la app como universal.

Por eso, la ruta de captura diaria tiene dos carriles:

1. **Portal del proveedor:** conservar la fuente de Mercado Pago como diagnóstico y fuente secundaria mientras su host siga sin resolver. No considerar el fallo del portal como captura correcta.
2. **Legales oficiales por comercio:** capturar las páginas de cada cadena, incluyendo las menciones explícitas de Mercado Pago, QR, dinero en cuenta, tarjetas Mercado Pago, vigencia, zonas, sucursales, topes, mínimos, exclusiones y acumulabilidad. Este carril es independiente del portal y no requiere un token OIDC ni acceso privado.

## Fuentes incluidas

El workflow `.github/workflows/mercado-pago-coverage.yml` ejecuta seis lotes separados y guarda artefactos por lote. Incluye las fuentes oficiales registradas para Coto, Carrefour, Jumbo, Disco, Vea, DIA, ChangoMás/Más Online, MaxiConsumo, Makro, Libertad, Toledo, Yaguar, Vital, Átomo, Nini, Diarco, La Anónima, Cooperativa Obrera y El Nene, más páginas oficiales de bancos/Cuenta DNI.

La lista es cobertura de captura intentada, no afirmación de que todos los comercios publiquen una promoción Mercado Pago vigente. Los resultados por fuente deben leerse desde el manifiesto y los documentos de cada artefacto.

## Qué se puede habilitar en el cálculo

Un candidato solo puede pasar a verificado cuando existe evidencia oficial completa y vigente que identifique, como mínimo:

- comercio/cadena y alcance geográfico o sucursal;
- fecha de inicio y fin, días y horario;
- porcentaje o monto, y si es descuento en caja o reintegro;
- medio exacto: QR, dinero en cuenta, débito, prepaga, crédito, tarjeta física u otro;
- compra mínima y tope (o declaración explícita de que no tiene);
- categorías/productos incluidos y exclusiones;
- canal presencial/online y restricciones de sucursal;
- reglas expresas de acumulación o incompatibilidad.

Si una condición no aparece, se conserva como `unknown/not_verified`, nunca como “sin tope”, “sin mínimo” o acumulable. La promoción queda fuera del precio calculado hasta que la evidencia alcance el umbral de verificación. Una página de agregador puede orientar una búsqueda, pero no es evidencia suficiente para habilitar el descuento.

## Acumulación y doble contabilización

La regla segura por defecto es no acumular. Solo se combinan beneficios cuando los legales de ambas promociones permiten expresamente la combinación y el orden de aplicación puede calcularse. Un descuento financiado por el supermercado, un reintegro del banco y una promoción de Mercado Pago son beneficios distintos: no se suman automáticamente. Se debe calcular el resultado de checkout según las condiciones documentadas, sin contar dos veces una misma bonificación.

## Evidencia y límites

- Cada ejecución guarda HTML/texto, URL final, estado HTTP, fecha, hash, calidad de extracción y errores.
- PDF e imágenes se procesan con extracción/OCR, pero OCR no equivale a validación legal.
- Las fuentes no accesibles, truncadas o con texto vacío se reportan como fallidas/parciales.
- El workflow no escribe promociones verificadas en D1, no publica precios y no despliega.
- Los artefactos se retienen 30 días; deben inspeccionarse por fuente y no inferirse cobertura a partir de un workflow verde.
- La vista personalizada dentro de la app de Mercado Pago requiere evidencia proporcionada por el usuario o un mecanismo oficial/documentado de exportación. No se automatiza inicio de sesión ni se eluden CAPTCHAs.

## Próximo paso para beneficios dentro de la app

Después de cada captura, revisar los artefactos de todos los lotes y completar una matriz por comercio. Si el beneficio solo aparece en la app de Mercado Pago y no en un legal público del comercio, queda como no verificado hasta que exista una fuente oficial accesible y verificable. Esto es una limitación real de acceso a la fuente, no un permiso para inventar términos.


## Auditoría de fuente y vigencia — 10 de diciembre de 2026

### Portal oficial de Mercado Pago

- Se volvió a consultar `https://promociones.mercadopago.com.ar/` como fuente central oficial. La búsqueda web devuelve una copia indexada con filtros por categoría (incluida “Supermercado”) y búsqueda por marca; el acceso directo no pudo abrirse en la comprobación actual. Una copia indexada no prueba disponibilidad actual ni sustituye la captura reproducible del workflow.
- No se encontró documentación pública oficial de una API/feed de promociones de supermercados ni un contrato de paginación que pueda consumirse de forma estable. El portal parece exponer contenido dinámico y filtros de interfaz; no se debe adivinar endpoints internos ni tratarlos como API pública.
- Se mantiene el fallo automatizado histórico `fetch failed` como incidente abierto. El artefacto del lote 11 registra 0 documentos y 1 fallo de acceso; el resumen no conserva el detalle de bajo nivel del error de `fetch`. El log reproducible termina en `Official source fetch failed after 3 attempts`, pero el detalle de causa debe recuperarse desde el JSON del artefacto. No se declara reparado.
- La captura DNS alternativa implementada solo puede resolver problemas de DNS; no corrige un fallo TLS, socket, timeout, HTTP, bloqueo o contenido dinámico. Estos casos deben quedar diferenciados y diagnosticados, no reintentarse indefinidamente ni sortear controles.

### Evidencia pública consultada hoy

- El portal oficial de Mercado Pago indexado por búsqueda mostró promociones de Hot Sale con vigencia 11–17 de mayo, claramente antiguas para esta auditoría; no se reutilizan como beneficios de diciembre.
- La página oficial de Aniversario QR describe reserva de cupones del 2 al 8 de diciembre y uso del 9 al 15 de diciembre en locales adheridos. No se generaliza a supermercados: se requiere que la cadena aparezca en el listado/legales de adheridos y sus condiciones específicas.
- Los legales oficiales de Coto consultados el 10/12 siguen mostrando promociones Mercado Pago fechadas 21–22 y 27 de noviembre; están vencidas y no se habilitan.
- Carrefour ha mostrado un banner “Exclusivo online · solo por hoy · 20% con Mercado Pago” en una consulta anterior, pero no se obtuvo una base legal completa ni evidencia de que siga vigente el 10/12. Se conserva como pista histórica no aplicable.

### Matriz operativa a 10/12/2026

| Cadena/fuente | Hallazgo Mercado Pago | Estado de cálculo |
|---|---|---|
| DIA Online | Legal capturado para campaña 14879628, 10%, mínimo $20.000, productos seleccionados, no acumulable; ventana/stock/presupuesto finitos. | Bloqueado: lista de productos y disponibilidad no verificadas; la fecha de uso anunciada 9/12 ya pasó. |
| ChangoMás / Más Online | Legal capturado: 15% martes de diciembre con QR/app MP, exclusiones, no acumulable. | Candidato para martes 15/12; verificar legal vigente y canal/sucursales antes de activarlo. |
| Coto | Legales actuales consultados solo muestran campañas de noviembre para MP. | Sin beneficio MP vigente verificado. |
| Carrefour | Banner previo 20% online sin legal completo; no reconfirmado vigente. | No aplicable hasta nueva captura legal y checkout. |
| Jumbo, Disco, Vea, Makro, MaxiConsumo, Diarco, Yaguar, Vital, Átomo, Nini, La Anónima, Libertad, Toledo, El Nene, Cooperativa Obrera | No se halló en esta pasada una campaña MP vigente con términos completos atribuibles a cada cadena. | No verificado; no equivale a ausencia de promociones. |

### Desajuste de cobertura detectado

La ejecución histórica del recolector general documentó 37 fuentes programadas para 19 cadenas en un manifiesto, mientras el registro y el workflow dedicado de Mercado Pago declaran 56 fuentes en seis lotes. Son universos distintos; no deben presentarse como la misma cobertura. Cada workflow debe adjuntar su propio manifiesto y conciliar IDs registrados, programados, ejecutados y con artefacto final.

### Próximas correcciones técnicas

1. Conservar en el reporte por fuente `error.name`, `error.message`, `error.code`, causa anidada (incluido Undici), URL solicitada/final, etapa y número de intento, sin headers ni secretos.
2. Clasificar por separado DNS sin registro, DNS transitorio, timeout, reset/socket, TLS, HTTP no exitoso, bloqueo/challenge, contenido vacío y fallo de renderizado.
3. No usar fallback DNS para fallos que no sean DNS; mantener HTTPS, SNI, validación de certificado y allowlist de hosts/redirects.
4. Agregar pruebas con errores Undici anidados y fixtures HTTP controlados para reintentos, redirects, no-2xx y cuerpos vacíos. Las pruebas no deben depender del portal en vivo.
5. Conservar los candidatos fuera del cálculo hasta tener legal vigente, cadena/canal/zona y condiciones completas. La acumulación sigue siendo desconocida salvo cláusula explícita.

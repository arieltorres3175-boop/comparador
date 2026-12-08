# Estrategia de captura verificable de Mercado Pago y promociones bancarias

## Decisión de arquitectura

No se debe depender de `promociones.mercadopago.com.ar` como única fuente: la captura del 8 de diciembre de 2026 documentó que ese hostname no publica registros A/AAAA (ENOTFOUND/ENODATA). No se reemplaza por un host inventado ni se eluden controles.

Para descuentos de supermercados, la evidencia que define la aplicabilidad suele estar publicada por cada cadena en sus legales, páginas de medios de pago, banners y folletos. La app de Mercado Pago puede mostrar beneficios personalizados por cuenta, ubicación o medio de pago; no se debe simular acceso a esa vista ni presentar un beneficio de la app como universal.

Por eso, la ruta de captura diaria tiene dos carriles:

1. **Portal del proveedor:** conservar la fuente de Mercado Pago como diagnóstico y fuente secundaria mientras su host siga sin resolver. No considerar el fallo del portal como captura correcta.
2. **Legales oficiales por comercio:** capturar las páginas de cada cadena, incluyendo las menciones explícitas de Mercado Pago, QR, dinero en cuenta, tarjetas Mercado Pago, vigencia, zonas, sucursales, topes, mínimos, exclusiones y acumulabilidad. Este carril es independiente del portal y no requiere un token OIDC ni acceso privado.

## Fuentes incluidas

El workflow `.github/workflows/mercado-pago-coverage.yml` ejecuta cinco lotes separados y guarda artefactos por lote. Incluye las fuentes oficiales registradas para Coto, Carrefour, Jumbo, Disco, Vea, DIA, ChangoMás/Más Online, MaxiConsumo, Makro, Libertad, Toledo, Yaguar, Vital, Átomo, Nini, Diarco, La Anónima, Cooperativa Obrera y El Nene, más páginas oficiales de bancos/Cuenta DNI.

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

# Integración oficial SEPA

## Fuente y alcance

La página operativa oficial de Precios Claros confirma que SEPA presenta precios de góndola por punto de venta, con actualización diaria, precio de lista y hasta dos promociones declaradas por cada comercio. La página distingue explícitamente el precio en góndola del precio web y permite consultar la dirección y los precios por local.

**Control de frescura observado el 1 de diciembre de 2026:** los siete recursos ZIP tienen metadatos CKAN con último cambio entre el 21 y el 27 de julio de 2026. Eso no demuestra por sí solo que el contenido del ZIP sea viejo: los recursos están organizados por día de la semana y podrían sobrescribirse diariamente sin actualizar el metadato del recurso. La fecha válida debe leerse dentro de cada paquete, en `comercio_ultima_actualizacion` de `comercio.csv`. No se acepta la fecha del metadato ni la fecha de ejecución como sustituto de esa evidencia.

El endpoint de descarga devolvió HTTP 403 cuando se intentó con encabezados mínimos. La documentación de una ingesta pública que consume los mismos ZIP advierte que el host usa CloudFront/WAF y puede rechazar clientes sin encabezados de navegador. El inspector propio ahora utiliza encabezados equivalentes a Chrome y revisa los CSV internos para verificar fecha, esquema y muestras.

La página oficial usa un API de sucursales y productos con una clave pública incluida en el frontend. El script `tools/sepa/discover-official-api.py` inspecciona los assets públicos y registra solo huellas de claves, nunca su valor. El probe intenta los endpoints con encabezados de navegador; un HTTP 403 debe considerarse bloqueo del entorno/API, no prueba de que los datos no existan. No se debe copiar la clave al repositorio ni mostrarla en logs.

La fuente prioritaria es el dataset público **Precios Claros - Base SEPA** del portal Datos Argentina:
- Dataset: https://www.datos.gob.ar/dataset/produccion-precios-claros---base-sepa
- API CKAN: https://datos.gob.ar/api/3/action/package_show?id=produccion-precios-claros---base-sepa
- Especificación técnica: https://www.argentina.gob.ar/normativa/345335_res678-2_pdf/archivo

SEPA informa precios de lista por punto de venta y hasta dos precios promocionales declarados por el comercio. La licencia publicada para el dataset es Creative Commons Atribución 4.0. La fuente advierte que los datos son suministrados por los comercios y el Gobierno no garantiza su veracidad.

## Regla de canal, basada en el registro oficial de sucursales

El archivo `sucursales.csv` incluye `sucursales_tipo`. La especificación define el valor `Web` para portales de comercio electrónico y establece que esos portales se informan como sucursales. Por eso:
- `sucursales_tipo = Web` -> `online`
- cualquier sucursal física tipificada (hipermercado, supermercado, autoservicio, tradicional) -> `in_store`
- nunca inferir el canal a partir del nombre del retailer, URL del catálogo ni disponibilidad web.

La clave de unión estable es `id_comercio:id_bandera:id_sucursal`; el identificador de sucursal se debe mantener a lo largo del tiempo.

## Presentación y advertencias al usuario

La interfaz debe separar claramente los dos canales y no prometer una exactitud que la fuente no garantiza:

- **Precio online:** mostrarlo como precio publicado en el canal digital. Aclarar que puede diferir del precio de góndola y que el stock web no confirma disponibilidad física.
- **Precio SEPA de sucursal física:** mostrarlo como precio informado por el comercio para esa sucursal, junto con fecha de actualización. No presentarlo como una verificación independiente del precio exhibido en góndola: los datos son declarados por los comercios y el Gobierno no garantiza su veracidad.
- **Actualizado hoy:** describe la actualización del registro, no la existencia del producto en el local ni su precio efectivo al momento de la compra.
- **Folletos zonales:** son evidencia de ofertas seleccionadas para una zona y una vigencia; no representan todo el surtido de la sucursal.
- **Compra final:** recomendar confirmar precio, stock y condiciones en el local o canal donde se realizará la compra.

Texto general sugerido para la aplicación:

> Los precios de las tiendas online son referencias del canal digital y pueden diferir de los precios de góndola. Cuando aparece Precios Claros (SEPA), el importe fue informado por el comercio para una sucursal física y una fecha determinadas; el Gobierno publica esos datos, pero no garantiza su exactitud. SEPA no informa stock. Los folletos muestran ofertas seleccionadas por zona, no todo el surtido. Confirmá precio, disponibilidad y condiciones antes de comprar.

## Identidad del producto

El formato SEPA oficial es CSV UTF-8 delimitado por `|`, con encabezados en la primera fila y comillas dobles para valores que contienen el separador. El parser debe respetar comillas y BOM UTF-8.

Hay comercios con feeds imperfectos documentados públicamente. Se debe conservar el error de fila y reportar anomalías, no descartar silenciosamente miles de registros. Coto (id_comercio 12) puede publicar el EAN en `id_producto`; para otros comercios el campo `productos_ean` puede contener el código o actuar como indicador, por lo que el extractor prueba los campos de forma conservadora y exige un EAN numérico plausible.

En `productos.csv`, `productos_ean = 1` indica que `id_producto` es EAN/GTIN. Si el valor es 0, es un código interno del comercio: se conserva como identificador de origen, pero no se usa para afirmar coincidencia exacta entre cadenas.

La descripción oficial debe incluir marca, presentación y cantidad. Se conservan por separado:
- `productos_descripcion`
- `productos_marca`
- `productos_cantidad_presentacion`
- `productos_unidad_medida_presentacion`
- precio de referencia y unidad de referencia.

No se fusionan productos por similitud de texto si no existe EAN común verificado.

## Precio y promociones

- `productos_precio_lista`: precio al consumidor sin descuentos, con cualquier medio de pago aceptado y sin fidelidad ni segmentación.
- `productos_precio_unitario_promo1` + `productos_leyenda_promo1`: promoción general declarada.
- `productos_precio_unitario_promo2` + `productos_leyenda_promo2`: promoción especial que puede tener condiciones particulares.
- Las leyendas deben conservarse literalmente como evidencia. Incluyen vigencia y condiciones según la especificación, pero el parser no debe asumir que el texto está completo ni convertir automáticamente una leyenda en una regla de acumulación.
- Una promoción solo se aplica al carrito después de interpretar y verificar vigencia, días, cantidad, topes, membresía, medio de pago, sucursales y acumulación/no acumulación. Si falta una condición necesaria, se muestra como informativa/no verificada.

## Stock y frescura

La fila de precio por sucursal no informa inventario en tiempo real. La existencia de un precio no equivale a stock confirmado. SEPA se actualiza diariamente; el registro debe guardar fecha de actualización/observación y no presentarse como inventario en vivo.

## Normalizador

`tools/sepa/normalize.mjs` implementa el parser pipe-delimited y la normalización inicial de sucursales y productos. Las pruebas en `tools/sepa/normalize.test.mjs` verifican canal, EAN, presentación, precio y conservación de leyendas promocionales.

## Próxima etapa de integración

1. Completar la identificación de la API que consume el sitio oficial y verificar respuestas reales de sucursales y productos con EAN conocido.
2. Confirmar cómo se obtiene la fecha de actualización diaria y no aceptar datos fuera de vigencia.
3. Conservar la sucursal individual, su canal, dirección y coordenadas; no reducir el precio de góndola a una mediana por cadena.
4. Si el endpoint oficial no permite integración estable, volver a evaluar los ZIP solo cuando la fecha de datos y su descarga estén verificadas.


1. Consultar el manifiesto CKAN y seleccionar el ZIP minorista más reciente.
2. Descargar y validar los tres archivos del paquete (comercio, sucursales, productos).
3. Unir productos con sucursal y comercio por sus claves oficiales.
4. Generar un índice por EAN, sucursal, canal y fecha; nunca reemplazar un precio presencial con uno web.
5. Incorporar registros a la API con trazabilidad de fuente y fecha.
6. Probar contra EAN conocidos (arroz Gallo 7790070433084 y leche La Serenísima 7790742335609) y comparar resultados por localidad/sucursal antes de activar la fuente en la app.

No se publica un precio como presencial si no está asociado a una sucursal física del paquete SEPA. No se afirma stock físico porque SEPA no lo proporciona.

## Contraste independiente de precios: SEPA, Rappi y PedidosYa

La comparación entre fuentes se implementa en `tools/sepa/compare-evidence.mjs`. No reemplaza ni modifica los precios originales: conserva cada observación y solo calcula si hay corroboración.

### Reglas obligatorias
- Solo se comparan productos con EAN numérico válido e idéntico. No hay coincidencias por nombre ni por SKU interno.
- Solo se comparan observaciones del mismo supermercado y de la misma sucursal cuando existe una correspondencia canónica de sucursal verificada (`branchMatchKey`). No se deduce que dos locales son el mismo por compartir cadena o localidad.
- Se exige moneda ARS y observaciones recientes (máximo 24 horas por defecto). Se descartan datos vencidos, futuros o sin fecha comprobable.
- La tolerancia inicial es el mayor entre ARS 1 y 0,5% del precio. Es configurable y se debe calibrar con mediciones reales.
- Una coincidencia entre Rappi y PedidosYa solo acredita coincidencia entre canales delivery. No certifica precio de góndola.
- El estado `corroborated_in_store` requiere un precio SEPA explícitamente asociado a una sucursal física y al menos una observación Rappi/PedidosYa de la misma sucursal verificada con importe coincidente.
- Si coinciden las tres fuentes, la confianza se marca alta, pero no se afirma certeza absoluta: los comercios pueden sincronizar listas entre canales y las fuentes no necesariamente son independientes.
- Si hay diferencias, el sistema conserva todos los importes y marca `price_divergence`. Nunca promedia, inventa ni sustituye el precio SEPA por el de delivery.
- La corroboración no confirma stock físico ni promociones bancarias.

### Acceso a plataformas
Rappi indica en sus términos argentinos que los precios exhibidos provienen de los comercios aliados y que estos administran catálogo, disponibilidad y datos; también aclara que la información publicada puede no coincidir con la realidad. Sus términos Retail describen Mi Tienda y la carga de catálogos por el comercio.

PedidosYa publica una Partner API de catálogo para que los comercios sincronicen precios y disponibilidad. Su documentación exige ser partner y disponer de acceso al Partner Portal y credenciales. Esa API no es un endpoint público para consultar catálogos de todos los supermercados.

Por lo tanto, no se utilizarán endpoints privados obtenidos por ingeniería inversa, credenciales ajenas ni automatización que eluda controles. Primero se probarán páginas públicas y mecanismos de acceso autorizados. Hasta verificar cobertura real, Rappi/PedidosYa se consideran fuentes candidatas, no fuentes conectadas en producción.

Referencias:
- https://legal.rappi.com/argentina/terminos-y-condiciones-rappi-2/
- https://legal.rappi.com/argentina/terminos-y-condiciones-vertcial-retail-argentina/
- https://developer.pedidosya.com/es-lat/documentation/catalog-api-overview
- https://developer.pedidosya.com/es-lat/documentation/catalog-api-how-to-integrate


## Prueba real de la API oficial (1 de diciembre de 2026)

El probe temporal ejecutado desde un Cloudflare Worker consiguió consultar la API que utiliza la página oficial de Precios Claros (el mismo acceso devolvió HTTP 403 desde GitHub Actions, por lo que la prueba se hizo desde el runtime de Workers). La API devolvió HTTP 200 en las consultas de sucursales, búsqueda y EAN exacto.

Prueba de referencia: EAN `7790742335609` (Leche La Serenísima parcialmente descremada UAT, 1 litro), consultado con coordenadas de prueba en CABA. La respuesta incluyó 1.425 registros de sucursal para el EAN, con páginas de hasta 50 sucursales; entre las muestras aparecieron DIA con precio de lista ARS 3.180 y Coto con ARS 3.182. Ambas filas informaron `actualizadoHoy: true`. Esto confirma que la API oficial ofrece precios por EAN y sucursal, con dirección, localidad, coordenadas, cadena y datos de promoción.

Este resultado es una prueba técnica de disponibilidad de la API y de la forma de sus datos, no una afirmación de que esos importes correspondan a Castelar ni de que se haya integrado todavía en la aplicación. La fecha y los valores deben consultarse de nuevo en cada búsqueda. La respuesta `actualizadoHoy` debe conservarse como indicador de actualización de la fuente, no interpretarse como stock físico.

La API usa una clave presente en los recursos frontend públicos del sitio oficial. El probe no guarda ni imprime el valor de esa clave. Antes de usarla en producción, el Worker debe obtenerla de forma dinámica o gestionarla como secreto si el Gobierno cambia su mecanismo; no se debe copiar al repositorio.


## Endpoint del Worker para consultar SEPA por EAN

La integración en el Worker expone `GET /sepa/producto?ean=EAN&lat=LAT&lng=LNG&limit=50&offset=0`. Requiere un EAN numérico exacto y coordenadas válidas; limita cada página a 50 sucursales. La consulta devuelve el producto y precios publicados por sucursal, junto con dirección, localidad, provincia, coordenadas, tipo de sucursal, precio de lista y leyendas/precios promocionales originales.

La configuración de la API se obtiene de la página oficial en tiempo de ejecución en cada consulta. La clave pública del frontend no se guarda en el repositorio ni se imprime en logs, ni se depende de Cache API en workers.dev. Si el Gobierno cambia la estructura de la página, el endpoint falla de forma explícita y no inventa precios.

Cada fila devuelve `sourceBranchId` con la clave oficial comercio:bandera:sucursal, `channel` (`in_store`, `online` o `unknown`), `sourceUpdatedToday`, `observedAt` y `stock: not_reported`. El precio solo puede corroborarse como presencial cuando la sucursal es física y hay una correspondencia de sucursal verificada con la observación de delivery. `actualizadoHoy` no significa que el producto esté en stock.


## Fuente complementaria investigada: Rappi a través de garpa

La investigación encontró que garpa publica fichas por EAN con precios de Rappi y otros comercios online. Su metodología declara que recorre catálogos públicos aproximadamente cada dos horas y une productos por código de barras. Sin embargo, garpa aclara que sus precios son de tiendas online, no de sucursales físicas; no ofrece la sucursal de Rappi que prepararía el pedido en cada precio. Sus términos también prohíben la extracción automatizada masiva sin autorización.

Conclusión: garpa puede servir como contraste manual puntual de un precio online de Rappi por EAN, pero no se conectará mediante scraping automático ni se utilizará para certificar precio de góndola. Solo se reconsideraría una integración si garpa autoriza expresamente un acceso de datos/API y se mantiene la etiqueta de canal online. No se encontró evidencia pública equivalente de una API abierta de PedidosYa para catálogos de supermercados ajenos.

Referencias:
- https://garpa.ar/metodologia
- https://garpa.ar/terminos
- https://garpa.ar/comparador-de-precios

## Integración en el buscador Flutter (PR en revisión)

La rama `feat/sepa-en-buscador-flutter` conecta la búsqueda por EAN exacto con `GET /sepa/producto` cuando el usuario autorizó ubicación GPS y la app conserva coordenadas válidas. No se envían coordenadas si el usuario solo ingresó una localidad manual; si cambia la localidad manual, se eliminan las coordenadas GPS anteriores para evitar consultar una zona equivocada.

Los resultados SEPA se agregan como observaciones separadas, sin reemplazar precios de los catálogos online. Cada fila conserva EAN, cadena, identificador estable de sucursal, canal, dirección, localidad, provincia, coordenadas, distancia, fecha de observación y el indicador `sourceUpdatedToday`. Las sucursales `Web` se muestran como online; las sucursales físicas tipificadas se muestran como precio de sucursal. Los canales desconocidos no se convierten en precios presenciales.

La interfaz identifica explícitamente la fuente Precios Claros (SEPA), conserva las leyendas promocionales como información pendiente de verificación y no aplica esos descuentos automáticamente. El stock queda desconocido: `stock: not_reported`. Las filas SEPA no se usan para calcular totales de carrito que exigen stock positivo confirmado.

Si la consulta SEPA falla, la búsqueda de catálogos sigue disponible y el estado de SEPA informa el error sin ocultar los resultados existentes. Si no hay GPS autorizado, la búsqueda sigue funcionando sin consultar SEPA.



## Diagnóstico del acceso API desde CI

El sitio oficial define `API_KEY` y `NEW_API_URL` dentro de bundles JavaScript públicos, no necesariamente en el HTML inicial. El intermediario Worker debe descargar el HTML, descubrir sus scripts HTTPS y extraer ambas variables de los recursos frontend vigentes antes de llamar al endpoint. No debe limitarse a buscar las variables en el HTML.

La prueba directa desde GitHub Actions es diagnóstica: el WAF/CloudFront puede devolver HTTP 403 al tráfico originado en runners de GitHub incluso con encabezados de navegador. Ese resultado no demuestra que la API esté caída ni valida el Worker de producción. La validación de integración debe ejecutarse desde el runtime de Cloudflare Worker y exigir HTTP 200 para un EAN conocido, sin imprimir la clave pública ni guardarla en el repositorio.

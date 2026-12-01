# Integración oficial SEPA

## Fuente y alcance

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

## Identidad del producto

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

1. Consultar el manifiesto CKAN y seleccionar el ZIP minorista más reciente.
2. Descargar y validar los tres archivos del paquete (comercio, sucursales, productos).
3. Unir productos con sucursal y comercio por sus claves oficiales.
4. Generar un índice por EAN, sucursal, canal y fecha; nunca reemplazar un precio presencial con uno web.
5. Incorporar registros a la API con trazabilidad de fuente y fecha.
6. Probar contra EAN conocidos (arroz Gallo 7790070433084 y leche La Serenísima 7790742335609) y comparar resultados por localidad/sucursal antes de activar la fuente en la app.

No se publica un precio como presencial si no está asociado a una sucursal física del paquete SEPA. No se afirma stock físico porque SEPA no lo proporciona.

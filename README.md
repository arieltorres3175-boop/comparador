# Comparador inteligente

Aplicación Flutter para comparar productos publicados en supermercados de Argentina y armar una lista propia.

## Qué hace esta versión de desarrollo

- Permite búsquedas por categoría o producto. La búsqueda textual prioriza únicamente productos cuyo nombre comienza con la primera palabra buscada (por ejemplo, «leche» no mezcla «dulce de leche» ni «chicle sin azúcar»).
- Muestra distintas marcas y presentaciones con nombre, EAN, imagen, precio publicado y enlace al producto cuando la tienda entrega esos datos. Las opciones se ordenan por menor precio y se pueden filtrar por marca.
- Agrupa ofertas de distintas cadenas únicamente cuando coincide el EAN. Los artículos sin EAN quedan separados para evitar comparaciones dudosas; no confunde productos parecidos con el mismo producto.
- Permite agregar el producto elegido a una lista local, cambiar cantidades y comparar el total por supermercado.
- La lista funciona como checklist para compras presenciales: permite marcar productos a medida que se agregan al carrito, conserva el progreso en el teléfono y comparte la lista con cantidades y EAN mediante el menú nativo del dispositivo.
- Marca como incompleto el total de una tienda cuando no se encontró alguno de los productos.
- Guarda la lista y los precios consultados en el teléfono.

## Perfil de compra y sucursales

- En el inicio se ofrece completar el perfil de compra; localidad, provincia y código postal se guardan en el dispositivo y pueden editarse más adelante.
- Se acepta código postal argentino de 4 dígitos, prefijo CPA de 5 caracteres o CPA completo de 8 caracteres.
- La ubicación se usa actualmente para consultar el directorio de sucursales verificadas. Todavía no filtra ni modifica los precios de los catálogos.
- La detección GPS sigue siendo opcional. Las sucursales solo aparecen si existen registros con fuente y verificación cargadas; una consulta sin resultados no significa que no haya supermercados en la zona.

## Cómo se consultan los catálogos

- **Jumbo, Disco, Vea, Carrefour, DIA y ChangoMás:** API pública de catálogo VTEX. **Coto:** buscador público de Coto Digital con sucursal de referencia `200`.
- La app Android y la versión web consultan el intermediario Cloudflare Worker configurado en `COMPARADOR_API_BASE_URL`.
- Las ofertas VTEX marcadas explícitamente como no disponibles o con stock cero se descartan; no se muestran como oportunidades de compra.
- La app realiza una solicitud independiente por supermercado. Cada una puede recorrer hasta 10 páginas de 50 resultados; los resultados exitosos se conservan y se muestran progresivamente.
- Si una tienda falla, se reintenta esa tienda hasta dos veces adicionales. Una búsqueda exitosa sin coincidencias no se reintenta.
- Separar las invocaciones evita que las consultas de otras cadenas consuman el límite de subsolicitudes de Cloudflare de una misma ejecución.

## Configuración de la versión web

1. Crear un Worker gratuito en Cloudflare.
2. Publicar el código de `worker/src/index.js` siguiendo `worker/README.md`.
3. Los workflows del repositorio usan actualmente `https://comparador-api.arieltorres3175.workers.dev` para Android, Web y diagnóstico.
4. Para compilar localmente, pasar `--dart-define=COMPARADOR_API_BASE_URL=https://comparador-api.arieltorres3175.workers.dev` a Flutter.

Si cambia el Worker de producción, actualizar la URL en los workflows y en el comando local.

## Límites que la app informa

- Los precios son los publicados en catálogos online en el momento de la consulta. Pueden variar por sucursal, código postal, canal de venta y disponibilidad.
- Coto usa una sucursal de referencia hasta que se incorpore la selección de sucursal del usuario.
- La comparación marca el menor precio publicado entre ofertas del mismo producto identificado por EAN y muestra las promociones de catálogo que cada cadena informa. Los beneficios bancarios, billeteras, topes, mínimos, exclusiones y reglas de acumulación todavía requieren una fuente verificable y una configuración de medios de pago del usuario.
- La lista compara los precios guardados al agregar cada producto; hay que volver a consultar antes de comprar para confirmar vigencia.
- No se inicia sesión, no se accede a cuentas de supermercados y no se agregan productos a carritos externos.

## Diagnóstico de precios

El caso de Leche Gándara a $0,55 se verificó contra las respuestas crudas de Jumbo, Disco y Vea: el vendedor informaba stock cero y disponibilidad falsa. Se filtran esas ofertas; no se aplica una conversión arbitraria de centavos. Ver [`docs/DIAGNOSTICO_PRECIOS.md`](docs/DIAGNOSTICO_PRECIOS.md).

## Motor de promociones (base de desarrollo)

El motor de promociones está conectado a la interfaz y consulta el Worker para aplicar únicamente registros verificados, vigentes y con evidencia. Distingue descuentos de góndola, beneficios financieros, reintegros y topes. Si falta un precio, el escenario queda incompleto y no se publica un total parcial. La cobertura nacional de promociones todavía no está completa: el recolector de Carrefour conserva evidencias para revisión y no las publica automáticamente; faltan fuentes verificadas para las demás cadenas. Los topes financieros se estiman suponiendo que no hubo consumo previo fuera de Comparador. Las reglas y pendientes están documentados en [`docs/ENGINE_PROMOCIONES.md`](docs/ENGINE_PROMOCIONES.md).

## Pruebas

- `worker/`: pruebas unitarias del intermediario y normalización de productos.
- `.github/workflows/catalog-smoke-test.yml`: diagnóstico de endpoints públicos de las siete cadenas y verificación de coincidencia por EAN.
- `.github/workflows/validate-pr.yml`: pruebas, análisis Flutter y compilación de APK/Web.

## Ejecutar localmente

Requiere Flutter 3.47.0 o superior (Dart 3.13.0 o superior).

```bash
flutter pub get
flutter run --dart-define=COMPARADOR_API_BASE_URL=https://comparador-api.arieltorres3175.workers.dev
```


## APK de validación y APK de publicación

- El artefacto `comparador-apk-validacion-debug-no-publicable` de CI es únicamente para comprobar compilación y pruebas. Usa la firma de depuración de Android; no debe instalarse como actualización ni distribuirse.
- La APK destinada a instalación y futuras actualizaciones debe salir exclusivamente de `.github/workflows/android-apk.yml`, firmada con la clave permanente `comparador-upload` y verificada con `apksigner`.
- La clave privada y sus contraseñas nunca se guardan en el repositorio. El workflow admite el secreto agrupado `ANDROID_SIGNING_CONFIG` o los cuatro secretos históricos `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD` y `ANDROID_KEY_ALIAS`.
- Antes de distribuir una actualización, hay que comparar la huella SHA-256 del certificado de la APK nueva con la de la versión ya instalada. Una compilación correcta no demuestra por sí sola que Android acepte la actualización.

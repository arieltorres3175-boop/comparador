# API de promociones (Cloudflare D1)

## Estado

La API tiene dos rutas nuevas:

- `GET /promociones?zona=...`: devuelve únicamente registros con `status = verified` y dentro de su vigencia.
- `POST /actualizar-promos`: recibe lotes autenticados y los guarda como `pending_review`. Nunca publica automáticamente lo recolectado.

El recolector de Carrefour sigue siendo una fuente de evidencia, no un verificador legal. Sus banners, OCR y textos deben revisarse antes de marcar una promoción como verificada.

## Preparar D1

La base D1 `comparador_db` ya está creada y conectada mediante el binding `DB` en `worker/wrangler.toml`. La migración `0001_promotions.sql` se aplica en la base remota desde la API de Cloudflare y se verifica consultando `sqlite_master`.

El secreto `PROMOTIONS_TOKEN` se guarda como secreto del Worker en Cloudflare. No debe ponerse en el código, en Flutter ni en el repositorio. No es necesario duplicarlo en GitHub Actions mientras el despliegue conserve los secretos del Worker.

## Contrato de ingestión

`POST /actualizar-promos` requiere:

- `Authorization: Bearer <PROMOTIONS_TOKEN>`
- `Content-Type: application/json`
- Un objeto `{"promotions":[...]}` con entre 1 y 200 registros.
- Cada registro requiere `id`, `retailer`, `zone` y `source_url` HTTPS.

El resto de los campos opcionales se conserva en `payload_json`; los campos normalizados incluyen mecánica, valor, vigencia, EAN, sucursal, canal, medio de pago, topes y evidencia. Los importes monetarios del contrato se expresan en centavos enteros.

La respuesta exitosa es `accepted_for_review`, con `published: 0`. La API no confía en un campo `verified` enviado por el recolector.

## Publicación

La lectura pública filtra por zona, vigencia y estado verificado. La verificación debe ser un proceso separado, con revisión humana de las bases legales y evidencia asociada. No marques como verificada una promoción solo porque el OCR detectó un porcentaje o un 2x1.

## Importante antes de conectar Flutter

El binding D1 y el secreto deben configurarse en el entorno real antes de desplegar estas rutas. La zona debe ser un identificador que el recolector haya seleccionado y confirmado en el sitio oficial; no se debe deducir una zona a partir de códigos VTEX no verificados.

## Revisión inteligente por vencimiento

La migración `0005_unlimited_promotion_caps.sql` agrega `cap_is_unlimited`. `cap_cents = NULL` por sí solo significa tope desconocido; solo `cap_is_unlimited = 1` representa un beneficio oficialmente declarado sin tope. El API devuelve `cap_is_unlimited` como booleano para que la app no confunda ausencia de datos con un tope ilimitado.

La migración `0003_promotion_source_schedule.sql` agrega un calendario por fuente, zona y sección. El workflow diario consulta primero `GET /programacion-promos` con un token OIDC de GitHub Actions. Esa consulta es una lectura rápida de D1 y **no abre el supermercado**. Solo devuelve URLs cuya `next_check_at` ya llegó.

Al guardar una captura, `POST /actualizar-promos` también recibe `sources`. Cada fuente conserva última lectura, vencimiento observado, recurrencias semanales/mensuales y motivo de la próxima revisión. Si no hay fecha explícita, se usa una revisión semanal de seguridad; nunca se inventa una vigencia.

Las promociones como “todos los miércoles y jueves de noviembre” se guardan con intervalo mensual y días de semana. Solo aplican esos días dentro de ese mes. Las fechas extraídas por OCR siguen siendo candidatas: permanecen `pending_review` hasta verificar las bases legales.

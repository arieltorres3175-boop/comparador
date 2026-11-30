# API de promociones (Cloudflare D1)

## Estado

La API tiene dos rutas nuevas:

- `GET /promociones?zona=...`: devuelve únicamente registros con `status = verified` y dentro de su vigencia.
- `POST /actualizar-promos`: recibe lotes autenticados y los guarda como `pending_review`. Nunca publica automáticamente lo recolectado.

El recolector de Carrefour sigue siendo una fuente de evidencia, no un verificador legal. Sus banners, OCR y textos deben revisarse antes de marcar una promoción como verificada.

## Preparar D1

Desde la carpeta `worker/`:

```bash
npx wrangler d1 create comparador-db
```

Copiá el `database_id` devuelto. Después agregá al `worker/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "comparador-db"
database_id = "PEGAR_DATABASE_ID_REAL"
```

No uses un ID inventado ni ejecutes una migración destructiva. El esquema inicial está versionado en `worker/migrations/0001_promotions.sql` y usa `CREATE TABLE IF NOT EXISTS`.

Primero probá localmente:

```bash
npx wrangler d1 execute comparador-db --local --file=./migrations/0001_promotions.sql
```

Cuando hayas revisado el resultado y confirmado la base correcta, aplicá en remoto:

```bash
npx wrangler d1 execute comparador-db --remote --file=./migrations/0001_promotions.sql
```

Luego guardá el secreto de ingestión en Cloudflare:

```bash
npx wrangler secret put PROMOTIONS_TOKEN
```

Usá el mismo valor como secreto `PROMOTIONS_TOKEN` en GitHub Actions. No lo pongas en el código, en Flutter ni en el repositorio.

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

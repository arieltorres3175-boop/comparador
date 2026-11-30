# Recolector de promociones — Carrefour (prototipo)

Este módulo es la primera etapa del recolector nacional de promociones de Comparador. Usa Node.js y Playwright para abrir la página pública de promociones de Carrefour, esperar la carga dinámica, recorrer la página, expandir controles visibles de «Ver legal» y registrar candidatos a promoción con su texto, imagen, enlace y contexto de zona.

## Qué hace

- Navega a `https://www.carrefour.com.ar/promociones` (se puede cambiar con `CARREFOUR_PROMOTIONS_URL`).
- Desplaza la página progresivamente hasta alcanzar varias rondas sin cambios o el límite configurado.
- Busca imágenes de tamaño compatible con banners y las agrupa con el texto visible de su contenedor.
- Intenta descargar imágenes servidas por el propio dominio Carrefour y guarda captura completa, HTML y JSON.
- Extrae solamente patrones explícitos del texto HTML: mecánicas como 3x2/4x3/2x1, porcentajes escritos, frases «segunda unidad», exclusiones «No incluye…» y rangos de fechas visibles.
- Marca todos los registros como `pending_review`. La extracción de imagen/OCR y la validación legal todavía no están implementadas.

## Ejecutar

Desde esta carpeta:

```bash
npm install
npx playwright install chromium
npm test
npm run collect:carrefour
```

Variables opcionales:

- `CARREFOUR_PROMOTIONS_URL`: URL de promociones.
- `CARREFOUR_ZONE`: zona a seleccionar si el sitio expone un selector HTML nativo con esa opción. Si el selector es personalizado o no coincide, el reporte lo indica y no simula una selección.
- `OUTPUT_DIR`: carpeta de salida.
- `MAX_SCROLL_STEPS`: máximo de desplazamientos (por defecto 60).
- `SCROLL_WAIT_MS`: espera entre desplazamientos (por defecto 900 ms).

La salida se guarda en `output/`:
- `carrefour-promotions.json`
- `carrefour-page.html`
- `carrefour-full-page.png`
- `evidence/`: imágenes originales descargadas cuando el host es Carrefour.

## Límites deliberados

- No inicia sesión, no envía formularios de compra, no agrega artículos al carrito, no elude CAPTCHA, controles de acceso ni bloqueos.
- No usa endpoints privados ni credenciales ajenas.
- La consulta se hace bajo demanda; no se programa todavía una recolección recurrente hasta revisar las condiciones de uso y los mecanismos permitidos por cada fuente.
- No asume que cada imagen sea una promoción ni que todo el texto de una tarjeta pertenezca a una sola oferta.
- No convierte banners en promociones aplicables automáticamente. Todo candidato queda pendiente de revisión.
- El selector de zona depende de cómo Carrefour implemente su interfaz; el reporte conserva si la selección fue posible y no inventa una localidad.

## Próximas etapas

1. Ejecutar contra Carrefour y ajustar selectores con el HTML real devuelto.
2. Implementar selección de zona y formato de tienda para los controles concretos del sitio.
3. Incorporar OCR local para banners sin texto accesible.
4. Abrir y asociar las bases legales a cada tarjeta, conservando el texto y URL de evidencia.
5. Incorporar un validador de fechas, condiciones, exclusiones, canales y acumulación.
6. Persistir datos verificados en el Worker/almacenamiento central y sumar conectores de otras cadenas.

Este prototipo no se conecta todavía a `ComparePage` ni modifica el motor de cálculo: primero debe demostrar cobertura y exactitud sobre las promociones reales de una zona.

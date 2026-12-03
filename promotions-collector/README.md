# Recolector de promociones — Carrefour

Primera etapa del recolector de promociones de Comparador. Usa Playwright para navegar la página pública, cargar contenido diferido, registrar los controles de zona, expandir secciones legales visibles y guardar evidencia de banners. Cuando Tesseract OCR está instalado, intenta leer el texto de las imágenes descargadas.

## Ejecución local

```bash
npm install
npx playwright install chromium
# Ubuntu/Debian:
sudo apt-get install tesseract-ocr tesseract-ocr-spa
npm test
npm run collect:carrefour
```

Variables:

- `CARREFOUR_PROMOTIONS_URL`: página pública a consultar.
- `CARREFOUR_ZONE`: nombre exacto o parcial de zona; la selección automática solo se realiza si Carrefour expone un selector nativo o un selector personalizado accesible y se confirma el valor seleccionado.
- `OUTPUT_DIR`: carpeta de salida.
- `MAX_SCROLL_STEPS`: máximo de desplazamientos (80 por defecto).
- `SCROLL_WAIT_MS`: espera entre desplazamientos (1100 ms por defecto).

## Recolección programada

El workflow `.github/workflows/collect-carrefour-promotions.yml` está preparado para captura programada y permite ejecuciones manuales con zona y URL. Para una prueba controlada, usar `workflow_dispatch` desde la rama `feat/buscador-supermercados-mvp` y elegir la zona exactamente como aparece en Carrefour. Las evidencias se guardan como artefacto de GitHub durante 30 días. El envío a D1 usa GitHub OIDC (sin secreto estático en GitHub) y está limitado actualmente a ese repositorio, workflow y rama de desarrollo; la ejecución programada en `main` no podrá autenticarse hasta que se actualice explícitamente esa política después de una futura autorización para integrar cambios.

## Salidas

- `carrefour-promotions.json`: candidatos, texto visible, OCR, zona solicitada/seleccionada, controles de zona detectados, enlaces y estado de verificación.
- `carrefour-page.html`: HTML observado.
- `carrefour-full-page.png`: captura de página completa.
- `evidence/`: imágenes descargadas desde HTTPS y hosts de Carrefour/VTEX permitidos.

## Reglas de calidad y límites

- Todos los candidatos enviados al backend quedan como `pending_review`; no se convierten automáticamente en descuentos aplicables. El endpoint responde `published: 0`.
- El OCR es una ayuda de extracción, no una validación legal. Los números y fechas detectados deben contrastarse con el texto legal.
- Si la zona no pudo seleccionarse, el reporte no atribuye la oferta a esa localidad. Una captura sin zona no equivale a cobertura nacional.
- Los controles de zona detectados se registran para implementar y ajustar el selector con evidencia real; no se hacen clics a ciegas en menús personalizados.
- Se guardan por separado los textos de secciones legales expandidas. Todavía requieren asociación inequívoca a cada banner y validación estructurada.
- No inicia sesión, no compra, no elude CAPTCHA ni controles de acceso y no consulta endpoints privados.
- Solo descarga imágenes HTTPS alojadas en dominios Carrefour o CDN VTEX permitidos.
- La captura produce evidencia; solo se intenta enviar al backend cuando la selección de zona fue confirmada. La carga se almacena como pendiente de revisión, no como promoción verificada ni aplicable.

## Próximas etapas

1. Ejecutar una recolección manual en la rama de desarrollo y revisar el artefacto real.
2. Ajustar la detección de tarjetas y asociar cada bloque legal a su banner mediante estructura DOM verificable.
3. Completar manualmente EAN, vigencia, mecánica, topes, canal, sucursal, exclusiones y acumulación solo cuando exista evidencia.
4. Implementar un circuito de aprobación explícita antes de cambiar un registro a `verified`.
5. Ampliar el recolector a otras cadenas sin inferir cobertura ni condiciones.

## Calendario de recolección

El workflow diario consulta primero `/programacion-promos?retailer=Carrefour`. Esa lectura consulta D1 y no abre Carrefour. Solo instala Chromium y navega si hay una fuente vencida. La primera fuente se registra mediante una ejecución manual con zona seleccionada y confirmada.

Cuando el banner indica “todos los miércoles de noviembre”, el extractor guarda el mes completo y el día de semana. El siguiente chequeo se programa para el vencimiento del bloque mensual. Si el banner no informa vigencia, el sistema aplica una revisión semanal de seguridad en lugar de inventar una fecha.

## Secciones recorridas en Carrefour

El recolector ahora puede recorrer por separado las páginas públicas de inicio, promociones, ofertas, folletos, el portal oficial de folletos y descuentos online. Cada sección guarda su propia evidencia, zona confirmada, fecha de vigencia y calendario de próxima revisión. El portal de folletos `folletos.carrefour.com.ar` está incluido en la lista explícita de dominios oficiales permitidos.

También navega controles de carrusel (flechas y puntos de paginación) con límites de interacciones para evitar bucles. Conserva las imágenes/textos encontrados en cada diapositiva y expande los legales visibles cuando están disponibles.


## Captura multifuente de supermercados, folletos y medios de pago

El comando `npm run collect:official-sources` recorre el registro de fuentes HTTPS oficiales definido en `src/source-registry.js`. Incluye páginas públicas de supermercados, folletos y legales, además de fuentes de bancos, MODO, Cuenta DNI y Mercado Pago. El workflow `collect-official-promotions.yml` programa una captura diaria y permite ejecución manual.

La captura conserva HTML/texto, documentos PDF, enlaces oficiales y una muestra limitada de imágenes. Usa extracción de texto PDF y OCR español/inglés para imágenes y PDFs escaneados. Cada documento registra hash, fecha de observación, URL final, estado HTTP, truncamiento, calidad de extracción y fallos. Los enlaces fuera de la lista de hosts permitidos se rechazan.

El intérprete `src/promotion-interpreter.js` identifica candidatos como 2x1, 3x2, segunda unidad con porcentaje, descuentos porcentuales, reintegros, fechas y menciones de medios de pago. Cada candidato conserva un fragmento de evidencia y queda siempre como `pending_legal_verification`, con `calculatorEligible: false`. La interpretación automática es una ayuda de clasificación, no una lectura legal completa: no autoriza descuentos ni inventa condiciones que no encontró.

**Límite importante:** esta etapa captura e interpreta candidatos, pero todavía no publica automáticamente promociones verificadas ni garantiza cobertura exhaustiva de todos los folletos/catálogos de cada cadena. Los límites de páginas, bytes, imágenes y profundidad hacen que el informe pueda quedar parcial. Una fuente sin texto extraíble, con OCR vacío, truncada o inaccesible debe figurar como parcial/fallida, nunca como revisada correctamente. Para habilitar un beneficio en el cálculo todavía hace falta asociar la evidencia legal completa y validar producto/EAN, sucursal/zona, canal, fechas inclusivas, medio de pago exacto, mínimo, tope, recurrencia, exclusiones y acumulación.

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
- `CARREFOUR_ZONE`: nombre exacto o parcial de zona; la selección automática solo se realiza si el sitio expone un selector HTML nativo coincidente.
- `OUTPUT_DIR`: carpeta de salida.
- `MAX_SCROLL_STEPS`: máximo de desplazamientos (80 por defecto).
- `SCROLL_WAIT_MS`: espera entre desplazamientos (1100 ms por defecto).

## Recolección programada

El workflow `.github/workflows/collect-carrefour-promotions.yml` ejecuta una captura diaria y permite ejecuciones manuales con zona y URL. Las evidencias se guardan como artefacto de GitHub durante 30 días.

## Salidas

- `carrefour-promotions.json`: candidatos, texto visible, OCR, zona solicitada/seleccionada, controles de zona detectados, enlaces y estado de verificación.
- `carrefour-page.html`: HTML observado.
- `carrefour-full-page.png`: captura de página completa.
- `evidence/`: imágenes descargadas desde HTTPS y hosts de Carrefour/VTEX permitidos.

## Reglas de calidad y límites

- Todos los candidatos quedan como `pending_review`; no se convierten automáticamente en descuentos aplicables.
- El OCR es una ayuda de extracción, no una validación legal. Los números y fechas detectados deben contrastarse con el texto legal.
- Si la zona no pudo seleccionarse, el reporte no atribuye la oferta a esa localidad. Una captura sin zona no equivale a cobertura nacional.
- Los controles de zona se inventarían para permitir implementar el selector específico con evidencia real; no se hacen clics a ciegas en menús personalizados.
- Se guardan por separado los textos de secciones legales expandidas. Todavía requieren asociación inequívoca a cada banner y validación estructurada.
- No inicia sesión, no compra, no elude CAPTCHA ni controles de acceso y no consulta endpoints privados.
- Solo descarga imágenes HTTPS alojadas en dominios Carrefour o CDN VTEX permitidos.
- La recolección diaria produce evidencia, no una base central sincronizada ni un servicio productivo. La persistencia y la cobertura de todas las localidades/cadenas son etapas siguientes.

## Próximas etapas

1. Revisar el artefacto real de una ejecución y ajustar la detección de tarjetas.
2. Implementar la selección de zona con los controles que Carrefour efectivamente exponga.
3. Asociar cada bloque legal a su banner mediante estructura DOM verificable.
4. Convertir las condiciones a un esquema común con vigencia, canal, sucursal, exclusiones, topes y acumulación.
5. Persistir promociones verificadas en el backend y ampliar a otras cadenas.

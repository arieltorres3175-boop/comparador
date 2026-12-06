# Captura de promociones bancarias y legales por supermercado

## Objetivo

El recolector debe navegar los sitios oficiales como una persona: entrar en promociones, seleccionar la modalidad de compra, revisar cada promoción y abrir su legal. La extracción de texto de la portada, por sí sola, no demuestra que se hayan consultado las ofertas disponibles.

## Dos familias de fuentes

1. **Comercio:** promociones propias, folletos, categorías, sucursales y legales publicados por cada cadena.
2. **Emisor o billetera:** campañas publicadas por bancos, Mercado Pago, MODO, Naranja X y otros proveedores. Se mantienen como fuentes separadas y se vinculan al comercio, sin duplicar beneficios.

## Perfil de navegación por cadena

Cada fuente puede definir un `navigationProfile` con:

- `purchaseModeLabels`: etiquetas exactas de modalidades que el bot debe seleccionar.
- `legalActionLabels`: textos exactos de los controles que abren los legales.
- `maxLegalActions`: límite de legales a abrir por estado.
- `navigationTimeoutMs` y `settleMs`: límites de navegación y espera.

Las fuentes de supermercados heredan un perfil genérico para modalidades habituales (local físico, presencial y online). Cada cadena puede sobrescribirlo cuando su sitio utiliza un recorrido propio. Carrefour tiene un perfil específico que intenta seleccionar la opción identificada como `Carrefour` y la modalidad `Online`, y abrir los controles `Ver legales` en cada estado.

Cada modalidad se vuelve a cargar desde la URL oficial antes de seleccionarla, para evitar que un filtro anterior contamine la evidencia del siguiente. Cada estado y cada legal se conserva como evidencia separada.

### Adaptador Coto

El recorrido de Coto parte del sitio oficial, entra en **Descuentos**, distingue **Sucursal/Sucursales** de **Online** y captura por separado los días de la semana detectados en el calendario. La página oficial `https://www.coto.com.ar/legales/` expone un botón **Todos (N)** que muestra el catálogo completo de legales (en la captura del usuario, 75). El listado se inyecta desde un iframe del mismo dominio; el recolector debe esperar a que existan tarjetas `.legal-card` dentro de `#dynamic-content` antes de activar **Todos (N)** y conservar la página completa con títulos y textos legales. El selector desplegable `Seleccionar legal para filtrar` se conserva como recorrido complementario. El botón **Legales Tarjeta TCI** abre otro dominio (`https://www.tarjetatci.com.ar/legales.html`), por lo que TCI se registra y captura como fuente oficial independiente, no como pestaña interna. También se conservan las exclusiones generales de Coto. La captura debe registrar si encontró el catálogo y qué contenido terminó extrayendo; no declarar exhaustividad sólo por haber hecho clic.

La modalidad de compra y el día se registran como contexto de la evidencia, no como condiciones inferidas. Si el filtro no se encuentra o no cambia el contenido, queda señalado como captura parcial y no se activa la promoción.

### Recorridos relevados en otros supermercados

Los recorridos no son intercambiables. Se registran como adaptadores separados y cada estado debe conservar su HTML, fecha de captura y legales relacionados.

- **Jumbo, Disco y Vea (Cencosud):** el hub oficial de descuentos diarios expone las vistas **Por día**, **Por banco**, **Cenco Pay** y **Planes de Financiación**. El bot debe capturar cada vista por separado, recorrer lunes a domingo cuando la vista lo permita y abrir el legal asociado a cada promoción. Además debe consultar los legales generales de cada marca. En Vea, las condiciones del sitio aclaran que las promociones online no necesariamente coinciden con las de tiendas físicas y que un descuento bancario puede reemplazar ofertas del sitio; el canal y la acumulabilidad deben quedar explícitos, no inferirse.
  - Jumbo: `https://www.jumbo.com.ar/descuentos-del-dia?type=por-banco`
  - Disco: `https://www.disco.com.ar/descuentos-del-dia?type=por-banco`
  - Vea: `https://www.vea.com.ar/descuentos-del-dia?type=por-banco`
  - Legales: `https://www.jumbo.com.ar/legales`, `https://www.disco.com.ar/legales`, `https://www.vea.com.ar/terminos-y-condiciones`

- **DIA:** el portal separa medios de pago/promociones, legales y ofertas. El recolector debe entrar en medios de pago, intentar distinguir tienda/sucursal de online, guardar las promociones y seguir cada legal. Si el contenido requiere sesión, JavaScript o una selección no accesible, debe quedar como captura parcial y no activar nada.
  - `https://diaonline.supermercadosdia.com.ar/medios-de-pago-y-promociones/`
  - `https://diaonline.supermercadosdia.com.ar/legales/`
  - `https://diaonline.supermercadosdia.com.ar/especial-ofertas/`

- **ChangoMás (Más Online):** la portada de promociones muestra tarjetas de beneficios (por ejemplo, Tarjeta IUDU y Mercado Pago) y un control **Detalles de la promoción**. El bot debe abrir cada detalle, extraer sus condiciones y seguir cualquier enlace a legales; además consultar el directorio de legales y las ofertas.
  - `https://www.masonline.com.ar/promociones`
  - `https://www.masonline.com.ar/prueba-legales`
  - `https://www.masonline.com.ar/masofertas-super`

- **La Anónima:** la página **Descuentos y financiación** organiza beneficios en pestañas **Por Días**, **Con Tarjeta La Anónima**, **Con tu Banco**, **Promociones** y **Beneficios**, y muestra días de semana y todos los días. Cada pestaña y tarjeta se debe capturar por separado, preservando región/sucursales, medio de pago, topes, mínimos y cuotas. El contenido oficial incluye campañas regionales y planes de cuotas, por lo que no se debe extender una oferta a todo el país.
  - `https://mobilenikappviews.laanonimaws.com/empresa/promociones-y-descuentos`

- **Makro:** el portal **Beneficios bancarios** publica promociones por día y sus textos legales en la misma página. Debe capturarse cada tarjeta y legal completo; distinguir descuentos de billetera, límites por categoría y planes de cuotas, incluyendo CFT/TNA/TEA y productos seleccionados.
  - `https://makro.com.ar/beneficios-bancarios/`
  - `https://makro.com.ar/condiciones/`

- **Cooperativa Obrera:** la página **Financiación y Promos Bancarias** presenta imágenes de bancos que abren sus condiciones. El recolector debe abrir cada imagen/enlace de banco y conservar sus legales; las condiciones publicadas indican beneficios exclusivos para asociados y no acumulables salvo indicación expresa.
  - `https://www.cooperativaobrera.coop/financiacion-y-promos-bancarias`

El recolector debe tratar estos recorridos como perfiles de navegación independientes. La configuración de pestañas sólo sirve si el control se encuentra y el contenido cambia; si no, registrar el fallo. No asumir que una captura de la pestaña actual cubre las restantes ni que un banner de home equivale al legal.

## Evidencia y activación

Para cada documento se conserva URL solicitada/final, fecha de captura, hash, HTML, texto extraído, estado de renderizado, links oficiales descubiertos y fallos. Los legales abiertos en cuadros de diálogo se guardan junto con el estado que los originó.

El intérprete produce **candidatos**, no promociones activas. Una promoción sólo puede habilitarse después de verificar el texto legal completo y estructurar, como mínimo:

- vigencia y días/horarios;
- comercio, sucursales, canal y región;
- medio de pago, emisor, tarjeta/cuenta y modalidad (QR, saldo, débito, crédito);
- porcentaje, base de cálculo, descuento inmediato o reintegro;
- mínimo de compra y tope (incluido el caso explícito sin tope);
- productos, marcas, categorías y exclusiones;
- acumulación, requisitos y plazo/destino del reintegro.

Los datos desconocidos permanecen desconocidos: no se completan por inferencia. La cobertura total no se declara mientras no esté demostrada.

## Alcance actual y siguientes adaptadores

El registro ya contempla Carrefour, Coto, Jumbo, Disco, Vea, DIA, ChangoMás, Makro y La Anónima, además de fuentes de bancos y billeteras. El perfil genérico permite descubrir etiquetas habituales, pero cada cadena requiere pruebas reales de su recorrido, sus legales y sus filtros. Un sitio sin controles accesibles, un legal en PDF o una promoción cargada por JavaScript debe generar evidencia de captura parcial/revisión, no una promoción inventada.

El workflow de validación captura Carrefour en sus dos directorios oficiales, conserva artefactos y ejecuta pruebas. No publica promociones ni activa beneficios en el calculador.

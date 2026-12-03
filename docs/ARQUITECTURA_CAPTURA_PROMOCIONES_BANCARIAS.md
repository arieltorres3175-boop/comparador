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

El recorrido de Coto parte del sitio oficial, entra en **Descuentos**, distingue **Sucursal/Sucursales** de **Online** y captura por separado los días de la semana detectados en el calendario. La página oficial de legales `https://www.coto.com.ar/legales/` tiene un selector para consultar los legales; el recolector selecciona cada opción disponible y guarda una captura independiente. También conserva las exclusiones generales que aparecen en esa página.

La modalidad de compra y el día se registran como contexto de la evidencia, no como condiciones inferidas. Si el filtro no se encuentra o no cambia el contenido, queda señalado como captura parcial y no se activa la promoción.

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

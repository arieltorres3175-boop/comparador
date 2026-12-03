# Motor de promociones: reglas y límites actuales

Esta etapa incorpora un núcleo de cálculo Dart independiente de la interfaz y de los conectores de supermercados.

## Qué calcula

- Precio base por EAN exacto, tienda y observación de precio; por defecto, descarta precios de más de siete días o fechados en el futuro.
- Promociones de góndola 2x1, 3x2, descuento en segunda unidad, porcentaje directo y monto fijo por unidad.
- Vigencia inclusiva por fecha calendario: la fecha de fin impresa también es válida durante todo ese día. Los registros con fecha final anterior al día actual se omiten silenciosamente; los futuros se conservan para planificar compras próximas. También se respetan días de semana, canal, sucursal y membresía.
- Mínimo de compra para promociones de góndola.
- Beneficios financieros por tienda y medio de pago, con mínimo elegible, porcentaje, tope y consumo previo del período.
- Un beneficio sin tope solo se representa como ilimitado cuando la fuente legal lo declara expresamente; un tope ausente o desconocido sigue siendo incompleto y no se aplica.
- Diferencia entre descuento inmediato (reduce el pago en caja) y reintegro posterior (no reduce lo pagado en caja).
- Comparación de una compra alternativa a lo largo de siete días. Se recomienda el menor costo final; ante empate, se prioriza la fecha más próxima. Un día posterior solo se recomienda si los descuentos financieros aplicables reducen realmente el costo final.
- Lista incompleta explícita: si falta un precio, no se publica un total ni un ganador.

## Decisiones de seguridad del cálculo

1. Los precios usados en el cálculo deben tener una observación de hasta siete días; el límite es configurable.
2. Los productos se identifican por EAN exacto; no se comparan nombres parecidos.
3. Las líneas repetidas del mismo EAN se consolidan antes de aplicar promociones por cantidad.
4. Ante varias promociones de góndola para el mismo producto se elige la de mayor ahorro; no se acumulan entre sí.
5. Las promociones financieras se evalúan individualmente y se elige la mejor. No se supone acumulación entre bancos, billeteras o beneficios.
6. Solo se aplican promociones marcadas como verificadas y con URL HTTPS y fecha de verificación. Si falta esa evidencia, se ignoran.
7. Si el canal no está especificado, no se aplican promociones exclusivas online o presenciales.
8. Los topes se descuentan usando una clave de período explícita. Si el usuario no informa consumo previo, el resultado debe mostrarse como estimación sin garantizar el tope disponible.
9. La simulación semanal mantiene los precios observados y cambia la fecha para evaluar vigencias. La fecha de fin es inclusiva; no se informa al cliente sobre promociones ya fuera de vigencia. No predice precios futuros ni representa siete compras acumulativas.
10. Un precio de catálogo no demuestra stock real en la sucursal elegida. La selección de sucursal y disponibilidad todavía deben integrarse con los conectores.

## Lo que todavía no se debe presentar como funcional

- No hay todavía un recolector verificado de promociones bancarias o de góndola para todas las cadenas.
- No hay todavía perfiles completos de tarjetas, billeteras, membresías ni consumo de topes dentro de la app.
- No se resuelve todavía la compra dividida entre supermercados ni se calculan traslados.
- El motor todavía no está conectado a la pantalla de lista: esta entrega es una base de dominio testeable, no una función visible terminada.
- La fuente y la vigencia de cada promoción deben verificarse antes de mostrarla como beneficio confirmado.

## Próximo orden de integración

1. Corregir y verificar los precios anómalos con muestras crudas del catálogo VTEX para el mismo EAN.
2. Adaptar los precios observados del conector al modelo `CatalogPrice`, conservando fuente, fecha, sucursal y disponibilidad.
3. Incorporar carga y revisión de promociones con evidencia, fecha de consulta y reglas completas.
4. Integrar perfiles de medios de pago y topes sin almacenar números de tarjetas ni credenciales.
5. Conectar el optimizador a la lista y mostrar pago en caja, reintegro, costo efectivo y datos faltantes.
6. Agregar pruebas de integración y escenarios de extremo a extremo antes de publicar.

## Pruebas

Los tests de `promotion_calculator_test.dart` y `weekly_optimizer_test.dart` cubren cantidades, fechas inclusivas, EAN duplicados, listas incompletas, topes, reintegros y alternativas de siete días.

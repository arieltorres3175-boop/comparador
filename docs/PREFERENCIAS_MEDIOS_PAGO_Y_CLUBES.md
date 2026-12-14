# Preferencias de medios de pago y programas de beneficios

## Objetivo

La comparación debe seguir siendo útil aunque la persona no configure tarjetas ni beneficios de supermercados. La configuración es opcional y no debe pedir números de tarjeta, DNI, claves, CBU ni credenciales bancarias.

## Decisión de producto

Separar el **universo de promociones verificadas** de las **preferencias del comprador**.

- Si la persona no configuró preferencias, Comparador explora todas las promociones verificadas que correspondan al supermercado, zona/sucursal, canal, fecha y productos. Debe mostrar cuál sería la alternativa más conveniente y explicar qué medio de pago o qué beneficio de supermercado se necesita. Se presenta como oportunidad potencial, nunca como un beneficio propio confirmado.
- Si la persona eligió preferencias, el ranking principal se limita a las opciones seleccionadas. Las demás promociones verificadas pueden seguir visibles en una sección secundaria «Otras promociones disponibles», identificadas como no incluidas en sus preferencias.
- Debe existir una opción explícita «Todos» y otra «Elegir los míos». No inferir «Todos» a partir de una lista vacía: guardar un modo de selección explícito para que una configuración vacía no cambie accidentalmente de significado.
- Si no hay promociones verificadas aplicables, mostrar precios sin descuento financiero y explicar que no se encontró un beneficio confirmado. Nunca inventar un porcentaje ni extrapolar una promoción vencida.

## Configuración sencilla

### 1. Medios de pago

En «Medios de pago» ofrecer:

- **Todos los medios de pago** (opción inicial y recomendada).
- **Elegir los míos**.

En el modo de selección, organizar el catálogo por grupos con búsqueda y selección múltiple:

1. Billeteras y QR: Mercado Pago, Cuenta DNI, Personal Pay y otras que tengan beneficios verificados.
2. Bancos: Banco Nación, Provincia, Galicia, Santander, BBVA, Macro y los demás emisores detectados en fuentes oficiales.
3. Tarjetas: Visa, Mastercard, American Express, Naranja X y otras marcas/ productos detectados.

Los grupos permiten seleccionar todos los elementos del grupo, pero una selección amplia no debe convertirse en una coincidencia indiscriminada. La promoción se aplica solo cuando coincide el instrumento exacto exigido por sus legales.

### 2. Beneficios de supermercados

Usar el rótulo visible **«Beneficios de supermercados»**. Es más claro y abarcador que «Clubes de beneficios», «Fidelidad» o «Beneficios de comunidad»: no todos los programas tienen la palabra comunidad en su nombre. Debajo del rótulo, mostrar una ayuda breve: «Elegí los programas que usás, como Comunidad Coto, Mi Carrefour o Jumbo Más». Ofrecer:

- **Todos los beneficios**.
- **Elegir los míos**.

El catálogo debe ser dinámico y basado en programas detectados/verificados por cadena. No asumir que todos los supermercados tienen un programa propio ni que todos los programas tienen el mismo alcance. La primera matriz de programas a contemplar, según información oficial localizada, es:

| Cadena / formato | Programa | Alcance conocido |
|---|---|---|
| Coto | Comunidad Coto | Beneficios exclusivos para miembros en Coto y Coto Digital. |
| Carrefour | Mi Carrefour | Programa de beneficios de Carrefour; validar cada promoción y canal. |
| Jumbo | Jumbo Más | Programa Cencosud para compras Jumbo y Disco, presencial y online. |
| Disco | Jumbo Más | Comparte el programa Jumbo Más con Jumbo; no crear un club Disco separado sin evidencia oficial. |
| Vea | Vea Ahorro | Programa Cencosud propio para Vea. |
| DIA | ClubDIA | Tarjeta física/digital o DNI asociado; cupones personalizados y beneficios exclusivos. |

Esta lista es el primer conjunto respaldado, no una afirmación de cobertura completa. Para ChangoMás, Maxi Consumo, Makro, La Anónima, Cooperativa Obrera y otras cadenas del proyecto, investigar fuentes oficiales y registrar «sin programa propio verificado» hasta encontrar evidencia. No inventar nombres ni reutilizar un programa de otra cadena.

Los programas pueden exigir identificación distinta (DNI, tarjeta física/digital, token, cuenta/app o cupón). Modelar el requisito por programa y por promoción; no pedir ni almacenar números de socio, DNI, códigos de tarjeta, tokens, contraseñas ni credenciales en Comparador. Para la personalización basta con que el usuario indique qué programas utiliza.

No pedir número de socio ni credenciales. Guardar solamente la selección del programa. Si una promoción exige identificación o escaneo de la cuenta en caja, explicar ese requisito.

## Reglas de cálculo

1. Evaluar promociones verificadas por fecha, día de semana, vigencia, sucursal/zona, canal, productos incluidos/excluidos, mínimo de compra, tope y período del tope.
2. Mantener relaciones obligatorias. Por ejemplo, «Santander + MODO» es una combinación de requisitos cuando así lo establece el legal, no dos medios alternativos.
3. No combinar automáticamente descuentos de góndola, programa, banco y billetera. La acumulación solo se permite cuando las condiciones oficiales lo confirman.
4. Modelar por separado el descuento inmediato y el reintegro posterior; mostrar importe en caja y costo efectivo estimado por separado.
5. En modo «Todos», simular alternativas independientes (cada combinación permitida de medio de pago y programa) y rankearlas. No sumar todos los beneficios/medios como si una persona pudiera usar todos simultáneamente.
6. Si se desconoce un tope, una condición de acumulación o una relación entre banco y billetera, no aplicar el descuento en el total. Mostrar la promoción como condición pendiente de confirmar.
7. Una recomendación de día solo puede atribuirse a una promoción si existe al menos un beneficio verificado que cambia el total de esa alternativa. Si todos los días dan el mismo total, no inventar un «día recomendado».

## Presentación de resultados

Cada alternativa debe identificar:

- Supermercado y día.
- Precio publicado y antigüedad de los precios.
- Medio de pago exacto requerido (banco, tarjeta, billetera y relación entre ellos).
- Programa o beneficio de supermercado requerido, si corresponde.
- Porcentaje/importe, mínimo, tope, vigencia y condiciones de acumulación conocidas.
- Total a pagar en caja y reintegro/costo efectivo estimado por separado.
- En modo «Todos»: leyenda «Oportunidad disponible; requiere este medio/programa».
- En modo «Mis medios»: leyenda «Coincide con tus preferencias», sin afirmar que se conoce el saldo del tope mensual consumido fuera de Comparador.

## Persistencia y privacidad

- Preferencias locales editables desde el inicio y desde Ajustes.
- Persistir dos estados independientes: modo de medios de pago (todos/elegidos) y modo de beneficios de supermercados (todos/elegidos), además de los IDs seleccionados.
- No almacenar datos financieros sensibles ni iniciar sesión en bancos/billeteras.
- Los catálogos de opciones deben crecer desde las fuentes y promociones oficiales; evitar listas manuales de cientos de combinaciones.

## Criterios de aceptación

- Instalación nueva sin configuración: muestra promociones verificadas de todos los medios y beneficios de supermercados disponibles, con requisitos visibles.
- Selección de uno o más medios: el ranking principal usa solo esos medios; las otras oportunidades permanecen identificables en segundo plano.
- Selección de «Todos» vuelve a explorar el universo completo.
- Selección de beneficios de supermercados funciona de manera independiente de medios de pago.
- «Santander + MODO» no se interpreta como Santander solo ni MODO solo si el legal exige ambos.
- Una promoción con tope desconocido, vigencia vencida o acumulación no probada no reduce el total.
- Los tests cubren modo todos, modo seleccionado, beneficios de supermercados independientes, combinaciones obligatorias, topes y reintegros.
- La UI no muestra un descuento financiero si el motor no lo aplicó realmente.

## Alcance y cautelas

Este documento define el comportamiento esperado para la próxima implementación. No publica promociones, no cambia el estado de revisión de candidatos y no modifica la captura ni la lógica específica de Coto. La existencia de Jumbo Más, Comunidad Coto, Mi Carrefour u otros nombres debe confirmarse contra las páginas oficiales antes de habilitarlos en producción.

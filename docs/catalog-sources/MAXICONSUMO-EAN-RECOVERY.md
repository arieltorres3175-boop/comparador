# Maxiconsumo: recuperación y validación de EAN

## Hallazgo de fuentes oficiales

La ficha pública de producto de Maxiconsumo expone SKU, marca y atributos técnicos, pero la muestra revisada no expuso EAN/GTIN ni cantidad de unidades por bulto. La búsqueda avanzada oficial incluye un campo «Código de barras», pero eso permite buscar a partir de un código conocido; no demuestra que el sitio permita exportar el EAN desde el SKU.

Los folletos PDF oficiales son una fuente adicional útil: algunos bloques de producto publican simultáneamente «EAN» y «Cod. Interno». En esos bloques el código interno puede servir como clave candidata para enlazar con el SKU del catálogo, siempre que el nombre y la presentación coincidan exactamente. No se debe tratar el código interno como EAN.

## Flujo de evidencia implementado

1. Leer texto previamente extraído de un PDF cuya URL pertenezca a `www.maxiconsumo.com/media/pdf_files/`.
2. Extraer EAN/GTIN únicamente cuando aparece etiquetado explícitamente y pasa el dígito verificador.
3. Asociarlo al código interno solo dentro del mismo bloque de producto.
4. Marcar como ambiguos códigos repetidos que apunten a más de un EAN.
5. Exigir coincidencia exacta de código y nombre normalizado contra la ficha pública actual.
6. Mantener `calculatorEligible:false`: una coincidencia documental aislada no basta para habilitar comparación.

## Limitaciones que siguen abiertas

- No se confirmó un feed público de Maxiconsumo que entregue EAN y unidades por bulto.
- La búsqueda avanzada por código de barras no es, por sí sola, un mecanismo de recuperación inversa desde SKU.
- Los folletos pueden ser antiguos, tener alcance geográfico limitado o mostrar códigos internos para varias presentaciones.
- El número de unidades por bulto debe obtenerse de un dato explícito de la ficha, fabricante o fuente oficial; no inferirlo del precio por bulto.
- Los precios web son exclusivos de la web y la página informa que las promociones bancarias con tarjetas de crédito no son válidas pagando online. No combinar esas promociones con precios web salvo confirmación legal específica.

## Estado de seguridad

Este módulo produce candidatos de evidencia para revisión. No activa precios, stock, promociones ni elegibilidad de cálculo; no escribe en sistemas del comercio.

## Evidencia documental concreta (solo como prueba de extracción)

En el folleto oficial publicado el 15/12/2025 se observa un bloque de Sensodyne que publica juntos:
- «SENSODYNE BLANQUEADOR EXTRA FRESH x 90g»
- EAN «7896015520045»
- «Cod. Interno: 20065»

Se incorporó un test con ese extracto para comprobar el parser contra una estructura documental real. Es evidencia histórica, no una fuente de precio vigente. No se usa para asignar EAN a otros SKUs ni presentaciones.

En cambio, el folleto consultado para leche «PRIMERA MARCA UAT» enumera códigos internos 26390, 25368, 27138 y 27139 sin EAN en ese bloque. Por eso el producto vivo de leche SKU 25366 sigue sin correspondencia EAN y no se habilita para comparación.

# Directorio de sucursales: fuentes oficiales y estado de verificación

Este inventario alimenta el directorio geográfico de sucursales. No reemplaza ni modifica el sistema de captura de precios, legales o promociones.

## Regla de publicación

Una sucursal solo puede mostrarse en Comparador cuando:
- proviene de una fuente oficial identificable;
- tiene nombre, dirección y localidad;
- tiene coordenadas geográficas válidas;
- la dirección y las coordenadas fueron verificadas;
- su registro tiene `status = 'verified'` y `verified_at` informado.

Los registros importados se mantienen en `pending_review`. Estar en esta lista de cadenas habilitadas para recibir registros no significa que la cadena tenga sucursales cargadas ni que esté visible para usuarios.

## Fuentes oficiales localizadas

| Cadena | Fuente oficial | Datos visibles/localizados | Estado de integración |
|---|---|---|---|
| Coto | https://www.coto.com.ar/sucursales/ | Listado por zonas, número, nombre y dirección de sucursal; incluye Castelar (Santa Rosa 1753). | Fuente oficial localizada; falta automatizar extracción completa y geocodificar/verificar cada registro. |
| Vital | https://www.vital.com.ar/sucursales/ | Página oficial declara 21 sucursales y publica selector por zonas, direcciones y horarios; mapa basado en Leaflet. | Fuente oficial localizada; falta extraer los datos estructurados y geocodificar/verificar cada registro. |

## Cadenas habilitadas para recepción, pendientes de fuente oficial estructurada

Carrefour, Jumbo, Disco, Vea, ChangoMás, DIA, La Anónima, Libertad, Cooperativa Obrera, Toledo, Átomo, El Nene, MaxiConsumo, Makro, Diarco, Yaguar y Nini.

Para cada una se debe localizar el localizador oficial o catálogo de sucursales y comprobar que los datos puedan extraerse de forma estable. No se deben completar direcciones ni coordenadas mediante suposiciones.

## Flujo de incorporación

1. Obtener el listado desde la fuente oficial de la cadena.
2. Normalizar nombre, dirección, localidad, provincia y código postal cuando exista.
3. Geocodificar cada dirección dentro de Argentina.
4. Verificar que el punto geográfico corresponda a la dirección publicada; si hay ambigüedad, dejar pendiente.
5. Importar con estado `pending_review`.
6. Publicar solo después de la revisión, con coordenadas y fecha de verificación.
7. La consulta de cercanía calcula distancia desde el GPS o desde la localidad elegida y descarta sucursales fuera del radio configurado (30 km por defecto).

## Importante

La búsqueda de cercanía no debe mostrar cadenas enteras ni sucursales de otras localidades por coincidencia de texto. El resultado se compone exclusivamente de sucursales verificadas dentro del radio. La disponibilidad de precios/promociones para una sucursal debe mostrarse por separado: una dirección verificada no garantiza que el precio online sea el precio de salón.

import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../lib/services/catalog_service.dart';
import '../lib/services/pricing_models.dart';

void main() {
  const ean = '7793913013467';

  test('StoreOffer conserva el tratamiento explícito de promociones del origen', () {
    final embedded = StoreOffer.fromJson({
      'store': 'Carrefour',
      'name': 'Pañales',
      'price': 45705.39,
      'ean': '7790000000001',
      'promotion_treatment': 'identified_embedded_promotions',
      'embedded_promotion_ids': ['carrefour-pampers-40'],
    });
    expect(embedded.promotionTreatment,
        PricePromotionTreatment.identifiedEmbeddedPromotions);
    expect(embedded.embeddedPromotionIds, {'carrefour-pampers-40'});
    expect(StoreOffer.fromJson(embedded.toJson()).promotionTreatment,
        PricePromotionTreatment.identifiedEmbeddedPromotions);
    expect(StoreOffer.fromJson(embedded.toJson()).embeddedPromotionIds,
        {'carrefour-pampers-40'});

    final clean = StoreOffer.fromJson({
      'store': 'Jumbo',
      'name': 'Arroz',
      'price': 1000,
      'promotionTreatment': 'confirmedNoEmbeddedPromotions',
    });
    expect(clean.promotionTreatment,
        PricePromotionTreatment.confirmedNoEmbeddedPromotions);

    final unknown = StoreOffer.fromJson({
      'store': 'DIA',
      'name': 'Leche',
      'price': 1200,
    });
    expect(unknown.promotionTreatment, PricePromotionTreatment.unknown);
  });

  test('agrupa por EAN y consulta Coto por nombre cuando recibe un EAN', () async {
    String? cotoQuery;
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        cotoQuery = request.url.queryParameters['Ntt'];
        final coto = {
          'contents': [
            {
              'Main': [
                {},
                {},
                {
                  'contents': [
                    {
                      'records': [
                        {
                          'records': [
                            {
                              'attributes': {
                                'sku.activePrice': ['2500.000000'],
                                'sku.listPrice': ['2700.000000'],
                                'product.eanPrincipal': [ean],
                                'sku.displayName': ['Arroz con leche Tregar 180 g'],
                                'product.largeImage.url': ['https://images.example/coto.jpg'],
                                'product.dtoDescuentos': ['[]'],
                              },
                              'detailsAction': {
                                'recordState': '/arroz-con-leche/_/A-123?',
                              },
                            }
                          ],
                        }
                      ],
                    }
                  ],
                }
              ],
            }
          ],
        };
        return http.Response(jsonEncode(coto), 200);
      }

      final isCarrefour = request.url.host == 'www.carrefour.com.ar';
      final product = [
        {
          'productId': 'test-product',
          'productName': 'Arroz con leche Tregar con dulce de leche 180 g',
          'brand': 'Tregar',
          'link': '/arroz-con-leche-tregar/p',
          'items': [
            {
              'itemId': 'test-sku',
              'name': '180 g',
              'ean': isCarrefour ? '7790000000000' : ean,
              'images': [
                {'imageUrl': 'https://images.example/product.jpg'}
              ],
              'sellers': [
                {
                  'commertialOffer': {
                    'Price': 2500,
                    'ListPrice': 2700,
                    'AvailableQuantity': 5,
                  }
                }
              ],
            }
          ],
        }
      ];
      return http.Response(jsonEncode(product), 206);
    });

    final service = CatalogService(client: client);
    final result = await service.search(ean);

    expect(result.stores, hasLength(7));
    final exact = result.products.firstWhere((product) => product.ean == ean);
    expect(exact.offers, hasLength(6));
    expect(exact.comparableByEan, isTrue);
    expect(exact.offers.every((offer) => offer.price == 2500), isTrue);
    expect(result.products, hasLength(1));
    expect(
      result.products.expand((product) => product.offers)
          .every((offer) => offer.ean == ean),
      isTrue,
    );
    expect(cotoQuery, contains('Arroz con leche Tregar'));

    service.close();
  });

  test('conserva el precio publicado y separa el stock cero del precio', () async {
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      return http.Response(jsonEncode([
        {
          'productName': 'Leche con stock cero 1 litro',
          'brand': 'Marca A',
          'items': [
            {
              'ean': '7790000000301',
              'name': '1 litro',
              'images': [],
              'sellers': [
                {'commertialOffer': {
                  'Price': 5000,
                  'AvailableQuantity': 0,
                  'IsAvailable': false,
                }}
              ],
            }
          ],
        },
        {
          'productName': 'Leche con stock no informado 1 litro',
          'brand': 'Marca B',
          'items': [
            {
              'ean': '7790000000302',
              'name': '1 litro',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 5200}}
              ],
            }
          ],
        },
      ]), 206);
    });

    final service = CatalogService(client: client);
    final result = await service.search('leche');

    final zeroStock = result.products.singleWhere(
      (product) => product.ean == '7790000000301',
    );
    expect(zeroStock.offers, hasLength(6));
    expect(zeroStock.offers.every((offer) => offer.price == 5000), isTrue);
    expect(zeroStock.offers.every((offer) => offer.stock == 0), isTrue);
    final unknownStock = result.products.singleWhere(
      (product) => product.ean == '7790000000302',
    );
    expect(unknownStock.offers, hasLength(6));
    expect(unknownStock.offers.every((offer) => offer.price == 5200), isTrue);
    expect(unknownStock.offers.every((offer) => offer.stock == null), isTrue);

    service.close();
  });

  test('corrige el error de presentación de 21lt solo para el EAN confirmado', () {
    expect(
      catalogDisplayName('7790742335401', 'Leche UAT La Serenísima Descremada 21lt'),
      'Leche UAT La Serenísima Descremada 1 lt',
    );
    expect(
      catalogDisplayName('7790000000000', 'Leche descremada 21 lt'),
      'Leche descremada 21 lt',
    );
  });

  test('SEPA conserva una oferta de canal desconocido como no verificada', () async {
    const requestedEan = '7790000000999';
    final client = MockClient((request) async {
      if (request.url.path == '/search') {
        final store = request.url.queryParameters['store'] ?? 'Comercio';
        return http.Response(jsonEncode({
          'stores': [{'store': store, 'ok': true, 'status': 200}],
          'products': [],
        }), 200);
      }
      if (request.url.path == '/sepa/producto') {
        return http.Response(jsonEncode({
          'ean': requestedEan,
          'branches': [{
            'retailer': 'Carrefour',
            'productName': 'Leche prueba 1 litro',
            'price': 1234.50,
            'channel': 'unclassified_source_value',
            'branchName': 'Sucursal de prueba',
            'address': 'Av. Ejemplo 123',
            'locality': 'Castelar',
            'province': 'Buenos Aires',
          }],
        }), 200);
      }
      return http.Response('Not found', 404);
    });
    final service = CatalogService(
      client: client,
      apiBaseUrl: 'https://api.example.test',
    );

    final result = await service.search(
      requestedEan,
      latitude: -34.65,
      longitude: -58.64,
    );
    final sepaOffer = result.products.single.offers.singleWhere(
      (offer) => offer.source == 'SEPA',
    );

    expect(sepaOffer.price, 1234.50);
    expect(sepaOffer.priceType, isNull);
    expect(sepaOffer.salesChannel, PromotionChannel.unknown);
    expect(sepaOffer.branchLabel, contains('Canal y stock no clasificados'));

    service.close();
  });

  test('SEPA conserva precios con canal desconocido sin clasificarlos como online', () {
    expect(sepaPriceType('in_store'), 'in_store');
    expect(sepaPriceType('online'), 'online_default_channel');
    expect(sepaPriceType(null), isNull);
    expect(sepaPriceType(''), isNull);
    expect(sepaPriceType('unknown'), isNull);
  });

  test('reconoce stock cero también cuando llega como texto desde la API', () {
    final zeroStock = StoreOffer.fromJson({
      'store': 'Vea',
      'name': 'Leche',
      'price': 1200,
      'stock': '0',
    });

    expect(zeroStock.stock, 0);
    expect(lowestPublishedPrice([zeroStock])?.price, 1200);
  });

  test('filtra precios de lista en unidades incorrectas recibidos del Worker antiguo', () {
    final jumbo = StoreOffer.fromJson({
      'store': 'Jumbo',
      'name': 'Leche de prueba',
      'price': 950,
      'listPrice': 78512,
    });
    final disco = StoreOffer.fromJson({
      'store': 'Disco',
      'name': 'Leche de prueba',
      'price': 950,
      'listPrice': 78512,
    });
    final vea = StoreOffer.fromJson({
      'store': 'Vea',
      'name': 'Leche de prueba',
      'price': 950,
      'listPrice': 78512,
    });
    final carrefour = StoreOffer.fromJson({
      'store': 'Carrefour',
      'name': 'Leche de prueba',
      'price': 950,
      'listPrice': 1100,
    });

    expect(jumbo.listPrice, isNull);
    expect(disco.listPrice, isNull);
    expect(vea.listPrice, isNull);
    expect(carrefour.listPrice, 1100);
  });

  test('una búsqueda genérica devuelve varias opciones', () async {
    final requestedRanges = <String>[];
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      requestedRanges.add(request.url.queryParameters['_to'] ?? '');
      final products = [
        {
          'productName': 'Leche entera marca A 1 litro',
          'brand': 'Marca A',
          'link': '/leche-a/p',
          'items': [
            {
              'ean': '7790000000001',
              'name': '1 litro',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 1800, 'ListPrice': 1800}}
              ],
            }
          ],
        },
        {
          'productName': 'Leche descremada marca B 1 litro',
          'brand': 'Marca B',
          'link': '/leche-b/p',
          'items': [
            {
              'ean': '7790000000002',
              'name': '1 litro',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 2100, 'ListPrice': 2100}}
              ],
            }
          ],
        },
        {
          'productName': 'Dulce de leche clásico 400 g',
          'brand': 'Marca C',
          'link': '/dulce-de-leche/p',
          'items': [
            {
              'ean': '7790000000003',
              'name': '400 g',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 1900, 'ListPrice': 1900}}
              ],
            }
          ],
        },
        {
          'productName': 'Chicle sin azúcar',
          'brand': 'Marca D',
          'link': '/chicle/p',
          'items': [
            {
              'ean': '7790000000004',
              'name': 'unidad',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 500, 'ListPrice': 500}}
              ],
            }
          ],
        },
      ];
      return http.Response(jsonEncode(products), 206);
    });

    final service = CatalogService(client: client);
    final result = await service.search('leche');

    expect(requestedRanges, hasLength(6));
    expect(requestedRanges.every((range) => range == '19'), isTrue);
    expect(result.products, hasLength(2));
    expect(result.products.map((product) => product.brand).toSet(),
        containsAll(['Marca A', 'Marca B']));
    expect(result.products.first.brand, 'Marca A');
    expect(result.products.first.offers.first.price, 1800);

    service.close();
  });
  test('una categoría de gaseosas incluye marcas cuyos títulos no dicen gaseosa', () async {
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      return http.Response(jsonEncode([
        {
          'productName': 'Coca Cola Zero botella 2 litros',
          'brand': 'Coca-Cola',
          'items': [
            {
              'ean': '7790000000101',
              'name': '2 litros',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 3000, 'ListPrice': 3000}}
              ],
            }
          ],
        },
        {
          'productName': 'Pepsi regular lata 354 ml',
          'brand': 'Pepsi',
          'items': [
            {
              'ean': '7790000000102',
              'name': '354 ml',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 1200, 'ListPrice': 1200}}
              ],
            }
          ],
        },
      ]), 206);
    });
    final service = CatalogService(client: client);
    final result = await service.search('gaseosa');

    expect(result.products, hasLength(2));
    expect(result.products.map((product) => product.brand),
        containsAll(['Coca-Cola', 'Pepsi']));
    service.close();
  });

  test('una búsqueda filtrada consulta el término elegido y conserva la categoría visible', () async {
    final requestedTerms = <String>[];
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      requestedTerms.add(request.url.queryParameters['ft'] ?? '');
      return http.Response(jsonEncode([
        {
          'productName': 'Café molido torrado 500 g',
          'brand': 'Marca A',
          'items': [
            {
              'ean': '7790000000201',
              'name': '500 g',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 5000, 'ListPrice': 5000}}
              ],
            }
          ],
        },
      ]), 206);
    });
    final service = CatalogService(client: client);
    final result = await service.search('cafe', catalogQuery: 'molido');

    expect(requestedTerms, everyElement('molido'));
    expect(result.query, 'cafe');
    expect(result.products, hasLength(1));
    service.close();
  });

  test('interpreta correctamente miles y decimales en precios localizados', () async {
    String rawPrice = '5,000';
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      return http.Response(jsonEncode([
        {
          'productName': 'Leche entera marca A 1 litro',
          'brand': 'Marca A',
          'items': [
            {
              'ean': '7790000000001',
              'name': '1 litro',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': rawPrice, 'ListPrice': rawPrice}}
              ],
            }
          ],
        }
      ]), 200);
    });
    final service = CatalogService(client: client);

    for (final entry in {
      '5,000': 5000.0,
      '5,50': 5.5,
      '1.234,50': 1234.5,
      '1,234.50': 1234.5,
    }.entries) {
      rawPrice = entry.key;
      final result = await service.search('leche');
      expect(result.products.single.offers.first.price, entry.value,
          reason: 'Formato de precio: ${entry.key}');
    }

    service.close();
  });

  test('recorre todas las páginas del catálogo VTEX hasta el final', () async {
    final offsetsByStore = <String, List<String>>{};
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }

      final host = request.url.host;
      final offset = request.url.queryParameters['_from'] ?? '0';
      offsetsByStore.putIfAbsent(host, () => []).add(offset);
      final start = int.parse(offset);
      final count = start == 0 ? 50 : (start == 50 ? 1 : 0);
      final products = List.generate(count, (index) {
        final number = start + index;
        return {
          'productName': 'Leche producto $number',
          'brand': 'Marca',
          'link': '/leche-$number/p',
          'items': [
            {
              'ean': '7790000${number.toString().padLeft(6, '0')}',
              'name': '1 litro',
              'images': [],
              'sellers': [
                {'commertialOffer': {'Price': 1000 + number, 'ListPrice': 1000 + number}}
              ],
            }
          ],
        };
      });
      return http.Response(jsonEncode(products), 206);
    });

    final service = CatalogService(client: client);
    final result = await service.search('leche', limit: 50);

    expect(result.products, hasLength(51));
    expect(offsetsByStore, hasLength(6));
    expect(offsetsByStore.values.every((offsets) => offsets.join(',') == '0,50'), isTrue);

    service.close();
  });


  test('no muestra como precio de lista los centavos sin IVA de Jumbo, Disco y Vea', () async {
    const stores = ['Jumbo', 'Disco', 'Vea', 'Carrefour', 'DIA', 'ChangoMás'];
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      final store = stores.firstWhere((name) => request.url.host.contains(
        name == 'DIA' ? 'supermercadosdia' :
        name == 'ChangoMás' ? 'masonline' : name.toLowerCase(),
      ));
      final hasVatExclusiveListPrice = ['Jumbo', 'Disco', 'Vea'].contains(store);
      return http.Response(jsonEncode([
        {
          'productName': 'Arroz integral marca prueba 1 kg',
          'brand': 'Marca prueba',
          'items': [{
            'ean': '7790000000888',
            'name': '1 kg',
            'sellers': [{
              'commertialOffer': {
                'Price': 3000,
                'ListPrice': hasVatExclusiveListPrice ? 247934 : 3500,
                'AvailableQuantity': 5,
              }
            }]
          }]
        }
      ]), 200);
    });

    final service = CatalogService(client: client);
    final result = await service.search('arroz integral');
    final offers = result.products.single.offers;
    for (final store in ['Jumbo', 'Disco', 'Vea']) {
      expect(offers.singleWhere((offer) => offer.store == store).listPrice, isNull);
    }
    for (final store in ['Carrefour', 'DIA', 'ChangoMás']) {
      expect(offers.singleWhere((offer) => offer.store == store).listPrice, 3500);
    }
    service.close();
  });

  test('conserva el menor precio publicado aunque la observación de stock sea cero', () async {
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      return http.Response(jsonEncode([
        {
          'productName': 'Leche de prueba 1 L',
          'brand': 'Marca',
          'items': [
            {
              'ean': '7790000000999',
              'name': '1 L',
              'sellers': [
                {'commertialOffer': {
                  'Price': 2200, 'AvailableQuantity': 0, 'IsAvailable': false,
                }},
                {'commertialOffer': {
                  'Price': 2500, 'AvailableQuantity': 5, 'IsAvailable': true,
                }},
              ],
            },
          ],
        },
      ]), 206);
    });

    final service = CatalogService(client: client);
    final result = await service.search('leche');
    final offer = result.products
        .firstWhere((product) => product.ean == '7790000000999')
        .offers.first;
    expect(offer.price, 2200);
    expect(offer.stock, 0);
    service.close();
  });

  test('la búsqueda con marca y tamaño excluye caramelos con sabor a café', () async {
    final client = MockClient((request) async {
      if (request.url.host == 'www.cotodigital.com.ar') {
        return http.Response(jsonEncode({'contents': []}), 200);
      }
      return http.Response(jsonEncode([
        {
          'productName': 'Café molido Arlistán 170 g',
          'brand': 'Arlistán',
          'items': [{
            'ean': '7791111111111',
            'name': '170 g',
            'sellers': [{
              'commertialOffer': {'Price': 2500, 'AvailableQuantity': 5}
            }]
          }]
        },
        {
          'productName': 'Caramelos sabor café 100 g',
          'brand': 'Dulcilandia',
          'items': [{
            'ean': '7792222222222',
            'name': '100 g',
            'sellers': [{
              'commertialOffer': {'Price': 900, 'AvailableQuantity': 5}
            }]
          }]
        },
      ]), 206);
    });

    final service = CatalogService(client: client);
    final result = await service.search('café Arlistán de 170 gramos');

    expect(result.products, hasLength(1));
    expect(result.products.single.ean, '7791111111111');
    expect(result.products.single.brand, 'Arlistán');
    service.close();
  });

  test('el menor precio publicado conserva stock cero y excluye precios SEPA viejos', () {
    const offers = [
      StoreOffer(store: 'Vea', name: 'Leche', price: 2700, stock: 0),
      StoreOffer(store: 'Jumbo', name: 'Leche', price: 2850, stock: 0),
      StoreOffer(store: 'DIA', name: 'Leche', price: 3180, stock: 4),
      StoreOffer(store: 'Coto', name: 'Leche', price: 3182, stock: null),
      StoreOffer(
        store: 'DIA',
        name: 'Leche',
        price: 1800,
        source: 'SEPA',
        sourceUpdatedToday: false,
      ),
    ];

    expect(lowestPublishedPrice(offers)?.store, 'Vea');
    expect(lowestPublishedPrice(const <StoreOffer>[]), isNull);
  });

  test('agrega precios SEPA solo para el EAN exacto y conserva canal y sucursal', () async {
    const exactEan = '7790742335609';
    final client = MockClient((request) async {
      if (request.url.path == '/sepa/producto') {
        expect(request.url.queryParameters['ean'], exactEan);
        expect(request.url.queryParameters['lat'], '-34.6');
        expect(request.url.queryParameters['lng'], '-58.4');
        return http.Response(jsonEncode({
          'source': 'SEPA',
          'ean': exactEan,
          'branches': [
            {
              'source': 'SEPA',
              'sourceBranchId': '1:2:3',
              'retailer': 'DIA',
              'branchName': 'DIA Castelar',
              'branchType': 'Supermercado',
              'channel': 'in_store',
              'address': 'Avenida Rivadavia 123',
              'locality': 'Castelar',
              'province': 'Buenos Aires',
              'latitude': -34.6,
              'longitude': -58.4,
              'distanceKm': 1.4,
              'ean': exactEan,
              'productName': 'Leche La Serenísima',
              'brand': 'La Serenísima',
              'presentation': '1 L',
              'price': 3180,
              'currency': 'ARS',
              'promotions': [
                {
                  'description': 'Con tarjeta seleccionada',
                  'price': 2900,
                  'priceWithTax': 2900,
                  'termsVerified': false,
                }
              ],
              'observedAt': '2026-12-01T12:00:00.000Z',
              'sourceUpdatedToday': true,
              'stock': 'not_reported',
            },
            {
              'source': 'SEPA',
              'sourceBranchId': '1:2:4',
              'retailer': 'DIA',
              'branchName': 'DIA Web',
              'branchType': 'Web',
              'channel': 'online',
              'address': null,
              'locality': null,
              'province': null,
              'latitude': null,
              'longitude': null,
              'distanceKm': null,
              'ean': exactEan,
              'productName': 'Leche La Serenísima',
              'brand': 'La Serenísima',
              'presentation': '1 L',
              'price': 3150,
              'currency': 'ARS',
              'promotions': [],
              'observedAt': '2026-12-01T12:00:00.000Z',
              'sourceUpdatedToday': false,
              'stock': 'not_reported',
            },
            {
              'source': 'SEPA',
              'sourceBranchId': '1:2:5',
              'retailer': 'DIA',
              'branchName': 'Sucursal desconocida',
              'branchType': 'Otro',
              'channel': 'unknown',
              'ean': exactEan,
              'price': 100,
            },
          ],
        }), 200);
      }
      if (request.url.path == '/search') {
        final store = request.url.queryParameters['store']!;
        return http.Response(jsonEncode({
          'query': exactEan,
          'generatedAt': '2026-12-01T12:00:00.000Z',
          'stores': [{'store': store, 'ok': true, 'status': 200}],
          'products': [{
            'name': 'Leche La Serenísima 1 L',
            'ean': exactEan,
            'brand': 'La Serenísima',
            'comparableByEan': true,
            'offers': [{
              'store': store,
              'name': 'Leche La Serenísima 1 L',
              'ean': exactEan,
              'brand': 'La Serenísima',
              'price': 3200,
              'priceType': 'online_default_channel',
            }],
          }],
        }), 200);
      }
      throw StateError('Ruta inesperada: ${request.url}');
    });

    final service = CatalogService(
      client: client,
      apiBaseUrl: 'https://api.example.test',
    );
    final result = await service.search(
      exactEan,
      latitude: -34.6,
      longitude: -58.4,
    );

    final product = result.products.single;
    final sepa = product.offers.where((offer) => offer.source == 'SEPA').toList();
    expect(sepa, hasLength(3));
    final physical = sepa.firstWhere((offer) => offer.sourceBranchId == '1:2:3');
    expect(physical.salesChannel, PromotionChannel.inStore);
    expect(physical.price, 3180);
    expect(physical.address, 'Avenida Rivadavia 123');
    expect(physical.latitude, -34.6);
    expect(physical.longitude, -58.4);
    expect(physical.distanceKm, 1.4);
    expect(physical.sourceUpdatedToday, isTrue);
    expect(physical.stock, isNull);
    expect(physical.promotions.single['verified'], isFalse);
    final online = sepa.firstWhere((offer) => offer.sourceBranchId == '1:2:4');
    expect(online.salesChannel, PromotionChannel.online);
    expect(online.sourceUpdatedToday, isFalse);
    final unclassified = sepa.firstWhere((offer) => offer.sourceBranchId == '1:2:5');
    expect(unclassified.salesChannel, PromotionChannel.unknown);
    expect(unclassified.priceType, isNull);
    expect(unclassified.price, 100);
    expect(unclassified.sourceUpdatedToday, isFalse);
    expect(result.stores.any((store) => store.store == 'SEPA · Precios Claros' && store.ok), isTrue);

    service.close();
  });
  test('consulta sucursales verificadas usando localidad, provincia y CPA', () async {
    late Uri requestedUri;
    final client = MockClient((request) async {
      requestedUri = request.url;
      return http.Response(jsonEncode({
        'generated_at': '2026-12-02T12:00:00Z',
        'count': 1,
        'branches': [{
          'retailer': 'Coto',
          'name': 'Sucursal Centro',
          'address': 'Calle 123',
          'locality': 'Berazategui',
          'province': 'Buenos Aires',
          'postal_code': 'B1884ABC',
          'verified_at': '2026-12-01T00:00:00Z',
        }],
        'note': 'Solo sucursales verificadas.',
      }), 200);
    });
    final service = CatalogService(
      client: client,
      apiBaseUrl: 'https://api.example.test',
    );

    final result = await service.lookupBranches(
      locality: 'Berazategui',
      province: 'Buenos Aires',
      postalCode: ' b1884 ',
    );

    expect(requestedUri.path, '/sucursales');
    expect(requestedUri.queryParameters['localidad'], isNull);
    expect(requestedUri.queryParameters['provincia'], isNull);
    expect(requestedUri.queryParameters['codigo_postal'], 'B1884');
    expect(result.count, 1);
    expect(result.branches.single['retailer'], 'Coto');
    expect(result.note, 'Solo sucursales verificadas.');
    service.close();
  });

  test('consulta sucursales verificadas cercanas con coordenadas GPS', () async {
    late Uri requestedUri;
    final client = MockClient((request) async {
      requestedUri = request.url;
      return http.Response(jsonEncode({
        'generated_at': '2026-12-02T12:00:00Z',
        'radius_km': 30,
        'count': 1,
        'branches': [{
          'retailer': 'Carrefour',
          'name': 'Sucursal cercana',
          'distance_km': 2.4,
          'verified_at': '2026-12-01T00:00:00Z',
        }],
        'note': 'Solo sucursales verificadas con coordenadas confirmadas.',
      }), 200);
    });
    final service = CatalogService(
      client: client,
      apiBaseUrl: 'https://api.example.test',
    );

    final result = await service.lookupNearbyBranches(
      latitude: -34.6,
      longitude: -58.4,
      radiusKm: 25,
      limit: 10,
    );

    expect(requestedUri.path, '/sucursales/cercanas');
    expect(requestedUri.queryParameters['lat'], '-34.6');
    expect(requestedUri.queryParameters['lon'], '-58.4');
    expect(requestedUri.queryParameters['radio_km'], '25.0');
    expect(requestedUri.queryParameters['limit'], '10');
    expect(result.count, 1);
    expect(result.branches.single['retailer'], 'Carrefour');
    service.close();
  });

  test('no consulta el directorio si el perfil no tiene filtros de ubicación', () async {
    final service = CatalogService(
      client: MockClient((request) async {
        fail('No debería realizar una solicitud sin filtros');
      }),
      apiBaseUrl: 'https://api.example.test',
    );
    await expectLater(
      service.lookupBranches(),
      throwsA(isA<Exception>()),
    );
    service.close();
  });

}

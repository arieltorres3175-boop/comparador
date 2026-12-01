import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../lib/services/catalog_service.dart';

void main() {
  const ean = '7793913013467';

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

  test('corrige solo el nombre visible de la leche La Serenísima con EAN confirmado', () {
    expect(
      catalogDisplayName('7790742335401', 'Leche Uat La Serenísima Descremada 21lt'),
      'Leche UAT La Serenísima Descremada 1 lt',
    );
    expect(
      catalogDisplayName('7790000000000', 'Leche descremada 21 lt'),
      'Leche descremada 21 lt',
    );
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

  test('no selecciona vendedores sin stock ni marcados no disponibles', () async {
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
                  'Price': 1, 'AvailableQuantity': 0, 'IsAvailable': false,
                }},
                {'commertialOffer': {
                  'Price': 2200, 'AvailableQuantity': 5, 'IsAvailable': true,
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
    expect(offer.stock, 5);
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

  test('solo una oferta con stock positivo puede ser el menor precio disponible', () {
    const offers = [
      StoreOffer(store: 'Vea', name: 'Leche', price: 1.09, stock: 0),
      StoreOffer(store: 'Disco', name: 'Leche', price: 8.09, stock: 0),
      StoreOffer(store: 'Coto', name: 'Leche', price: 950, stock: null),
      StoreOffer(store: 'DIA', name: 'Leche', price: 3180, stock: 4),
    ];

    expect(lowestAvailableOffer(offers)?.store, 'DIA');
    expect(
      lowestAvailableOffer(offers.where((offer) => offer.store != 'DIA')),
      isNull,
    );
  });

}

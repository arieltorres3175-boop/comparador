import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/main.dart';
import '../lib/services/catalog_service.dart';

void main() {
  const ean = '7791234567890';

  Widget comparisonApp({
    required List<ShoppingItem> basket,
    List<String> stores = const ['Jumbo', 'Coto'],
    PromotionChannel channel = PromotionChannel.either,
  }) {
    return MaterialApp(
      home: Scaffold(
        body: ComparePage(
          basket: basket,
          storeIds: stores,
          refreshItem: (_) async => CatalogSearchResult(
            query: '',
            generatedAt: DateTime(2026, 11, 29),
            products: [],
            stores: [],
          ),
          onBasketChanged: () async {},
          channel: channel,
        ),
      ),
    );
  }

  testWidgets('elige el menor total solo con ofertas del EAN exacto',
      (tester) async {
    final item = ShoppingItem(
      'Leche entera',
      ean: ean,
      observedAt: DateTime.now(),
      offers: const [
        StoreOffer(
          store: 'Jumbo',
          name: 'Leche entera 1 L',
          ean: ean,
          price: 1200,
        ),
        StoreOffer(
          store: 'Coto',
          name: 'Leche entera 1 L',
          ean: ean,
          price: 950,
          stock: 4,
        ),
      ],
    );

    await tester.pumpWidget(comparisonApp(basket: [item]));
    await tester.pumpAndSettle();

    expect(find.text('MEJOR TOTAL DISPONIBLE'), findsOneWidget);
    expect(find.text('Coto'), findsWidgets);
    expect(find.text(r'$950'), findsWidgets);
  });

  testWidgets('no compara una oferta cuyo EAN no coincide con el carrito',
      (tester) async {
    final item = ShoppingItem(
      'Leche entera',
      ean: ean,
      observedAt: DateTime.now(),
      offers: const [
        StoreOffer(
          store: 'Jumbo',
          name: 'Otra presentación',
          ean: '7790000000000',
          price: 100,
        ),
      ],
    );

    await tester.pumpWidget(comparisonApp(basket: [item]));
    await tester.pumpAndSettle();

    expect(find.text('Todavía no hay un carrito completo comparable'),
        findsOneWidget);
    expect(find.text('Incompleto'), findsWidgets);
    expect(find.text(r'$100'), findsNothing);
  });

  testWidgets('bloquea la comparación si un producto no tiene EAN',
      (tester) async {
    final item = ShoppingItem(
      'Producto agregado por texto',
      observedAt: DateTime.now(),
      offers: const [],
    );

    await tester.pumpWidget(comparisonApp(basket: [item]));
    await tester.pumpAndSettle();

    expect(find.text('Faltan códigos de barras'), findsOneWidget);
    expect(find.textContaining('se agregaron por texto'), findsOneWidget);
    expect(find.text('MEJOR TOTAL DISPONIBLE'), findsNothing);
  });

  testWidgets('no usa precios observados hace más de 24 horas',
      (tester) async {
    final item = ShoppingItem(
      'Leche entera',
      ean: ean,
      observedAt: DateTime.now().subtract(const Duration(days: 2)),
      offers: const [
        StoreOffer(
          store: 'Jumbo',
          name: 'Leche entera 1 L',
          ean: ean,
          price: 1200,
        ),
      ],
    );

    await tester.pumpWidget(comparisonApp(basket: [item]));
    await tester.pumpAndSettle();

    expect(find.text('Todavía no hay un carrito completo comparable'),
        findsOneWidget);
    expect(find.text('Incompleto'), findsWidgets);
  });
  testWidgets('no confunde stock web desconocido con inventario de sucursal',
      (tester) async {
    final item = ShoppingItem(
      'Leche entera',
      ean: ean,
      observedAt: DateTime.now(),
      offers: const [
        StoreOffer(
          store: 'Coto',
          name: 'Leche entera 1 L',
          ean: ean,
          price: 950,
          stock: null,
        ),
      ],
    );

    await tester.pumpWidget(comparisonApp(
      basket: [item],
      channel: PromotionChannel.inStore,
    ));
    await tester.pumpAndSettle();

    // Una oferta marcada como online no sirve como precio de salón,
    // independientemente del AvailableQuantity publicado en la web.
    expect(find.text('Todavía no hay un carrito completo comparable'),
        findsOneWidget);
    expect(find.text('Incompleto'), findsWidgets);
    expect(find.text(r'$950'), findsNothing);
  });

}

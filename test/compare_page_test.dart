import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/main.dart';
import '../lib/services/catalog_service.dart';
import '../lib/services/pricing_models.dart';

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
          priceType: 'online_default_channel',
        ),
        StoreOffer(
          store: 'Coto',
          name: 'Leche entera 1 L',
          ean: ean,
          price: 950,
          stock: 4,
          priceType: 'online_default_channel',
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

    expect(find.text('Todavía no hay precios comparables'),
        findsOneWidget);
    expect(find.text('Incompleto'), findsNothing);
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

  testWidgets('incluye precios de más de 24 horas y advierte su antigüedad',
      (tester) async {
    final item = ShoppingItem(
      'Leche entera',
      ean: ean,
      // A recent catalogue search must not make an older source price look fresh.
      observedAt: DateTime.now(),
      offers: [
        StoreOffer(
          store: 'Jumbo',
          name: 'Leche entera 1 L',
          ean: ean,
          price: 1200,
          priceType: 'online_default_channel',
          observedAt: DateTime.now().subtract(const Duration(days: 2)),
        ),
      ],
    );

    await tester.pumpWidget(comparisonApp(basket: [item]));
    await tester.pumpAndSettle();

    expect(find.text('Todavía no hay precios comparables'), findsNothing);
    expect(find.text(r'$1.200'), findsWidgets);
    final staleWarning = find.textContaining('superan las 24 horas');
    await tester.scrollUntilVisible(
      staleWarning,
      250,
      scrollable: find.byType(Scrollable).first,
    );
    expect(staleWarning, findsOneWidget);
    expect(find.textContaining('no se aplican promociones sobre esos datos'),
        findsOneWidget);
  });
  testWidgets('el stock web no bloquea un precio identificado como sucursal',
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
          stock: 0,
          priceType: 'in_store',
          branchLabel: 'Sucursal identificada',
        ),
      ],
    );

    await tester.pumpWidget(comparisonApp(
      basket: [item],
      channel: PromotionChannel.inStore,
    ));
    await tester.pumpAndSettle();

    // El inventario online no se usa para invalidar un precio de salón.
    expect(find.text('Todavía no hay un carrito completo comparable'),
        findsNothing);
    expect(find.text(r'$950'), findsWidgets);
  });
}

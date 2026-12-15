import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../lib/main.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    // Widget tests exercise the UI without invoking native GPS permission
    // dialogs or platform geocoding channels.
    SharedPreferences.setMockInitialValues({
      'benefit_preferences_prompt_seen_v1': true,
      'location_detection_attempted_v1': true,
    });
  });

  testWidgets('incluye precios publicados aunque el stock sea cero y la consulta sea antigua', (tester) async {
    SharedPreferences.setMockInitialValues({
      'benefit_preferences_prompt_seen_v1': true,
      'location_detection_attempted_v1': true,
      'shopping_list_v1': jsonEncode([
        {
          'name': 'Arroz publicado 1 kg',
          'quantity': 1,
          'ean': '7790000000001',
          'observedAt': '2020-01-01T12:00:00.000Z',
          'offers': [
            {
              'store': 'Carrefour',
              'name': 'Arroz publicado 1 kg',
              'price': 5000,
              'ean': '7790000000001',
              'stock': 0,
              'observedAt': '2020-01-01T12:00:00.000Z',
            }
          ],
        },
        {
          'name': 'Fideos sin precio',
          'quantity': 1,
          'ean': '7790000000002',
          'offers': [
            {
              'store': 'Carrefour',
              'name': 'Fideos con precio SEPA desactualizado',
              'price': 200,
              'ean': '7790000000002',
              'source': 'SEPA',
              'sourceUpdatedToday': false,
              'sourceBranchId': 'branch-old',
              'observedAt': '2026-12-06T12:00:00.000Z',
            }
          ],
        }
      ]),
    });

    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Mi lista').last);
    await tester.pumpAndSettle();

    // Stock details are shown on the product card before scrolling to totals.
    expect(find.textContaining('sin stock'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Comparación de precios publicados'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();

    expect(find.text('Comparación de precios publicados'), findsOneWidget);
    expect(find.text('Mayor cobertura: Carrefour'), findsOneWidget);
    expect(find.textContaining('Subtotal parcial: \$5.000'), findsOneWidget);
    expect(find.textContaining('No es el total'), findsOneWidget);
  });

  testWidgets('carga el perfil de compra guardado en la pantalla de inicio', (tester) async {
    SharedPreferences.setMockInitialValues({
      'benefit_preferences_prompt_seen_v1': true,
      'location_detection_attempted_v1': true,
      'user_locality_v1': 'Berazategui',
      'user_province_v1': 'Buenos Aires',
      'user_postal_code_v1': 'B1884',
    });

    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    expect(find.text('Tu perfil de compra'), findsOneWidget);
    expect(find.textContaining('Berazategui'), findsOneWidget);
    expect(find.textContaining('Buenos Aires'), findsOneWidget);
    expect(find.textContaining('CP B1884'), findsOneWidget);
    expect(find.text('Buscar sucursales verificadas'), findsOneWidget);
  });

  testWidgets('muestra la pantalla inicial del comparador', (tester) async {
    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    expect(find.text('comparador inteligente'), findsOneWidget);
    expect(find.text('Una búsqueda, siete supermercados'), findsOneWidget);
    expect(find.text('PRODUCTOS'), findsOneWidget);
    expect(find.text('Completar perfil'), findsOneWidget);
    expect(
      find.textContaining('Los precios generales de catálogo no se filtran automáticamente por sucursal.'),
      findsOneWidget,
    );
    expect(find.text('Búsquedas frecuentes'), findsNothing);
  });

  testWidgets('muestra criterios del producto antes de consultar supermercados', (tester) async {
    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    final productsButton = find.text('PRODUCTOS').first;
    await tester.ensureVisible(productsButton);
    await tester.pumpAndSettle();
    await tester.tap(productsButton);
    await tester.pumpAndSettle();

    expect(find.text('Almacén'), findsOneWidget);
    expect(find.text('Lácteos y refrigerados'), findsOneWidget);
    final dairyGroup = find.text('Lácteos y refrigerados');
    await tester.ensureVisible(dairyGroup);
    await tester.tap(dairyGroup);
    await tester.pumpAndSettle();

    // Tap the actual product row, not a matching text elsewhere in the
    // dialog or underlying page. The category list is lazily built.
    final lecheItem = find.widgetWithText(ListTile, 'Leche');
    await tester.scrollUntilVisible(
      lecheItem,
      220,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('product-drawer-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    expect(lecheItem, findsOneWidget);
    await tester.tap(lecheItem);
    await tester.pumpAndSettle();

    expect(find.text('Producto elegido: Leche'), findsOneWidget);
    // The search page is a ListView: criteria widgets below the initial
    // viewport are created lazily, so bring the section into view first.
    final criteriaHeading = find.text('Precisá Leche');
    await tester.scrollUntilVisible(
      criteriaHeading,
      220,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.pumpAndSettle();
    expect(criteriaHeading, findsOneWidget);

    // Continue to the search action before inspecting the dependent fields.
    final searchButton = find.text('Buscar en los supermercados');
    await tester.scrollUntilVisible(
      searchButton,
      250,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.pumpAndSettle();

    // Inspect the dropdown configuration.
    for (final label in [
      'Marca',
      'Tipo o variedad',
      'Envase o presentación',
      'Contenido',
    ]) {
      expect(
        find.byWidgetPredicate(
          (widget) => widget is DropdownButtonFormField<String> &&
              widget.decoration.labelText == label,
        ),
        findsOneWidget,
        reason: 'Debe existir el selector "$label" antes de consultar tiendas.',
      );
    }
    expect(find.textContaining('Primero consultamos los supermercados'), findsNothing);
    expect(find.text('Buscar en los supermercados'), findsOneWidget);
  });

  testWidgets('permite cargar un producto a la lista sin consultar supermercados', (tester) async {
    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('product-search-field')),
      250,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.enterText(find.byKey(const ValueKey('product-search-field')), 'aceite de girasol Natura 900 ml');
    await tester.pumpAndSettle();
    final quickAddButton = find.text('Agregar a mi lista sin buscar precios');
    await tester.scrollUntilVisible(
      quickAddButton,
      300,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.pumpAndSettle();
    expect(quickAddButton, findsOneWidget);
    await tester.tap(quickAddButton);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Mi lista').last);
    await tester.pumpAndSettle();

    expect(find.text('aceite de girasol Natura 900 ml'), findsOneWidget);
    expect(find.text('Pendiente de comparar · todavía no consultamos precios'), findsOneWidget);
  });
  testWidgets('permite marcar productos comprados y conserva el estado', (tester) async {
    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('product-search-field')),
      250,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.enterText(find.byKey(const ValueKey('product-search-field')), 'yerba mate');
    await tester.pumpAndSettle();
    final quickAddButton = find.text('Agregar a mi lista sin buscar precios');
    await tester.scrollUntilVisible(
      quickAddButton,
      250,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(quickAddButton);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Mi lista').last);
    await tester.pumpAndSettle();

    expect(find.text('Compartir lista'), findsOneWidget);
    expect(find.text('En el súper: 0 de 1 productos'), findsOneWidget);
    await tester.tap(find.byType(Checkbox).first);
    await tester.pumpAndSettle();

    expect(find.text('En el súper: 1 de 1 productos'), findsOneWidget);
    final prefs = await SharedPreferences.getInstance();
    expect(
      prefs.getString('shopping_list_v1'),
      contains('"checked":true'),
    );
  });

  testWidgets('guarda y permite reutilizar una compra realizada', (tester) async {
    await tester.pumpWidget(const ComparadorApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('product-search-field')),
      250,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.enterText(find.byKey(const ValueKey('product-search-field')), 'Leche La Serenísima parcialmente descremada 1 L');
    await tester.pumpAndSettle();
    final quickAddButton = find.text('Agregar a mi lista sin buscar precios');
    await tester.scrollUntilVisible(
      quickAddButton,
      250,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('search-page-list')),
        matching: find.byType(Scrollable),
      ).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(quickAddButton);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Mi lista').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Guardar compra realizada'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).last, 'Compra mensual');
    await tester.tap(find.text('Guardar').last);
    await tester.pumpAndSettle();

    expect(find.text('Mis compras'), findsWidgets);
    expect(find.text('Compra mensual'), findsOneWidget);
    expect(find.textContaining('1 productos'), findsOneWidget);

    await tester.tap(find.text('Repetir o editar esta compra'));
    await tester.pumpAndSettle();
    expect(find.text('Editando: Compra mensual'), findsOneWidget);
    expect(find.text('Leche La Serenísima parcialmente descremada 1 L'), findsOneWidget);
    expect(find.text('Actualizar compra guardada'), findsOneWidget);
  });

}


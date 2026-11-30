import 'package:flutter_test/flutter_test.dart';
import '../lib/services/product_taxonomy.dart';
import '../lib/services/product_facets.dart';

void main() {
  test('incluye una clasificación amplia de productos de supermercado', () {
    for (final product in [
      'Leche', 'Manteca', 'Café', 'Cacao', 'Fideos',
      'Detergente', 'Jabón en polvo', 'Pañales',
      'Alimento para perros', 'Papel higiénico',
    ]) {
      expect(ProductTaxonomy.allProducts, contains(product));
      expect(ProductFacets.categories.containsKey(product), isTrue);
    }
    expect(ProductTaxonomy.groups.length, greaterThanOrEqualTo(10));
    expect(ProductTaxonomy.allProducts.length, greaterThanOrEqualTo(100));
  });

  test('reconoce productos con nombres compuestos', () {
    expect(ProductFacets.isCategoryProduct('Jabón en polvo', 'Skip Jabón en Polvo 800 g'), isTrue);
    expect(ProductFacets.isCategoryProduct('Puré de tomate', 'Puré de tomate Arcor 520 g'), isTrue);
    expect(ProductFacets.isCategoryProduct('Papel higiénico', 'Papel higiénico doble hoja'), isTrue);
  });
}

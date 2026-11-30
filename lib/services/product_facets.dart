class ProductFacets {
  /// Categories shown by the search UI. The value is the catalog query term.
  static const categories = <String, String>{
    'Leche': 'leche',
    'Café': 'cafe',
    'Gaseosas': 'gaseosa',
    'Atún': 'atun',
    'Paté': 'pate',
    'Yogur': 'yogur',
    'Crema': 'crema',
    'Manteca': 'manteca',
    'Aceite': 'aceite',
    'Queso': 'queso',
    'Azúcar': 'azucar',
    'Arroz': 'arroz',
    'Fideos': 'fideos',
    'Pastas': 'pastas',
    'Harinas': 'harina',
    'Premezclas': 'premezcla',
    'Polenta': 'polenta',
    'Legumbres': 'legumbres',
    'Lentejas': 'lentejas',
    'Porotos': 'porotos',
    'Garbanzos': 'garbanzos',
    'Conservas': 'conservas',
    'Sardinas': 'sardinas',
    'Puré de tomate': 'pure de tomate',
    'Salsas': 'salsa',
    'Mayonesa': 'mayonesa',
    'Ketchup': 'ketchup',
    'Mostaza': 'mostaza',
    'Vinagre': 'vinagre',
    'Aceitunas': 'aceitunas',
    'Pickles': 'pickles',
    'Sal': 'sal',
    'Edulcorante': 'edulcorante',
    'Mermeladas': 'mermelada',
    'Dulce de leche': 'dulce de leche',
    'Miel': 'miel',
    'Galletitas': 'galletitas',
    'Bizcochos': 'bizcochos',
    'Tostadas': 'tostadas',
    'Pan rallado': 'pan rallado',
    'Rebozadores': 'rebozador',
    'Caldos': 'caldo',
    'Sopas': 'sopa',
    'Condimentos': 'condimento',
    'Especias': 'especia',
    'Aderezos': 'aderezo',
    'Snacks': 'snack',
    'Papas fritas': 'papas fritas',
    'Frutos secos': 'frutos secos',
    'Chocolates': 'chocolate',
    'Caramelos': 'caramelo',
    'Alfajores': 'alfajor',
    'Turrones': 'turron',
    'Margarina': 'margarina',
    'Quesos': 'queso',
    'Queso crema': 'queso crema',
    'Ricota': 'ricota',
    'Postres lácteos': 'postre lacteo',
    'Flanes': 'flan',
    'Leche en polvo': 'leche en polvo',
    'Leche condensada': 'leche condensada',
    'Tapas de empanadas': 'tapas empanadas',
    'Tapas de tartas': 'tapas tarta',
    'Pastas frescas': 'pasta fresca',
    'Salchichas': 'salchicha',
    'Fiambres': 'fiambre',
    'Jamón': 'jamon',
    'Mortadela': 'mortadela',
    'Salame': 'salame',
    'Panceta': 'panceta',
    'Carne vacuna': 'carne vacuna',
    'Pollo': 'pollo',
    'Cerdo': 'cerdo',
    'Pescado': 'pescado',
    'Mariscos': 'mariscos',
    'Hamburguesas': 'hamburguesa',
    'Milanesas': 'milanesa',
    'Chorizos': 'chorizo',
    'Morcillas': 'morcilla',
    'Frutas': 'fruta',
    'Verduras': 'verdura',
    'Hortalizas': 'hortaliza',
    'Papa': 'papa',
    'Cebolla': 'cebolla',
    'Tomate': 'tomate',
    'Lechuga': 'lechuga',
    'Banana': 'banana',
    'Manzana': 'manzana',
    'Cítricos': 'citricos',
    'Frutas secas': 'frutas secas',
    'Pan': 'pan',
    'Pan lactal': 'pan lactal',
    'Facturas': 'factura',
    'Tortillas': 'tortilla',
    'Masas': 'masa',
    'Agua': 'agua',
    'Jugos': 'jugo',
    'Aguas saborizadas': 'agua saborizada',
    'Isotónicas': 'isotonica',
    'Energizantes': 'energizante',
    'Bebidas en polvo': 'bebida en polvo',
    'Cerveza sin alcohol': 'cerveza sin alcohol',
    'Vinos': 'vino',
    'Espumantes': 'espumante',
    'Licores': 'licor',
    'Cacao': 'cacao',
    'Té': 'te',
    'Yerba mate': 'yerba mate',
    'Mate cocido': 'mate cocido',
    'Leches vegetales': 'leche vegetal',
    'Helados': 'helado',
    'Vegetales congelados': 'vegetales congelados',
    'Papas congeladas': 'papas congeladas',
    'Pizzas congeladas': 'pizza congelada',
    'Hamburguesas congeladas': 'hamburguesa congelada',
    'Comidas listas': 'comida lista',
    'Postres congelados': 'postre congelado',
    'Cereales': 'cereal',
    'Granola': 'granola',
    'Avena': 'avena',
    'Detergente': 'detergente',
    'Jabón en polvo': 'jabon en polvo',
    'Jabón líquido': 'jabon liquido',
    'Suavizante': 'suavizante',
    'Lavandina': 'lavandina',
    'Desinfectantes': 'desinfectante',
    'Limpiadores': 'limpiador',
    'Limpiavidrios': 'limpiavidrios',
    'Desengrasantes': 'desengrasante',
    'Limpia pisos': 'limpia pisos',
    'Lustra muebles': 'lustra muebles',
    'Esponjas': 'esponja',
    'Paños': 'pano',
    'Trapos': 'trapo',
    'Guantes': 'guante',
    'Bolsas de residuos': 'bolsas residuos',
    'Insecticidas': 'insecticida',
    'Destapacañerías': 'destapacanerias',
    'Pastillas para baño': 'pastillas bano',
    'Limpiadores de baño': 'limpiador bano',
    'Jabón de tocador': 'jabon tocador',
    'Shampoo': 'shampoo',
    'Acondicionador': 'acondicionador',
    'Crema dental': 'crema dental',
    'Cepillos dentales': 'cepillo dental',
    'Enjuague bucal': 'enjuague bucal',
    'Desodorantes': 'desodorante',
    'Talco': 'talco',
    'Papel higiénico': 'papel higienico',
    'Pañuelos': 'panuelo',
    'Toallas femeninas': 'toalla femenina',
    'Protectores': 'protector diario',
    'Apósitos': 'apósito',
    'Algodón': 'algodon',
    'Hisopos': 'hisopo',
    'Pañales': 'panal',
    'Toallitas húmedas': 'toallitas humedas',
    'Cuidado de la piel': 'cuidado piel',
    'Afeitado': 'afeitado',
    'Protección solar': 'proteccion solar',
    'Fórmula infantil': 'formula infantil',
    'Alimentos para bebés': 'alimento bebe',
    'Higiene para bebés': 'higiene bebe',
    'Alimento para perros': 'alimento perro',
    'Alimento para gatos': 'alimento gato',
    'Piedras sanitarias': 'piedras sanitarias',
    'Accesorios para mascotas': 'accesorios mascotas',
    'Snacks para mascotas': 'snack mascotas',
    'Pilas': 'pilas',
    'Focos': 'focos',
    'Papel aluminio': 'papel aluminio',
    'Film': 'film',
    'Servilletas': 'servilleta',
    'Vasos descartables': 'vasos descartables',
    'Platos descartables': 'platos descartables',
    'Utensilios': 'utensilio',
    'Almacenamiento': 'almacenamiento',
    'Accesorios de cocina': 'accesorios cocina',
  };

  static String normalize(String value) => value
      .toLowerCase()
      .replaceAll('á', 'a')
      .replaceAll('é', 'e')
      .replaceAll('í', 'i')
      .replaceAll('ó', 'o')
      .replaceAll('ú', 'u')
      .replaceAll('ü', 'u');

  static bool _hasAny(Set<String> words, Iterable<String> values) =>
      values.any(words.contains);

  static bool isCategoryProduct(String category, String value) {
    final text = normalize(value);
    final words = text
        .split(RegExp(r'[^a-z0-9]+'))
        .where((word) => word.isNotEmpty)
        .toSet();
    switch (category) {
      case 'Leche':
        if (!words.contains('leche')) return false;
        if (_hasAny(words, {
          'corporal', 'facial', 'locion', 'shampoo', 'acondicionador',
          'limpiador', 'desmaquillante', 'hidratante', 'cosmetica',
        })) return false;
        if (text.contains('dulce de leche') &&
            !text.trimLeft().startsWith('leche ')) return false;
        if (text.trimLeft().startsWith('leche ')) return true;
        const descriptors = {
          'entera', 'descremada', 'semidescremada', 'liviana', 'protein',
          'fortificada', 'chocolatada', 'sachet', 'lactosa', 'multidefensa', 'infantil',
          'larga', 'uat', 'fresca', 'polvo',
        };
        return _hasAny(words, descriptors) ||
            RegExp(r'\d+(?:[.,]\d+)?\s?(?:l|lt|litro|litros)\b')
                .hasMatch(text);
      case 'Café':
        return words.contains('cafe') && !words.contains('cafetera');
      case 'Gaseosas':
        return _hasAny(words, {
              'gaseosa', 'gaseosas', 'cola', 'soda', 'pepsi', 'sprite',
              'fanta', 'seven', '7up', 'schweppes', 'manaos', 'crush',
              'mirinda', 'cunnington',
            }) ||
            (words.contains('bebida') &&
                _hasAny(words, {'carbonatada', 'gasificada'}));
      case 'Atún':
        return _hasAny(words, {'atun', 'atunes'});
      case 'Paté':
        return _hasAny(words, {'pate', 'pates'});
      case 'Yogur':
        return _hasAny(words, {'yogur', 'yoghurt', 'yogurt'});
      case 'Crema':
        return words.contains('crema') &&
            !_hasAny(words, {'corporal', 'facial', 'manos', 'afeitar'});
      case 'Manteca':
        return words.contains('manteca') &&
            !_hasAny(words, {'cacao', 'corporal'});
      default:
        final categoryWords = normalize(category)
            .split(RegExp(r'[^a-z0-9]+'))
            .where((word) => word.isNotEmpty && !{'de', 'del', 'en', 'para'}.contains(word))
            .toList();
        bool equivalentWord(String left, String right) {
          if (left == right) return true;
          if (left.endsWith('es') && left.substring(0, left.length - 2) == right) return true;
          if (right.endsWith('es') && right.substring(0, right.length - 2) == left) return true;
          if (left.endsWith('s') && left.substring(0, left.length - 1) == right) return true;
          if (right.endsWith('s') && right.substring(0, right.length - 1) == left) return true;
          return false;
        }
        return categoryWords.isNotEmpty &&
            categoryWords.every((categoryWord) =>
                words.any((productWord) => equivalentWord(categoryWord, productWord)));
    }
  }

  static Map<String, String> extract(String category, String value) {
    final text = normalize(value);
    final result = <String, String>{};
    void match(String facet, Map<String, String> patterns) {
      for (final entry in patterns.entries) {
        if (RegExp(entry.key).hasMatch(text)) {
          result[facet] = entry.value;
          return;
        }
      }
    }

    if (category == 'Leche') {
      match('Tipo', {
        r'\b(en polvo|polvo)\b': 'En polvo',
        r'\bcondensada\b': 'Condensada',
        r'\b(chocolatada|saborizada)\b': 'Chocolatada / saborizada',
        r'\binfantil\b': 'Infantil',
        r'\b(larga vida|uat|uht|ultrapasteurizada|tetra|tetrabrik|brik)\b': 'Larga vida',
        r'\bfresca\b': 'Fresca',
      });
      match('Variedad', {
        r'\bsin lactosa\b|\bzero lactosa\b': 'Sin lactosa',
        r'\bparcialmente descremada\b|\bsemi\s+descremada\b|\bsemidescremada\b': 'Parcialmente descremada',
        r'\bdescremada\b': 'Descremada',
        r'\bentera\b': 'Entera',
        r'\b(protein|proteina|proteica)\b': 'Con proteína',
        r'\b(fortificada|con hierro|con calcio|multivit)\b': 'Fortificada',
      });
      match('Envase', {
        r'\bsachet\b': 'Sachet',
        r'\b(botella|bot|pet|envase plastico|plastica|plastico)\b': 'Botella plástica',
        r'\b(caja|brick|brik|tetra|tetrabrik)\b': 'Caja de cartón',
      });} else if (category == 'Café') {
      match('Preparación', {
        r'\b(instantaneo|soluble)\b': 'Instantáneo',
        r'\bmolido\b': 'Molido',
        r'\bgrano(s)?\b': 'En grano',
      });
      match('Proceso', {
        r'\btorrado\b': 'Torrado',
        r'\btostado\b': 'Tostado',
      });
      match('Presentación', {
        r'\bdoy\s?pack\b': 'Doypack',
        r'\bfrasco\b': 'Frasco',
        r'\bsaquitos?\b': 'Saquitos',
        r'\bcapsulas?\b': 'Cápsulas',
        r'\blata\b': 'Lata',
        r'\bpaquete\b': 'Paquete',
      });
    } else if (category == 'Gaseosas') {
      match('Tipo', {
        r'\bsin azucar\b|\bzero\b|\bno sugar\b': 'Sin azúcar / Zero',
        r'\blight\b|\bliviana\b': 'Light',
        r'\bregular\b|\boriginal\b|\bcomun\b': 'Regular',
      });
      match('Envase', {
        r'\bretornable\b': 'Retornable',
        r'\bdescartable\b': 'Descartable',
        r'\blata\b': 'Lata',
        r'\bbotella\b': 'Botella',
      });
    } else if (category == 'Atún') {
      match('Preparación', {
        r'\bal natural\b': 'Al natural',
        r'\ben aceite\b': 'En aceite',
        r'\ben agua\b': 'En agua',
      });
      match('Presentación', {
        r'\blomitos?\b': 'Lomitos',
        r'\bdesmenuzado\b': 'Desmenuzado',
        r'\btrozos?\b': 'Trozos',
      });
    } else if (category == 'Paté') {
      match('Variedad', {
        r'\b(jamon|jamonada)\b': 'Jamón',
        r'\bcerdo\b': 'Cerdo',
        r'\bpate de higado\b': 'Hígado',
        r'\bave\b|\bpollo\b': 'Ave',
      });
    } else if (category == 'Yogur') {
      match('Tipo', {
        r'\b(griego|estilo griego)\b': 'Griego',
        r'\b bebible\b|\bbebible\b': 'Bebible',
        r'\bfirme\b': 'Firme',
        r'\bdescremado\b': 'Descremado',
        r'\bentero\b': 'Entero',
        r'\bsin lactosa\b': 'Sin lactosa',
      });
      match('Sabor', {
        r'\bfrutilla\b': 'Frutilla',
        r'\bvainilla\b': 'Vainilla',
        r'\bdurazno\b': 'Durazno',
        r'\bnatural\b': 'Natural',
      });
    } else if (category == 'Crema') {
      match('Tipo', {
        r'\b(para cocinar|cocina)\b': 'Para cocinar',
        r'\b(para batir|chantilly)\b': 'Para batir',
        r'\bliviana\b|\blight\b': 'Liviana',
        r'\bdoble\b': 'Doble',
      });
    } else if (category == 'Manteca') {
      match('Variante', {
        r'\bsin sal\b': 'Sin sal',
        r'\bcon sal\b': 'Con sal',
      });
      match('Presentación', {
        r'\bpote\b': 'Pote',
        r'\bpan\b': 'Pan',
        r'\bpapel\b': 'Envoltorio',
        r'\bpack\b': 'Pack',
      });
    }

    // Extract only quantities actually present in the product title/variant.
    final size = RegExp(
      r'(\d+(?:[.,]\d+)?)\s?(kg|grs?|g|gramos?|ml|cc|lts?|l|litros?)\b',
    ).firstMatch(text);
    if (size != null) {
      final rawUnit = size.group(2)!;
      final amount = double.tryParse(size.group(1)!.replaceAll(',', '.'));
      final unit = rawUnit.startsWith('gr') || rawUnit.startsWith('gram')
          ? 'g'
          : rawUnit == 'cc'
              ? 'ml'
              : rawUnit.startsWith('l')
                  ? 'l'
                  : rawUnit;
      if (category == 'Leche' && amount != null && unit == 'ml' && amount >= 1000) {
        final liters = amount / 1000;
        result['Contenido'] = '${liters == liters.roundToDouble() ? liters.toInt() : liters} L';
      } else if (category == 'Leche' && amount != null && unit == 'l') {
        result['Contenido'] = '${amount == amount.roundToDouble() ? amount.toInt() : amount} L';
      } else {
        result['Contenido'] = '${size.group(1)} $unit';
      }
    }
    return result;
  }

  static bool matchesBrand(String category, String brand, String productText) {
    final normalizedBrand = normalize(brand);
    return normalizedBrand.isEmpty || normalize(productText).contains(normalizedBrand);
  }

  static Map<String, List<String>> available(
    String category,
    Iterable<String> productNames,
  ) {
    final values = <String, Set<String>>{};
    for (final name in productNames) {
      if (!isCategoryProduct(category, name)) continue;
      for (final entry in extract(category, name).entries) {
        values.putIfAbsent(entry.key, () => <String>{}).add(entry.value);
      }
    }
    return values.map((key, set) {
      final sorted = set.toList()..sort();
      return MapEntry(key, sorted);
    });
  }

  static String? categoryForQuery(String query) {
    final normalized = normalize(query).trim();
    for (final entry in categories.entries) {
      if (normalized == normalize(entry.value) || normalized == normalize(entry.key) || normalized.startsWith('${normalize(entry.value)} ') || normalized.startsWith('${normalize(entry.key)} ')) return entry.key;
    }
    return null;
  }

  static bool matches(
    String category,
    String productName,
    Map<String, String> selected,
  ) {
    if (selected.isEmpty) return true;
    final attributes = extract(category, productName);
    return selected.entries.every(
      (entry) => attributes[entry.key] == entry.value,
    );
  }
}

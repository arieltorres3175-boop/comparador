class ProductTaxonomy {
  static const groups = <String, List<String>>{
    'Almacén': [
      'Arroz', 'Fideos', 'Pastas', 'Harinas', 'Premezclas', 'Polenta',
      'Legumbres', 'Lentejas', 'Porotos', 'Garbanzos', 'Conservas',
      'Atún', 'Sardinas', 'Paté', 'Puré de tomate', 'Salsas', 'Mayonesa',
      'Ketchup', 'Mostaza', 'Vinagre', 'Aceite', 'Aceitunas', 'Pickles',
      'Sal', 'Azúcar', 'Edulcorante', 'Mermeladas', 'Dulce de leche',
      'Miel', 'Galletitas', 'Bizcochos', 'Tostadas', 'Pan rallado',
      'Rebozadores', 'Caldos', 'Sopas', 'Condimentos', 'Especias',
      'Aderezos', 'Snacks', 'Papas fritas', 'Frutos secos', 'Chocolates',
      'Caramelos', 'Alfajores', 'Turrones',
    ],
    'Lácteos y refrigerados': [
      'Leche', 'Manteca', 'Margarina', 'Crema', 'Yogur', 'Quesos',
      'Queso crema', 'Ricota', 'Postres lácteos', 'Flanes', 'Leche en polvo',
      'Leche condensada', 'Tapas de empanadas', 'Tapas de tartas',
      'Pastas frescas', 'Salchichas', 'Fiambres', 'Jamón', 'Mortadela',
      'Salame', 'Panceta',
    ],
    'Carnes y pescados': [
      'Carne vacuna', 'Pollo', 'Cerdo', 'Pescado', 'Mariscos',
      'Hamburguesas', 'Milanesas', 'Chorizos', 'Morcillas',
    ],
    'Frutas, verduras y panadería': [
      'Frutas', 'Verduras', 'Hortalizas', 'Papa', 'Cebolla', 'Tomate',
      'Lechuga', 'Banana', 'Manzana', 'Cítricos', 'Frutas secas',
      'Pan', 'Pan lactal', 'Facturas', 'Tortillas', 'Masas',
    ],
    'Bebidas': [
      'Agua', 'Gaseosas', 'Jugos', 'Aguas saborizadas', 'Isotónicas',
      'Energizantes', 'Bebidas en polvo', 'Cerveza sin alcohol',
      'Vinos', 'Espumantes', 'Licores', 'Café', 'Cacao', 'Té', 'Yerba mate',
      'Mate cocido', 'Leches vegetales',
    ],
    'Congelados': [
      'Helados', 'Vegetales congelados', 'Papas congeladas',
      'Pizzas congeladas', 'Hamburguesas congeladas', 'Comidas listas',
      'Postres congelados',
    ],
    'Desayuno y merienda': [
      'Cereales', 'Granola', 'Avena', 'Cacao', 'Café', 'Té', 'Yerba mate',
      'Galletitas', 'Mermeladas', 'Miel', 'Dulce de leche',
    ],
    'Limpieza del hogar': [
      'Detergente', 'Jabón en polvo', 'Jabón líquido', 'Suavizante',
      'Lavandina', 'Desinfectantes', 'Limpiadores', 'Limpiavidrios',
      'Desengrasantes', 'Limpia pisos', 'Lustra muebles', 'Esponjas',
      'Paños', 'Trapos', 'Guantes', 'Bolsas de residuos', 'Insecticidas',
      'Destapacañerías', 'Pastillas para baño', 'Limpiadores de baño',
    ],
    'Perfumería e higiene': [
      'Jabón de tocador', 'Shampoo', 'Acondicionador', 'Crema dental',
      'Cepillos dentales', 'Enjuague bucal', 'Desodorantes', 'Talco',
      'Papel higiénico', 'Pañuelos', 'Toallas femeninas', 'Protectores',
      'Apósitos', 'Algodón', 'Hisopos', 'Pañales', 'Toallitas húmedas',
      'Cuidado de la piel', 'Afeitado', 'Protección solar',
    ],
    'Bebés': [
      'Fórmula infantil', 'Alimentos para bebés', 'Pañales', 'Toallitas húmedas',
      'Higiene para bebés',
    ],
    'Mascotas': [
      'Alimento para perros', 'Alimento para gatos', 'Piedras sanitarias',
      'Accesorios para mascotas', 'Snacks para mascotas',
    ],
    'Bazar y otros': [
      'Pilas', 'Focos', 'Papel aluminio', 'Film', 'Servilletas',
      'Vasos descartables', 'Platos descartables', 'Utensilios',
      'Almacenamiento', 'Accesorios de cocina',
    ],
  };

  static List<String> get allProducts => groups.values
      .expand((items) => items)
      .toSet()
      .toList(growable: false);
}

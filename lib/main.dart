import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import 'services/catalog_service.dart';
import 'services/product_facets.dart';
import 'services/product_taxonomy.dart';
import 'services/pricing_models.dart';
import 'services/weekly_optimizer.dart';
import 'services/promotion_service.dart';
import 'services/location_service.dart';

void main() => runApp(const ComparadorApp());

class ComparadorApp extends StatelessWidget {
  const ComparadorApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'Comparador inteligente',
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF176B52)),
        scaffoldBackgroundColor: const Color(0xFFF6F8F7),
      ),
      home: const HomePage(),
    );
  }
}

class Store {
  const Store(this.name, this.url);
  final String name;
  final String url;
}

const stores = <Store>[
  Store('Carrefour', 'https://www.carrefour.com.ar/'),
  Store('Jumbo', 'https://www.jumbo.com.ar/'),
  Store('Coto', 'https://www.cotodigital.com.ar/'),
  Store('Disco', 'https://www.disco.com.ar/'),
  Store('Vea', 'https://www.vea.com.ar/'),
  Store('ChangoMás', 'https://www.masonline.com.ar/'),
  Store('DIA', 'https://diaonline.supermercadosdia.com.ar/'),
];

class ShoppingItem {
  ShoppingItem(
    this.name, {
    this.quantity = 1,
    this.ean,
    this.brand,
    this.variant,
    this.image,
    this.offers = const [],
    this.observedAt,
    this.checked = false,
  });

  final String name;
  int quantity;
  bool checked;
  final String? ean;
  String? brand;
  String? variant;
  String? image;
  List<StoreOffer> offers;
  DateTime? observedAt;

  Map<String, dynamic> toJson() => {
        'name': name,
        'quantity': quantity,
        'ean': ean,
        'brand': brand,
        'variant': variant,
        'image': image,
        'offers': offers.map((offer) => offer.toJson()).toList(),
        'observedAt': observedAt?.toIso8601String(),
        'checked': checked,
      };

  factory ShoppingItem.fromJson(Map<String, dynamic> json) => ShoppingItem(
        json['name'] as String,
        quantity: (json['quantity'] as num?)?.toInt() ?? 1,
        ean: json['ean']?.toString(),
        brand: json['brand']?.toString(),
        variant: json['variant']?.toString(),
        image: json['image']?.toString(),
        offers: (json['offers'] as List<dynamic>? ?? [])
            .whereType<Map<String, dynamic>>()
            .map(StoreOffer.fromJson)
            .toList(),
        observedAt: DateTime.tryParse(json['observedAt']?.toString() ?? ''),
        checked: json['checked'] == true,
      );
}


class SavedShoppingList {
  SavedShoppingList({required this.id, required this.name, required this.createdAt, required this.items});
  final String id;
  String name;
  final DateTime createdAt;
  List<ShoppingItem> items;
  Map<String, dynamic> toJson() => {
    'id': id, 'name': name, 'createdAt': createdAt.toIso8601String(),
    'items': items.map((item) => item.toJson()).toList(),
  };
  factory SavedShoppingList.fromJson(Map<String, dynamic> json) => SavedShoppingList(
    id: json['id']?.toString() ?? DateTime.now().microsecondsSinceEpoch.toString(),
    name: json['name']?.toString() ?? 'Compra guardada',
    createdAt: DateTime.tryParse(json['createdAt']?.toString() ?? '') ?? DateTime.now(),
    items: (json['items'] as List<dynamic>? ?? [])
      .whereType<Map<String, dynamic>>().map(ShoppingItem.fromJson).toList(),
  );
}

class _BasketTotal {
  const _BasketTotal(this.store, this.total, this.missing, this.pricedProducts);
  final String store;
  /// Sum of products with a published price; partial unless missing == 0.
  final double total;
  final int missing;
  final int pricedProducts;
}

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final searchController = TextEditingController();
  final brandFilterController = TextEditingController();
  final variantFilterController = TextEditingController();
  final packageFilterController = TextEditingController();
  final sizeFilterController = TextEditingController();
  final basket = <ShoppingItem>[];
  final savedPurchases = <SavedShoppingList>[];
  String? editingSavedPurchaseId;
  final catalogService = CatalogService();
  final localityController = TextEditingController();
  final provinceController = TextEditingController();
  final postalCodeController = TextEditingController();
  bool locatingLocation = false;
  double? gpsLatitude;
  double? gpsLongitude;
  String? locationStatus;
  bool loadingBranches = false;
  String? branchDirectoryError;
  BranchDirectoryResult? branchDirectory;
  String? selectedPromotionZone;
  Set<String> selectedPaymentMethods = {};
  PromotionChannel selectedChannel = PromotionChannel.either;
  int page = 0;
  bool loading = true;
  bool searching = false;
  bool loadingDiscovery = false;
  int discoveryRequest = 0;
  String? discoveryError;
  String? message;
  String? searchError;
  String? selectedBrand;
  String? selectedCategory;
  final Map<String, String> selectedFacets = {};
  String sortMode = 'price';
  CatalogSearchResult? searchResult;
  CatalogSearchResult? discoveryResult;

  @override
  void initState() {
    super.initState();
    _loadBasket();
  }

  @override
  void dispose() {
    searchController.dispose();
    brandFilterController.dispose();
    variantFilterController.dispose();
    packageFilterController.dispose();
    sizeFilterController.dispose();
    localityController.dispose();
    provinceController.dispose();
    postalCodeController.dispose();
    catalogService.close();
    super.dispose();
  }

  Future<void> _loadBasket() async {
    var shouldDetectLocation = false;
    var refreshPreviouslyAuthorizedGps = false;
    try {
      final prefs = await SharedPreferences.getInstance();
      shouldDetectLocation = !(prefs.getBool('location_detection_attempted_v1') ?? false);
      refreshPreviouslyAuthorizedGps =
          prefs.getString('location_source_v1') == 'gps';
      shouldDetectLocation = shouldDetectLocation || refreshPreviouslyAuthorizedGps;
      localityController.text = prefs.getString('user_locality_v1') ?? '';
      provinceController.text = prefs.getString('user_province_v1') ?? '';
      postalCodeController.text = prefs.getString('user_postal_code_v1') ?? '';
      gpsLatitude = prefs.getDouble('user_latitude_v1');
      gpsLongitude = prefs.getDouble('user_longitude_v1');
      selectedPromotionZone = prefs.getString('promotion_zone_v1');
      selectedPaymentMethods = prefs.getStringList('promotion_payment_methods_v1')?.toSet() ?? {};
      selectedChannel = PromotionChannel.values.firstWhere(
        (value) => value.name == prefs.getString('promotion_channel_v1'),
        orElse: () => PromotionChannel.either,
      );
      final savedRaw = prefs.getString('saved_purchases_v1');
      if (savedRaw != null) {
        final decodedSaved = jsonDecode(savedRaw) as List<dynamic>;
        savedPurchases..clear()..addAll(decodedSaved.whereType<Map<String, dynamic>>().map(SavedShoppingList.fromJson));
      }
      final raw = prefs.getString('shopping_list_v1');
      if (raw != null) {
        final decoded = jsonDecode(raw) as List<dynamic>;
        basket
          ..clear()
          ..addAll(decoded.map((item) =>
              ShoppingItem.fromJson(item as Map<String, dynamic>)));
      }
    } catch (_) {
      message = 'No se pudo recuperar la lista guardada.';
    }
    if (mounted) setState(() => loading = false);
    if (shouldDetectLocation) {
      if (refreshPreviouslyAuthorizedGps || localityController.text.trim().isEmpty) {
        await _detectLocation(automatic: true);
      } else {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setBool('location_detection_attempted_v1', true);
      }
    }
  }

  Future<void> _detectLocation({bool automatic = false}) async {
    if (locatingLocation) return;
    if (mounted) setState(() => locatingLocation = true);
    try {
      final prefs = await SharedPreferences.getInstance();
      if (automatic) {
        await prefs.setBool('location_detection_attempted_v1', true);
      }
      final detected = await LocationService().determineLocation();
      localityController.text = detected.locality;
      provinceController.text = detected.province;
      await prefs.setString('user_locality_v1', detected.locality);
      await prefs.setString('user_province_v1', detected.province);
      await prefs.setDouble('user_latitude_v1', detected.latitude);
      await prefs.setDouble('user_longitude_v1', detected.longitude);
      await prefs.setString('location_source_v1', 'gps');
      if (mounted) {
        setState(() {
          gpsLatitude = detected.latitude;
          gpsLongitude = detected.longitude;
          locationStatus = 'Ubicación detectada: ${detected.displayName}';
        });
        if (!automatic) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Ubicación actualizada: ${detected.displayName}')),
          );
        }
      }
    } catch (error) {
      final detail = error.toString().replaceFirst('Exception: ', '');
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove('user_latitude_v1');
      await prefs.remove('user_longitude_v1');
      if (mounted) {
        setState(() {
          gpsLatitude = null;
          gpsLongitude = null;
          locationStatus = detail;
        });
        if (!automatic) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(detail)),
          );
        }
      }
    } finally {
      if (mounted) setState(() => locatingLocation = false);
    }
  }

  Future<void> _loadVerifiedBranches() async {
    final locality = localityController.text.trim();
    final province = provinceController.text.trim();
    final postalCode = postalCodeController.text.trim();
    if (locality.isEmpty && province.isEmpty && postalCode.isEmpty) {
      setState(() {
        branchDirectory = null;
        branchDirectoryError = 'Completá localidad, provincia o código postal para consultar sucursales.';
      });
      return;
    }
    setState(() {
      loadingBranches = true;
      branchDirectoryError = null;
      branchDirectory = null;
    });
    try {
      final result = await catalogService.lookupBranches(
        locality: locality,
        province: province,
        postalCode: postalCode,
      );
      if (!mounted) return;
      setState(() => branchDirectory = result);
    } catch (error) {
      if (!mounted) return;
      setState(() => branchDirectoryError =
          error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => loadingBranches = false);
    }
  }

  Future<void> _savePreferences() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('user_locality_v1', localityController.text.trim());
    await prefs.setString('user_province_v1', provinceController.text.trim());
    await prefs.setString('user_postal_code_v1', postalCodeController.text.trim());
    if (selectedPromotionZone == null) {
      await prefs.remove('promotion_zone_v1');
    } else {
      await prefs.setString('promotion_zone_v1', selectedPromotionZone!);
    }
    await prefs.setStringList('promotion_payment_methods_v1',
      selectedPaymentMethods.toList()..sort());
    await prefs.setString('promotion_channel_v1', selectedChannel.name);
  }

  Future<void> _openPreferences() async {
    final api = PromotionApiService();
    PromotionOptions? options;
    String? loadError;
    try {
      options = await api.fetchOptions();
    } catch (_) {
      loadError = 'No se pudieron consultar las zonas y medios de pago verificados.';
    } finally {
      api.close();
    }
    if (!mounted) return;
    final originalLocality = localityController.text.trim();
    final originalProvince = provinceController.text.trim();
    final locality = TextEditingController(text: localityController.text);
    final province = TextEditingController(text: provinceController.text);
    final postalCode = TextEditingController(text: postalCodeController.text);
    var zone = selectedPromotionZone;
    final payments = {...selectedPaymentMethods};
    final zoneOptions = [...?options?.zones];
    if (zone != null && !zoneOptions.any((item) => item.id == zone)) {
      zoneOptions.add(PromotionOption(
        id: zone, label: '$zone (sin cobertura vigente)',
      ));
    }
    final paymentOptions = [...?options?.paymentMethods];
    for (final id in payments) {
      if (!paymentOptions.any((item) => item.id == id)) {
        paymentOptions.add(PromotionOption(
          id: id, label: '$id (sin beneficio vigente)',
        ));
      }
    }
    var channel = selectedChannel;
    var saved = false;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, refreshDialog) => AlertDialog(
          title: const Text('Mi ubicación y beneficios'),
          content: SizedBox(
            width: 420,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Localidad'),
                  const SizedBox(height: 6),
                  TextField(
                    controller: locality,
                    textCapitalization: TextCapitalization.words,
                    decoration: const InputDecoration(
                      hintText: 'Ej.: Berazategui',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text('Provincia'),
                  const SizedBox(height: 6),
                  TextField(
                    controller: province,
                    textCapitalization: TextCapitalization.words,
                    decoration: const InputDecoration(
                      hintText: 'Ej.: Buenos Aires',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text('Código postal'),
                  const SizedBox(height: 6),
                  TextField(
                    controller: postalCode,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(
                      hintText: 'Ej.: 1884 o B1884ABC',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  if (locationStatus != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      locationStatus!,
                      style: const TextStyle(fontSize: 12, color: Colors.black54),
                    ),
                  ],
                  const SizedBox(height: 8),
                  const Text(
                    'La localidad se guarda como referencia. No se asigna una zona automáticamente sin una correspondencia verificada. Si autorizás GPS, las coordenadas se usan para buscar sucursales SEPA cercanas; si el permiso se revoca, se descartan.',
                    style: TextStyle(fontSize: 12, color: Colors.black54),
                  ),
                  const Divider(height: 28),
                  const Text('Zona con promociones verificadas',
                    style: TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  if (loadError != null)
                    Text(loadError, style: const TextStyle(color: Colors.deepOrange))
                  else if (zoneOptions.isEmpty)
                    const Text(
                      'Todavía no hay zonas con promociones verificadas y vigentes disponibles.',
                      style: TextStyle(fontSize: 12, color: Colors.black54),
                    )
                  else
                    DropdownButtonFormField<String>(
                      value: zone,
                      isExpanded: true,
                      decoration: const InputDecoration(border: OutlineInputBorder()),
                      hint: const Text('Elegí una zona'),
                      items: zoneOptions.map((item) => DropdownMenuItem(
                        value: item.id, child: Text(item.label),
                      )).toList(),
                      onChanged: (value) => refreshDialog(() => zone = value),
                    ),
                  const Divider(height: 28),
                  const Text('Mis medios de pago',
                    style: TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  if (paymentOptions.isEmpty)
                    const Text(
                      'Los medios de pago aparecerán cuando existan beneficios verificados para ellos.',
                      style: TextStyle(fontSize: 12, color: Colors.black54),
                    )
                  else
                    ...paymentOptions.map((item) => CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      dense: true,
                      value: payments.contains(item.id),
                      title: Text(item.label),
                      onChanged: (checked) => refreshDialog(() {
                        if (checked == true) {
                          payments.add(item.id);
                        } else {
                          payments.remove(item.id);
                        }
                      }),
                    )),
                  const Divider(height: 28),
                  const Text('¿Dónde vas a comprar?',
                    style: TextStyle(fontWeight: FontWeight.w700)),
                  DropdownButtonFormField<PromotionChannel>(
                    value: channel,
                    isExpanded: true,
                    decoration: const InputDecoration(border: OutlineInputBorder()),
                    items: const [
                      DropdownMenuItem(value: PromotionChannel.either, child: Text('Sin definir')),
                      DropdownMenuItem(value: PromotionChannel.inStore, child: Text('En el local')),
                      DropdownMenuItem(value: PromotionChannel.online, child: Text('Por internet')),
                    ],
                    onChanged: (value) => refreshDialog(() {
                      if (value != null) channel = value;
                    }),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () {
                final normalizedPostalCode = postalCode.text.trim()
                    .toUpperCase().replaceAll(RegExp(r'\s+'), '');
                final validPostalCode = normalizedPostalCode.isEmpty ||
                    RegExp(r'^\d{4}$|^[A-Z]\d{4}$|^[A-Z]\d{4}[A-Z]{3}$')
                        .hasMatch(normalizedPostalCode);
                if (!validPostalCode) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('Ingresá un código postal argentino válido: 4 dígitos o CPA (ej. B1884ABC).'),
                    ),
                  );
                  return;
                }
                localityController.text = locality.text.trim();
                provinceController.text = province.text.trim();
                postalCodeController.text = normalizedPostalCode;
                selectedPromotionZone = zone;
                selectedPaymentMethods = payments;
                selectedChannel = channel;
                saved = true;
                Navigator.pop(dialogContext);
              },
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    locality.dispose();
    province.dispose();
    postalCode.dispose();
    if (saved && mounted) {
      setState(() {
        branchDirectory = null;
        branchDirectoryError = null;
      });
      if (localityController.text.trim() != originalLocality ||
          provinceController.text.trim() != originalProvince) {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString('location_source_v1', 'manual');
        await prefs.remove('user_latitude_v1');
        await prefs.remove('user_longitude_v1');
        if (mounted) {
          setState(() {
            gpsLatitude = null;
            gpsLongitude = null;
          });
        }
      }
      await _savePreferences();
    }
  }

  Future<void> _saveBasket() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      'shopping_list_v1',
      jsonEncode(basket.map((item) => item.toJson()).toList()),
    );
  }


  Future<void> _saveSavedPurchases() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('saved_purchases_v1',
      jsonEncode(savedPurchases.map((purchase) => purchase.toJson()).toList()));
  }

  List<ShoppingItem> _copyShoppingItems(Iterable<ShoppingItem> source) =>
    source.map((item) {
      final copy = ShoppingItem.fromJson(jsonDecode(jsonEncode(item.toJson())) as Map<String, dynamic>);
      copy.checked = false;
      return copy;
    }).toList();

  Future<void> _savePurchaseAsTemplate() async {
    if (basket.isEmpty) return;
    var purchaseName = 'Compra ' + (savedPurchases.length + 1).toString();
    final name = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Guardar compra realizada'),
        content: TextField(autofocus: true, maxLength: 40,
          decoration: const InputDecoration(labelText: 'Nombre de la compra',
            hintText: 'Ej.: Compra mensual', border: OutlineInputBorder()),
          onChanged: (value) => purchaseName = value,
          onSubmitted: (value) => Navigator.pop(dialogContext, value.trim())),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, purchaseName.trim()),
            child: const Text('Guardar')),
        ]));
    if (!mounted || name == null || name.trim().isEmpty) return;
    final purchase = SavedShoppingList(
      id: DateTime.now().microsecondsSinceEpoch.toString(), name: name.trim(),
      createdAt: DateTime.now(), items: _copyShoppingItems(basket));
    setState(() {
      savedPurchases.insert(0, purchase);
      editingSavedPurchaseId = purchase.id;
      page = 4;
    });
    await _saveSavedPurchases();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Compra guardada. Podés reutilizarla y editarla cuando quieras.')));
  }

  Future<void> _updateSavedPurchase() async {
    final id = editingSavedPurchaseId;
    if (id == null) return;
    final index = savedPurchases.indexWhere((item) => item.id == id);
    if (index < 0) return;
    setState(() => savedPurchases[index].items = _copyShoppingItems(basket));
    await _saveSavedPurchases();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('Se actualizaron los productos de "' + savedPurchases[index].name + '".')));
  }

  Future<void> _openSavedPurchase(SavedShoppingList purchase) async {
    setState(() {
      basket..clear()..addAll(_copyShoppingItems(purchase.items));
      editingSavedPurchaseId = purchase.id;
      page = 2;
    });
    await _saveBasket();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('"' + purchase.name + '" está lista para editar o comparar.')));
  }

  Future<void> _deleteSavedPurchase(SavedShoppingList purchase) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Eliminar compra guardada'),
        content: Text('¿Querés eliminar "' + purchase.name + '"? Esta acción no se puede deshacer.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Eliminar')),
        ]));
    if (confirmed != true) return;
    setState(() {
      savedPurchases.removeWhere((item) => item.id == purchase.id);
      if (editingSavedPurchaseId == purchase.id) editingSavedPurchaseId = null;
    });
    await _saveSavedPurchases();
  }

  Widget _savedPurchasesPage() {
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        const Text('Mis compras', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        const Text('Guardá las compras que ya realizaste para repetirlas sin volver a buscar cada producto.',
          style: TextStyle(color: Colors.black54, height: 1.35)),
        const SizedBox(height: 14),
        if (savedPurchases.isEmpty)
          const _Notice(title: 'Todavía no guardaste compras',
            body: 'Después de hacer una compra, entrá en Mi lista y tocá "Guardar compra realizada". Se conservarán los productos identificados, sus códigos, presentaciones y fotos disponibles.',
            icon: Icons.inventory_2_outlined)
        else
          ...savedPurchases.map((purchase) {
            final exactCount = purchase.items.where((item) => item.ean != null && item.ean!.isNotEmpty).length;
            final preview = purchase.items.take(4).toList();
            return Card(
              elevation: 0, margin: const EdgeInsets.only(bottom: 10),
              child: Padding(
                padding: const EdgeInsets.all(13),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    const Icon(Icons.shopping_bag_outlined, color: Color(0xFF176B52)),
                    const SizedBox(width: 9),
                    Expanded(child: Text(purchase.name,
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                    IconButton(tooltip: 'Eliminar compra guardada',
                      onPressed: () => _deleteSavedPurchase(purchase),
                      icon: const Icon(Icons.delete_outline)),
                  ]),
                  Text(purchase.items.length.toString() + ' productos · ' + exactCount.toString() +
                    ' identificados por EAN · Guardada el ' + _dateLabel(purchase.createdAt),
                    style: const TextStyle(color: Colors.black54, fontSize: 11)),
                  const SizedBox(height: 10),
                  Wrap(spacing: 7, runSpacing: 7,
                    children: preview.map((item) {
                      final image = item.image ?? item.offers.map((offer) => offer.image)
                        .whereType<String>().firstWhere((value) => value.isNotEmpty, orElse: () => '');
                      return Chip(
                        avatar: image.isEmpty ? const Icon(Icons.shopping_bag_outlined, size: 16)
                          : CircleAvatar(backgroundImage: NetworkImage(image)),
                        label: SizedBox(width: 145, child: Text(item.name, overflow: TextOverflow.ellipsis)));
                    }).toList()),
                  if (purchase.items.length > preview.length)
                    Text('+ ' + (purchase.items.length - preview.length).toString() + ' productos más',
                      style: const TextStyle(color: Colors.black54, fontSize: 11)),
                  const SizedBox(height: 8),
                  SizedBox(width: double.infinity,
                    child: FilledButton.icon(
                      onPressed: () => _openSavedPurchase(purchase),
                      icon: const Icon(Icons.replay),
                      label: const Text('Repetir o editar esta compra'))),
                ])));
          }),
        const SizedBox(height: 8),
        const _Notice(title: 'Tus datos quedan en este dispositivo',
          body: 'Las listas guardadas se almacenan localmente, sin suscripciones ni servicios pagos. Todavía no se sincronizan entre teléfonos.',
          icon: Icons.phone_android),
      ]);
  }


  String get query => searchController.text.trim();

  List<CatalogProduct> get _visibleProducts {
    final category = selectedCategory;
    final products = <CatalogProduct>[];
    for (final product in searchResult?.products ?? const <CatalogProduct>[]) {
      final matchingOffers = product.offers.where((offer) {
        final offerText = [offer.name, offer.variant ?? ''].join(' ');
        final categoryMatch = category == null ||
            ProductFacets.isCategoryProduct(category, offerText) ||
            ProductFacets.isCategoryProduct(category, product.name);
        final offerBrand = ProductFacets.normalize(
          offer.brand ?? product.brand ?? '',
        );
        final brandMatch = selectedBrand == null ||
            offerBrand == ProductFacets.normalize(selectedBrand!);
        final facetMatch = category == null ||
            ProductFacets.matches(
              category,
              offerText.isEmpty ? product.name : offerText,
              selectedFacets,
            );
        return categoryMatch && brandMatch && facetMatch;
      }).toList();
      if (matchingOffers.isEmpty) continue;
      // If one store confirms an exact EAN match, keep every store offer for
      // that same barcode even when another retailer formats its title
      // differently (for example, omitting "botella" or "1 L").
      final visibleOffers = product.comparableByEan
          ? product.offers
          : matchingOffers;
      products.add(CatalogProduct(
        name: product.name,
        ean: product.ean,
        brand: product.brand,
        comparableByEan: product.comparableByEan,
        offers: visibleOffers,
      ));
    }
    if (sortMode == 'brand') {
      products.sort((a, b) => (a.brand ?? a.name)
          .toLowerCase()
          .compareTo((b.brand ?? b.name).toLowerCase()));
    } else {
      products.sort((a, b) =>
          a.offers.first.price.compareTo(b.offers.first.price));
    }
    return products;
  }

  void _updateCategoryFromQuery(String value) {
    final category = ProductFacets.categoryForQuery(value);
    if (category == selectedCategory) {
      // Rebuild the search page even when the query is not a known category.
      // The free-text quick-add button depends on query.length and otherwise
      // would stay hidden for ordinary searches such as "yerba mate".
      setState(() {});
      return;
    }
    setState(() {
      selectedCategory = category;
      selectedFacets.clear();
      selectedBrand = null;
      searchResult = null;
      discoveryResult = null;
      searchError = null;
      brandFilterController.clear();
      variantFilterController.clear();
      packageFilterController.clear();
      sizeFilterController.clear();
    });
    if (category != null) _loadCategoryDiscovery(category);
  }

  Future<void> _loadCategoryDiscovery(String category) async {
    final request = ++discoveryRequest;
    setState(() {
      loadingDiscovery = true;
      discoveryError = null;
      discoveryResult = null;
      selectedBrand = null;
      selectedFacets.clear();
    });
    try {
      // One category discovery per selection; the returned catalog records
      // are reused to populate all dependent dropdowns.
      final result = await catalogService.search(
        ProductFacets.categories[category]!,
        limit: 50,
        onProgress: (partialResult) {
          // Show brand/facet options as soon as the first supermarket
          // responds instead of waiting for every catalogue to finish.
          if (!mounted ||
              selectedCategory != category ||
              request != discoveryRequest) {
            return;
          }
          setState(() => discoveryResult = partialResult);
        },
      );
      if (!mounted || selectedCategory != category || request != discoveryRequest) return;
      setState(() => discoveryResult = result);
    } catch (error) {
      if (!mounted || selectedCategory != category || request != discoveryRequest) return;
      setState(() => discoveryError =
          error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted && request == discoveryRequest) setState(() => loadingDiscovery = false);
    }
  }

  bool _isCategoryCatalogProduct(CatalogProduct product) {
    final category = selectedCategory;
    if (category == null) return false;
    return product.offers.any((offer) =>
        ProductFacets.isCategoryProduct(category, offer.name) ||
        ProductFacets.isCategoryProduct(category, product.name));
  }

  List<String> get _availableBrandOptions {
    final values = <String, String>{};
    for (final product in discoveryResult?.products ?? const <CatalogProduct>[]) {
      if (!_isCategoryCatalogProduct(product)) continue;
      for (final offer in product.offers) {
        if (!ProductFacets.isCategoryProduct(
          selectedCategory!,
          offer.name,
        ) && !ProductFacets.isCategoryProduct(
          selectedCategory!,
          product.name,
        )) continue;
        final brand = (offer.brand ?? product.brand ?? '').trim();
        if (brand.isEmpty) continue;
        values.putIfAbsent(ProductFacets.normalize(brand), () => brand);
      }
    }
    final result = values.values.toList()
      ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
    return result;
  }

  List<CatalogProduct> get _productsForSelectedBrand {
    if (selectedBrand == null) return const [];
    final target = ProductFacets.normalize(selectedBrand!);
    return (discoveryResult?.products ?? const <CatalogProduct>[]).where((product) {
      if (!_isCategoryCatalogProduct(product)) return false;
      return product.offers.any((offer) {
        final offerCategoryMatch =
            ProductFacets.isCategoryProduct(selectedCategory!, offer.name) ||
            ProductFacets.isCategoryProduct(selectedCategory!, product.name);
        final brand = ProductFacets.normalize(offer.brand ?? product.brand ?? '');
        return offerCategoryMatch && brand == target;
      });
    }).toList();
  }

  Map<String, List<String>> get _brandFacetOptions {
    if (selectedCategory == null || selectedBrand == null) return const {};
    final target = ProductFacets.normalize(selectedBrand!);
    final names = _productsForSelectedBrand.expand((product) =>
        product.offers.where((offer) =>
          ProductFacets.normalize(offer.brand ?? product.brand ?? '') == target &&
          (ProductFacets.isCategoryProduct(selectedCategory!, offer.name) ||
           ProductFacets.isCategoryProduct(selectedCategory!, product.name))
        ).expand((offer) => [offer.name, offer.variant ?? '']));
    return ProductFacets.available(selectedCategory!, names);
  }

  String? _selectedFacetValue(Set<String> keys) {
    for (final key in keys) {
      if (selectedFacets.containsKey(key)) return selectedFacets[key];
    }
    return null;
  }

  Widget _catalogDropdown({
    required String label,
    required List<String> options,
    required String? value,
    required ValueChanged<String?>? onChanged,
    String? hint,
  }) {
    return DropdownButtonFormField<String>(
      value: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: label,
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
      ),
      hint: Text(hint ?? 'Seleccioná una opción'),
      key: ValueKey('$label|$value|${options.join('|')}'),
      items: options
          .map((option) => DropdownMenuItem<String>(
                value: option,
                child: Text(option, overflow: TextOverflow.ellipsis),
              ))
          .toList(),
      onChanged: options.isEmpty ? null : onChanged,
    );
  }

  void _selectFacetGroup(Set<String> keys, String? value) {
    setState(() {
      for (final key in keys) {
        selectedFacets.remove(key);
      }
      if (value != null) {
        for (final entry in _brandFacetOptions.entries) {
          if (keys.contains(entry.key) && entry.value.contains(value)) {
            selectedFacets[entry.key] = value;
            break;
          }
        }
      }
      variantFilterController.text = [
        _selectedFacetValue({'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}),
      ].whereType<String>().join(' ');
      packageFilterController.text = [
        _selectedFacetValue({'Envase', 'Presentación'}),
      ].whereType<String>().join(' ');
      sizeFilterController.text = _selectedFacetValue({'Contenido'}) ?? '';
    });
  }

  String get _specificSearchQuery => [
        query,
        brandFilterController.text.trim(),
      ].where((part) => part.isNotEmpty).join(' ');

  Future<void> _performSearch({
    bool keepDiscovery = false,
  }) async {
    if (query.length < 2 || searching) return;
    FocusScope.of(context).unfocus();
    setState(() {
      page = 1;
      searching = true;
      searchError = null;
      searchResult = null;
      if (!keepDiscovery) {
        searchResult = null;
        discoveryResult = null;
        selectedBrand = null;
        selectedFacets.clear();
        sortMode = 'price';
      }
    });
    try {
      final result = await catalogService.search(
        query,
        catalogQuery: _specificSearchQuery,
        limit: 50,
        latitude: gpsLatitude,
        longitude: gpsLongitude,
        onProgress: (partialResult) {
          if (!mounted) return;
          setState(() => searchResult = partialResult);
        },
      );
      if (!mounted) return;
      setState(() {
        searchResult = result;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() =>
          searchError = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => searching = false);
    }
  }

  Future<void> _copySearch() async {
    if (query.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: query));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Búsqueda copiada.')),
    );
  }

  Future<void> _openStore(Store store) async => _openUrl(store.url);

  Future<void> _openUrl(String? value) async {
    if (value == null || value.isEmpty) return;
    try {
      final opened = await launchUrl(
        Uri.parse(value),
        mode: LaunchMode.externalApplication,
      );
      if (!opened && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No se pudo abrir el enlace.')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No se pudo abrir el enlace.')),
        );
      }
    }
  }

  Future<void> _addQuickItem() async {
    final name = query;
    if (name.length < 2) return;
    final normalized = name.toLowerCase().trim();
    final index = basket.indexWhere(
      (item) => item.name.toLowerCase().trim() == normalized,
    );
    setState(() {
      if (index >= 0) {
        basket[index].quantity++;
        basket[index].checked = false;
      } else {
        basket.add(ShoppingItem(name));
      }
    });
    await _saveBasket();
    if (!mounted) return;
    searchController.clear();
    brandFilterController.clear();
    variantFilterController.clear();
    packageFilterController.clear();
    sizeFilterController.clear();
    setState(() {
      selectedCategory = null;
      selectedBrand = null;
      selectedFacets.clear();
      searchResult = null;
      discoveryResult = null;
      searchError = null;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Producto agregado a tu lista. Podés seguir cargando sin esperar los precios.')),
    );
  }

  Future<void> _addProduct(CatalogProduct product) async {
    final index = basket.indexWhere((item) {
      if (product.ean != null && product.ean!.isNotEmpty) {
        return item.ean == product.ean;
      }
      return item.ean == null &&
          item.name.toLowerCase() == product.name.toLowerCase();
    });
    setState(() {
      if (index >= 0) {
        basket[index].quantity++;
        basket[index].checked = false;
        basket[index].offers = product.offers;
        basket[index].brand = product.brand ?? (product.offers.isEmpty ? null : product.offers.first.brand);
        basket[index].variant = (product.offers.isEmpty ? null : product.offers.first.variant);
        basket[index].image = (product.offers.isEmpty ? null : product.offers.first.image);
        basket[index].observedAt = searchResult?.generatedAt ?? DateTime.now();
      } else {
        basket.add(ShoppingItem(
          product.name,
          ean: product.ean,
          brand: product.brand ?? (product.offers.isEmpty ? null : product.offers.first.brand),
          variant: (product.offers.isEmpty ? null : product.offers.first.variant),
          image: (product.offers.isEmpty ? null : product.offers.first.image),
          offers: product.offers,
          observedAt: searchResult?.generatedAt ?? DateTime.now(),
        ));
      }
    });
    await _saveBasket();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Producto agregado a tu lista.')),
    );
  }

  Future<void> _changeQuantity(ShoppingItem item, int delta) async {
    setState(() {
      item.quantity += delta;
      item.checked = false;
      if (item.quantity <= 0) basket.remove(item);
    });
    await _saveBasket();
  }

  Future<void> _removeItem(ShoppingItem item) async {
    setState(() => basket.remove(item));
    await _saveBasket();
  }

  Future<void> _toggleItemChecked(ShoppingItem item, bool checked) async {
    setState(() => item.checked = checked);
    await _saveBasket();
  }

  Future<void> _resetCheckedItems() async {
    setState(() {
      for (final item in basket) {
        item.checked = false;
      }
    });
    await _saveBasket();
  }

  Future<void> _shareShoppingList() async {
    if (basket.isEmpty) return;
    final text = StringBuffer('Mi lista de compras\n');
    final locality = localityController.text.trim();
    if (locality.isNotEmpty) text.writeln('Zona de referencia: $locality');
    text.writeln();
    for (final item in basket) {
      text.writeln('${item.checked ? '☑' : '☐'} ${item.quantity} × ${item.name}');
      if (item.ean != null && item.ean!.isNotEmpty) {
        text.writeln('   EAN: ${item.ean}');
      }
    }
    text.writeln();
    text.writeln('Lista creada con Comparador inteligente.');
    try {
      await Share.share(text.toString(), subject: 'Mi lista de compras');
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No se pudo abrir el menú para compartir.')),
        );
      }
    }
  }

  List<_BasketTotal> _basketTotals() {
    return stores.map((store) {
      var subtotal = 0.0;
      var missing = 0;
      var pricedProducts = 0;
      for (final item in basket) {
        final ean = item.ean?.trim();
        final matching = ean == null || ean.isEmpty
            ? <StoreOffer>[]
            : item.offers.where((offer) =>
                offer.store == store.name &&
                offer.ean?.trim() == ean &&
                offer.price >= 1).toList();
        // Published prices count regardless of stock (zero, unknown, or positive)
        // and regardless of when the user last refreshed the list.
        if (matching.isEmpty) {
          missing++;
        } else {
          matching.sort((a, b) => a.price.compareTo(b.price));
          subtotal += matching.first.price * item.quantity;
          pricedProducts++;
        }
      }
      return _BasketTotal(store.name, subtotal, missing, pricedProducts);
    }).toList();
  }

  String money(double amount) {
    final digits = amount.round().toString();
    final result = StringBuffer();
    for (var i = 0; i < digits.length; i++) {
      result.write(digits[i]);
      final remaining = digits.length - i - 1;
      if (remaining > 0 && remaining % 3 == 0) result.write('.');
    }
    return r'$' + result.toString();
  }

  String _dateLabel(DateTime? value) {
    if (value == null) return 'Sin fecha de consulta';
    final local = value.toLocal();
    final day = local.day.toString().padLeft(2, '0');
    final month = local.month.toString().padLeft(2, '0');
    final hour = local.hour.toString().padLeft(2, '0');
    final minute = local.minute.toString().padLeft(2, '0');
    return '$day/$month/${local.year} $hour:$minute';
  }

  String _promotionLabel(Map<String, dynamic> promotion) {
    final parts = <String>[];
    final description = promotion['text']?.toString();
    if (description != null && description.trim().isNotEmpty) {
      parts.add(description.trim());
    }
    final promotionalPrice = promotion['price'];
    if (promotionalPrice is num && promotionalPrice > 0) {
      parts.add('Precio promocional: ${money(promotionalPrice.toDouble())}');
    }
    final restriction = promotion['restriction']?.toString();
    if (restriction != null && restriction.trim().isNotEmpty) {
      parts.add(restriction.trim());
    }
    return parts.join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFFF6F8F7),
        title: const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('comparador inteligente',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 19)),
            Text('precios publicados en supermercados',
                style: TextStyle(fontSize: 11, color: Colors.black54)),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Detectar mi ubicación',
            onPressed: locatingLocation ? null : () => _detectLocation(),
            icon: locatingLocation
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.my_location),
          ),
          IconButton(
            tooltip: 'Ubicación y beneficios',
            onPressed: _openPreferences,
            icon: const Icon(Icons.tune),
          ),
          IconButton(
            tooltip: 'Mi lista',
            onPressed: () => setState(() => page = 2),
            icon: Badge(
              label: Text('${basket.length}'),
              child: const Icon(Icons.shopping_basket_outlined),
            ),
          ),
          IconButton(
            tooltip: 'Mis compras guardadas',
            onPressed: () => setState(() => page = 4),
            icon: const Icon(Icons.inventory_2_outlined),
          ),
          IconButton(
            tooltip: 'Comparar mi compra',
            onPressed: () => setState(() => page = 3),
            icon: const Icon(Icons.compare_arrows),
          ),
        ],
      ),
      body: SafeArea(
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : IndexedStack(
                index: page,
                children: [
                  _searchPage(),
                  _storesPage(),
                  _basketPage(),
                  ComparePage(
                    basket: basket,
                    storeIds: stores.map((store) => store.name).toList(),
                    refreshItem: (item) => catalogService.search(item.ean!, limit: 50, latitude: gpsLatitude, longitude: gpsLongitude),
                    onBasketChanged: _saveBasket,
                    promotionZone: selectedPromotionZone,
                    paymentMethodIds: selectedPaymentMethods.toList(),
                    channel: selectedChannel,
                    isActive: page == 3,
                  ),
                  _savedPurchasesPage(),
                ],
              ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: page,
        onDestinationSelected: (value) => setState(() => page = value),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.search), label: 'Buscar'),
          NavigationDestination(icon: Icon(Icons.storefront), label: 'Resultados'),
          NavigationDestination(icon: Icon(Icons.list_alt), label: 'Mi lista'),
          NavigationDestination(icon: Icon(Icons.compare_arrows), label: 'Comparar'),
          NavigationDestination(icon: Icon(Icons.inventory_2_outlined), label: 'Mis compras'),
        ],
      ),
    );
  }

  Future<void> _openProductDrawer() async {
    await showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'Cerrar productos',
      barrierColor: Colors.black54,
      transitionDuration: const Duration(milliseconds: 260),
      pageBuilder: (dialogContext, animation, secondaryAnimation) {
        return Align(
          alignment: Alignment.centerLeft,
          child: Material(
            color: const Color(0xFFF6F8F7),
            borderRadius: const BorderRadius.horizontal(
              right: Radius.circular(22),
            ),
            clipBehavior: Clip.antiAlias,
            child: SizedBox(
              width: MediaQuery.of(dialogContext).size.width * 0.86,
              height: double.infinity,
              child: SafeArea(
                child: Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(18, 18, 10, 12),
                      child: Row(
                        children: [
                          const Icon(Icons.shopping_bag_outlined,
                              color: Color(0xFF176B52)),
                          const SizedBox(width: 10),
                          const Expanded(
                            child: Text('PRODUCTOS',
                                style: TextStyle(
                                  fontWeight: FontWeight.w900,
                                  fontSize: 19,
                                  letterSpacing: 1.1,
                                )),
                          ),
                          IconButton(
                            tooltip: 'Cerrar',
                            onPressed: () => Navigator.pop(dialogContext),
                            icon: const Icon(Icons.close),
                          ),
                        ],
                      ),
                    ),
                    const Divider(height: 1),
                    const Padding(
                      padding: EdgeInsets.fromLTRB(18, 12, 18, 8),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Elegí una categoría y después el producto',
                          style: TextStyle(color: Colors.black54, fontSize: 12),
                        ),
                      ),
                    ),
                    Expanded(
                      child: ListView(
                        padding: const EdgeInsets.only(bottom: 20),
                        children: ProductTaxonomy.groups.entries.map((group) {
                          return ExpansionTile(
                            leading: const Icon(Icons.category_outlined,
                                color: Color(0xFF176B52)),
                            title: Text(group.key,
                                style: const TextStyle(fontWeight: FontWeight.w700)),
                            children: group.value.toSet().map((productType) {
                              return ListTile(
                                dense: true,
                                contentPadding:
                                    const EdgeInsets.only(left: 56, right: 18),
                                title: Text(productType),
                                trailing: const Icon(Icons.chevron_right, size: 19),
                                onTap: () {
                                  Navigator.pop(dialogContext);
                                  setState(() {
                                    selectedCategory = productType;
                                    selectedFacets.clear();
                                    selectedBrand = null;
                                    brandFilterController.clear();
                                    variantFilterController.clear();
                                    packageFilterController.clear();
                                    sizeFilterController.clear();
                                    searchResult = null;
                                    discoveryResult = null;
                                    searchError = null;
                                    searchController.text =
                                        ProductFacets.categories[productType] ?? productType.toLowerCase();
                                    page = 0;
                                  });
                                  _loadCategoryDiscovery(productType);
                                },
                              );
                            }).toList(),
                          );
                        }).toList(),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
      transitionBuilder: (context, animation, secondaryAnimation, child) {
        final slide = Tween<Offset>(
          begin: const Offset(-1, 0),
          end: Offset.zero,
        ).animate(CurvedAnimation(
          parent: animation,
          curve: Curves.easeOutCubic,
        ));
        return SlideTransition(position: slide, child: child);
      },
    );
  }

  Widget _searchPage() {
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF176B52), Color(0xFF2B8A69)],
            ),
            borderRadius: BorderRadius.circular(22),
          ),
          child: const Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Una búsqueda, siete supermercados',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 21,
                      fontWeight: FontWeight.bold)),
              SizedBox(height: 7),
              Text(
                'Buscá por nombre o código de barras. Elegí la presentación exacta y compará los precios publicados.',
                style: TextStyle(color: Colors.white, height: 1.35),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Card(
          margin: EdgeInsets.zero,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  const Icon(Icons.tune, color: Color(0xFF176B52)),
                  const SizedBox(width: 8),
                  const Expanded(child: Text('Tu perfil de compra',
                    style: TextStyle(fontWeight: FontWeight.w800))),
                  TextButton(onPressed: _openPreferences,
                    child: Text(
                      localityController.text.trim().isEmpty ||
                              provinceController.text.trim().isEmpty ||
                              postalCodeController.text.trim().isEmpty
                          ? 'Completar perfil'
                          : 'Editar perfil',
                    )),
                ]),
                Text(
                  [
                    if (localityController.text.trim().isNotEmpty)
                      localityController.text.trim(),
                    if (provinceController.text.trim().isNotEmpty)
                      provinceController.text.trim(),
                    if (postalCodeController.text.trim().isNotEmpty)
                      'CP ${postalCodeController.text.trim()}',
                  ].join(' · ').isEmpty
                    ? 'Completá tu perfil para guardar tu ubicación y tus preferencias de compra.'
                    : [
                        if (localityController.text.trim().isNotEmpty)
                          localityController.text.trim(),
                        if (provinceController.text.trim().isNotEmpty)
                          provinceController.text.trim(),
                        if (postalCodeController.text.trim().isNotEmpty)
                          'CP ${postalCodeController.text.trim()}',
                      ].join(' · '),
                  style: const TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const Padding(
                  padding: EdgeInsets.only(top: 6),
                  child: Text(
                    'La ubicación permite consultar sucursales verificadas. Por ahora no modifica los precios de los supermercados.',
                    style: TextStyle(fontSize: 11, color: Colors.black54),
                  ),
                ),
                if (localityController.text.trim().isEmpty ||
                    provinceController.text.trim().isEmpty ||
                    postalCodeController.text.trim().isEmpty)
                  const Padding(
                    padding: EdgeInsets.only(top: 6),
                    child: Text('Perfil pendiente: completá localidad, provincia y código postal.',
                      style: TextStyle(fontSize: 11, color: Colors.deepOrange)),
                  ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: loadingBranches ? null : _loadVerifiedBranches,
                    icon: loadingBranches
                        ? const SizedBox(width: 16, height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.store_mall_directory_outlined),
                    label: Text(loadingBranches
                        ? 'Consultando sucursales…'
                        : 'Buscar sucursales verificadas'),
                  ),
                ),
                if (branchDirectoryError != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(branchDirectoryError!,
                      style: const TextStyle(fontSize: 12, color: Colors.deepOrange)),
                  ),
                if (branchDirectory != null) ...[
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      branchDirectory!.count == 0
                          ? 'No encontramos sucursales verificadas para estos datos.'
                          : '${branchDirectory!.count} sucursal(es) verificadas encontradas',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                  ),
                  Text(branchDirectory!.note,
                    style: const TextStyle(fontSize: 11, color: Colors.black54)),
                  ...branchDirectory!.branches.take(5).map((branch) {
                    final details = [
                      branch['address']?.toString() ?? '',
                      branch['locality']?.toString() ?? '',
                      branch['province']?.toString() ?? '',
                    ].where((value) => value.trim().isNotEmpty).join(' · ');
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.store_outlined, size: 19),
                      title: Text(
                        [branch['retailer'], branch['name']]
                            .whereType<String>()
                            .where((value) => value.trim().isNotEmpty)
                            .join(' · '),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                      ),
                      subtitle: details.isEmpty ? null : Text(details,
                        style: const TextStyle(fontSize: 11)),
                    );
                  }),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 18),
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            onPressed: searching ? null : _openProductDrawer,
            icon: const Icon(Icons.menu),
            label: const Align(
              alignment: Alignment.centerLeft,
              child: Text('PRODUCTOS',
                  style: TextStyle(fontWeight: FontWeight.w800, letterSpacing: 1)),
            ),
            style: OutlinedButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: const Color(0xFF176B52),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
              side: const BorderSide(color: Color(0xFFD7E4DD)),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
          ),
        ),
        if (selectedCategory != null) ...[
          const SizedBox(height: 8),
          Row(
            children: [
              const Icon(Icons.check_circle, size: 16, color: Color(0xFF176B52)),
              const SizedBox(width: 6),
              Expanded(
                child: Text('Producto elegido: $selectedCategory',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
              ),
              TextButton(
                onPressed: searching ? null : () {
                  setState(() {
                    selectedCategory = null;
                    selectedBrand = null;
                    selectedFacets.clear();
                    searchController.clear();
                    brandFilterController.clear();
                    discoveryResult = null;
                    searchResult = null;
                  });
                },
                child: const Text('Cambiar'),
              ),
            ],
          ),
        ],
        const SizedBox(height: 12),
        TextField(
          controller: searchController,
          textInputAction: TextInputAction.search,
          onSubmitted: (_) => _updateCategoryFromQuery(query),
          decoration: InputDecoration(
            hintText: '¿Qué buscás? Ej. leche, aceite, crema, yogur…',
            prefixIcon: const Icon(Icons.search),
            suffixIcon: IconButton(
              onPressed: () {
                searchController.clear();
                brandFilterController.clear();
                variantFilterController.clear();
                packageFilterController.clear();
                sizeFilterController.clear();
                setState(() {
                  selectedCategory = null;
                  selectedBrand = null;
                  selectedFacets.clear();
                  searchResult = null;
                  discoveryResult = null;
                  searchError = null;
                });
              },
              icon: const Icon(Icons.close),
            ),
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)),
          ),
          onChanged: _updateCategoryFromQuery,
        ),
        if (query.length >= 2) ...[
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: searching ? null : _addQuickItem,
              icon: const Icon(Icons.playlist_add),
              label: const Text('Agregar a mi lista sin buscar precios'),
            ),
          ),
        ],
        if (selectedCategory != null) ...[
          const SizedBox(height: 16),
          Text('Precisá $selectedCategory',
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
          const SizedBox(height: 6),
          const Text(
            'Elegí entre las opciones que aparecen en los catálogos. Cada lista depende de la marca y de las presentaciones publicadas para ese producto.',
            style: TextStyle(color: Colors.black54, fontSize: 12),
          ),
          const SizedBox(height: 10),
          if (loadingDiscovery)
            const Text('Consultando las opciones disponibles en los catálogos...',
                style: TextStyle(color: Colors.black54, fontSize: 12)),
          if (discoveryError != null)
            Text(
              'No pudimos cargar las opciones del catálogo: $discoveryError',
              style: const TextStyle(color: Colors.red, fontSize: 12),
            ),
          _catalogDropdown(
            label: 'Marca',
            options: _availableBrandOptions,
            value: selectedBrand,
            hint: loadingDiscovery ? 'Cargando marcas...' : 'Elegí una marca',
            onChanged: (value) {
              setState(() {
                selectedBrand = value;
                selectedFacets.clear();
                brandFilterController.text = value ?? '';
                variantFilterController.clear();
                packageFilterController.clear();
                sizeFilterController.clear();
              });
            },
          ),
          const SizedBox(height: 8),
          _catalogDropdown(
            label: 'Tipo o variedad',
            options: _brandFacetOptions.entries
                .where((entry) => {'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}.contains(entry.key))
                .expand((entry) => entry.value)
                .toSet().toList()..sort(),
            value: _selectedFacetValue({'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}),
            hint: selectedBrand == null ? 'Primero elegí una marca' : 'Elegí el tipo o variedad',
            onChanged: selectedBrand == null ? null : (value) => _selectFacetGroup(
              {'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}, value),
          ),
          const SizedBox(height: 8),
          _catalogDropdown(
            label: 'Envase o presentación',
            options: _brandFacetOptions.entries
                .where((entry) => {'Envase', 'Presentación'}.contains(entry.key))
                .expand((entry) => entry.value)
                .toSet().toList()..sort(),
            value: _selectedFacetValue({'Envase', 'Presentación'}),
            hint: selectedBrand == null ? 'Primero elegí una marca' : 'Elegí la presentación',
            onChanged: selectedBrand == null ? null : (value) => _selectFacetGroup({'Envase', 'Presentación'}, value),
          ),
          const SizedBox(height: 8),
          _catalogDropdown(
            label: 'Contenido',
            options: _brandFacetOptions['Contenido'] ?? const [],
            value: _selectedFacetValue({'Contenido'}),
            hint: selectedBrand == null ? 'Primero elegí una marca' : 'Elegí el contenido',
            onChanged: selectedBrand == null ? null : (value) => _selectFacetGroup({'Contenido'}, value),
          ),
        ],
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: query.length < 2 || searching ? null : () => _performSearch(keepDiscovery: true),
          icon: searching
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.travel_explore),
          label: Text(searching ? 'Buscando...' : 'Buscar en los supermercados'),
        ),
        const SizedBox(height: 18),
        const _Notice(
          title: 'Cómo se comparan los productos',
          body: 'Cuando hay código EAN, la app compara únicamente el mismo código de barras. Si una tienda no devuelve ese producto, no inventamos un precio ni lo reemplazamos por otra presentación.',
          icon: Icons.verified_outlined,
        ),
        if (message != null) ...[
          const SizedBox(height: 10),
          Text(message!, style: const TextStyle(color: Colors.red)),
        ],
      ],
    );
  }

  Widget _storesPage() {
    final result = searchResult;
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        Text(
          query.isEmpty ? 'Resultados' : 'Resultados para $query',
          style: const TextStyle(fontSize: 23, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 6),
        if (query.isNotEmpty && !searching)
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              onPressed: _copySearch,
              icon: const Icon(Icons.copy),
              label: const Text('Copiar búsqueda'),
            ),
          ),
        if (searching) ...[
          const LinearProgressIndicator(),
          const SizedBox(height: 12),
          const Text('Consultando catálogos online y precios por sucursal cuando hay GPS...'),
        ] else if (searchError != null) ...[
          _Notice(
            title: 'No pudimos completar la búsqueda',
            body: searchError!,
            icon: Icons.error_outline,
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: () => _performSearch(keepDiscovery: true),
            icon: const Icon(Icons.refresh),
            label: const Text('Reintentar'),
          ),
        ] else if (result == null) ...[
          const _Notice(
            title: 'Buscá un producto para empezar',
            body: 'La app consulta los catálogos de las siete cadenas y muestra los precios que cada una publica.',
            icon: Icons.search,
          ),
        ] else ...[
          Text(
            'Consulta: ${_dateLabel(result.generatedAt)}',
            style: const TextStyle(color: Colors.black54, fontSize: 12),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: result.stores
                .map((status) {
                  final count = result.products
                      .expand((product) => product.offers)
                      .where((offer) => status.store.startsWith('SEPA')
                          ? offer.source == 'SEPA'
                          : offer.store == status.store)
                      .length;
                  return Chip(
                    avatar: Icon(
                      status.ok ? Icons.check_circle : Icons.error_outline,
                      size: 16,
                      color: status.ok
                          ? Colors.green.shade700
                          : Colors.red.shade700,
                    ),
                    label: Text('${status.store}: $count'),
                    visualDensity: VisualDensity.compact,
                  );
                })
                .toList(),
          ),
          if (result.stores.any((status) => !status.ok)) ...[
            const SizedBox(height: 8),
            const Text(
              'Algunos supermercados no pudieron consultarse:',
              style: TextStyle(fontWeight: FontWeight.w600, color: Colors.red),
            ),
            ...result.stores.where((status) => !status.ok).map((status) =>
                Text(
                  '${status.store}: ${status.error ?? 'sin respuesta'}'
                  '${status.status == null ? '' : ' (HTTP ${status.status})'}',
                  style: const TextStyle(fontSize: 12, color: Colors.red),
                )),
          ],
          if (result.products.isEmpty) ...[
            const SizedBox(height: 16),
            const _Notice(
              title: 'No encontramos productos',
              body: 'Probá con otro nombre o con el código de barras EAN.',
              icon: Icons.search_off,
            ),
          ] else ...[
            const SizedBox(height: 8),
            Text(
              '${_visibleProducts.length} opciones encontradas',
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 4),
            const Text(
              'Estos son los productos que coinciden con los filtros elegidos. Por defecto, están ordenados desde el menor precio.',
              style: TextStyle(color: Colors.black54, fontSize: 12),
            ),
            const SizedBox(height: 10),
            DropdownButton<String>(
              value: sortMode,
              underline: const SizedBox.shrink(),
              items: const [
                DropdownMenuItem(value: 'price', child: Text('Menor precio primero')),
                DropdownMenuItem(value: 'brand', child: Text('Ordenar por marca')),
              ],
              onChanged: (value) => setState(() => sortMode = value ?? 'price'),
            ),
            const SizedBox(height: 8),
            if (_visibleProducts.isEmpty)
              const Text('No hay productos con esos filtros.')
            else
              ..._visibleProducts.map(_productCard),
          ],
          const SizedBox(height: 12),
          const _Notice(
            title: 'Importante sobre los precios',
            body: 'Los catálogos online muestran precios publicados por cada cadena. Al buscar un EAN exacto y si autorizás la ubicación GPS, también consultamos Precios Claros (SEPA) para mostrar precios declarados por sucursal cercana. SEPA no informa stock físico: “actualizado hoy” indica actualización de datos, no disponibilidad. Sin GPS, la búsqueda sigue funcionando sin esa consulta.',
            icon: Icons.info_outline,
          ),
        ],
        const SizedBox(height: 14),
        const Divider(),
        const Text('Abrir un supermercado',
            style: TextStyle(fontWeight: FontWeight.bold)),
        ...stores.map((store) => ListTile(
              dense: true,
              leading: const Icon(Icons.storefront_outlined),
              title: Text(store.name),
              trailing: const Icon(Icons.open_in_new, size: 18),
              onTap: () => _openStore(store),
            )),
      ],
    );
  }

  Widget _productCard(CatalogProduct product) {
    if (product.offers.isEmpty) return const SizedBox.shrink();
    // Los catálogos consultados publican precios online. Su stock no demuestra
    // disponibilidad física en una sucursal; el precio más bajo se muestra
    // como precio publicado, sin afirmar disponibilidad presencial.
    final cheapestOffer = lowestPublishedPrice(product.offers);
    final imageOffer = product.offers.firstWhere(
      (offer) => offer.image != null && offer.image!.isNotEmpty,
      orElse: () => product.offers.first,
    );
    return Card(
      elevation: 0,
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(13),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (imageOffer.image != null)
                  ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Image.network(
                      imageOffer.image!,
                      headers: const {
                        'User-Agent':
                            'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
                      },
                      width: 68,
                      height: 68,
                      fit: BoxFit.contain,
                      errorBuilder: (_, __, ___) => const SizedBox(
                        width: 68,
                        height: 68,
                        child: Icon(Icons.shopping_bag_outlined, size: 32),
                      ),
                    ),
                  )
                else
                  const SizedBox(
                    width: 68,
                    height: 68,
                    child: Icon(Icons.shopping_bag_outlined, size: 32),
                  ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(product.name,
                          style: const TextStyle(fontWeight: FontWeight.bold)),
                      if (product.brand != null)
                        Text(product.brand!,
                            style: const TextStyle(
                                color: Colors.black54, fontSize: 12)),
                      if (imageOffer.variant != null &&
                          imageOffer.variant!.trim().isNotEmpty)
                        Text(
                          imageOffer.variant!,
                          style: const TextStyle(
                              color: Colors.black54, fontSize: 11),
                        ),
                      Text(
                        product.comparableByEan
                            ? 'EAN: ${product.ean}'
                            : 'Sin EAN · no comparable por código',
                        style: const TextStyle(
                            color: Colors.black54, fontSize: 11),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
              decoration: BoxDecoration(
                color: cheapestOffer == null
                    ? const Color(0xFFF1F3F4)
                    : const Color(0xFFEAF4EF),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                cheapestOffer == null
                    ? 'No hay precios recientes para destacar.'
                    : 'Menor precio publicado: ${money(cheapestOffer.price)} en ${cheapestOffer.store}',
                style: TextStyle(
                  color: cheapestOffer == null
                      ? Colors.black54
                      : const Color(0xFF176B52),
                  fontWeight: FontWeight.w700,
                  fontSize: 12,
                ),
              ),
            ),
            const SizedBox(height: 6),
            ...product.offers.map((offer) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(offer.store,
                                style: const TextStyle(
                                    fontWeight: FontWeight.w600)),
                            if (cheapestOffer != null &&
                                offer.store == cheapestOffer.store &&
                                offer.price == cheapestOffer.price)
                              const Text(
                                'MENOR PRECIO PUBLICADO',
                                style: TextStyle(
                                  color: Color(0xFF176B52),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            Text(
                              offer.salesChannel == PromotionChannel.online
                                  ? 'Precio publicado en la tienda online · stock web no confirma stock en sucursal'
                                  : offer.salesChannel == PromotionChannel.inStore
                                      ? 'Precio publicado para sucursal'
                                      : 'Canal de precio no especificado',
                              style: const TextStyle(
                                  color: Colors.black54, fontSize: 10),
                            ),
                            if (offer.source == 'SEPA')
                              const Text(
                                'Precios Claros (SEPA) · precio declarado por el comercio',
                                style: TextStyle(
                                  color: Color(0xFF176B52),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            Text(
                              offer.branchLabel ??
                                  (offer.priceType == 'online_default_channel'
                                      ? 'Precio online'
                                      : 'Precio publicado'),
                              style: const TextStyle(
                                  color: Colors.black54, fontSize: 10),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(money(offer.price),
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold)),
                          if (offer.listPrice != null &&
                              offer.listPrice! > offer.price)
                            Text(
                              'Lista: ${money(offer.listPrice!)}',
                              style: const TextStyle(
                                  color: Colors.black54,
                                  fontSize: 10,
                                  decoration: TextDecoration.lineThrough),
                            ),
                          if (offer.promotions.isNotEmpty)
                            SizedBox(
                              width: 190,
                              child: Text(
                                offer.promotions
                                    .map(_promotionLabel)
                                    .where((label) => label.isNotEmpty)
                                    .join('\n'),
                                textAlign: TextAlign.end,
                                style: const TextStyle(
                                  color: Color(0xFF176B52),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                        ],
                      ),
                      if (offer.url != null && offer.url!.isNotEmpty)
                        IconButton(
                          tooltip: 'Ver producto en la tienda',
                          visualDensity: VisualDensity.compact,
                          onPressed: () => _openUrl(offer.url),
                          icon: const Icon(Icons.open_in_new, size: 18),
                        ),
                    ],
                  ),
                )),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: FilledButton.tonalIcon(
                onPressed: () => _addProduct(product),
                icon: const Icon(Icons.add_shopping_cart),
                label: const Text('Agregar a mi lista'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _basketPage() {
    final totals = _basketTotals();
    final complete = totals.where((item) => item.missing == 0).toList()
      ..sort((a, b) => a.total.compareTo(b.total));
    final partial = totals.where((item) => item.pricedProducts > 0).toList()
      ..sort((a, b) {
        final coverage = b.pricedProducts.compareTo(a.pricedProducts);
        return coverage != 0 ? coverage : a.total.compareTo(b.total);
      });
    final bestStore = complete.isNotEmpty
        ? complete.first.store
        : (partial.isNotEmpty ? partial.first.store : null);
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        const Text('Mi lista de compras',
            style: TextStyle(fontSize: 23, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        const Text('Armá tu compra, actualizá precios y guardá la compra realizada para reutilizarla.',
            style: TextStyle(color: Colors.black54)),
        const SizedBox(height: 10),
        if (editingSavedPurchaseId != null) ...[
          Card(color: const Color(0xFFEAF4EF), elevation: 0,
            child: ListTile(
              leading: const Icon(Icons.edit_note, color: Color(0xFF176B52)),
              title: Text('Editando: ' + (savedPurchases.where((item) => item.id == editingSavedPurchaseId).isEmpty ? 'Compra guardada' : savedPurchases.firstWhere((item) => item.id == editingSavedPurchaseId).name)),
              subtitle: const Text('Los cambios se guardan en la compra original cuando tocás "Actualizar compra guardada".'),
              trailing: IconButton(tooltip: 'Dejar de editar esta compra',
                onPressed: () => setState(() => editingSavedPurchaseId = null),
                icon: const Icon(Icons.close)))),
          SizedBox(width: double.infinity,
            child: FilledButton.tonalIcon(onPressed: _updateSavedPurchase,
              icon: const Icon(Icons.save_outlined),
              label: const Text('Actualizar compra guardada'))),
        ] else if (basket.isNotEmpty)
          SizedBox(width: double.infinity,
            child: FilledButton.tonalIcon(onPressed: _savePurchaseAsTemplate,
              icon: const Icon(Icons.bookmark_add_outlined),
              label: const Text('Guardar compra realizada'))),
        const SizedBox(height: 10),
        if (basket.isNotEmpty) ...[
          Row(children: [
            Expanded(child: FilledButton.icon(
              onPressed: _shareShoppingList,
              icon: const Icon(Icons.share_outlined),
              label: const Text('Compartir lista'),
            )),
            if (basket.any((item) => item.checked)) ...[
              const SizedBox(width: 8),
              IconButton(
                tooltip: 'Desmarcar todos',
                onPressed: _resetCheckedItems,
                icon: const Icon(Icons.restart_alt),
              ),
            ],
          ]),
          const SizedBox(height: 10),
          Builder(builder: (context) {
            final checkedCount = basket.where((item) => item.checked).length;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('En el súper: $checkedCount de ${basket.length} productos',
                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                const SizedBox(height: 6),
                LinearProgressIndicator(
                  value: checkedCount / basket.length,
                  minHeight: 7,
                  borderRadius: BorderRadius.circular(8),
                  color: const Color(0xFF176B52),
                  backgroundColor: const Color(0xFFDDE8E2),
                ),
                const SizedBox(height: 10),
                const Text(
                  'Marcá cada producto a medida que lo ponés en el carrito. El estado queda guardado en el teléfono.',
                  style: TextStyle(color: Colors.black54, fontSize: 12),
                ),
              ],
            );
          }),
          const SizedBox(height: 8),
        ],
        if (basket.isEmpty)
          const _Notice(
            title: 'Tu lista está vacía',
            body: 'Escribí el producto con la marca y presentación que querés, y agregalo sin esperar la búsqueda de precios.',
            icon: Icons.add_shopping_cart,
          )
        else ...[
          ...basket.map((item) {
            final sortedOffers = item.offers.toList()
              ..sort((a, b) => a.price.compareTo(b.price));
            final bestOffer =
                sortedOffers.isEmpty ? null : sortedOffers.first;
            return Card(
              elevation: 0,
              margin: const EdgeInsets.only(bottom: 8),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        if ((item.image ?? item.offers.map((offer) => offer.image)
                            .whereType<String>().firstWhere((value) => value.isNotEmpty, orElse: () => '')).isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(8),
                              child: Image.network(
                                item.image ?? item.offers.map((offer) => offer.image)
                                  .whereType<String>().firstWhere((value) => value.isNotEmpty, orElse: () => ''),
                                width: 48, height: 48, fit: BoxFit.contain,
                                errorBuilder: (_, __, ___) => const SizedBox(width: 48, height: 48,
                                  child: Icon(Icons.shopping_bag_outlined)),
                              ))),
                        Checkbox(
                          value: item.checked,
                          onChanged: (value) =>
                              _toggleItemChecked(item, value ?? false),
                          materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        Expanded(
                          child: Text(item.name, style: TextStyle(
                            fontWeight: FontWeight.w600,
                            decoration: item.checked
                                ? TextDecoration.lineThrough
                                : TextDecoration.none,
                            color: item.checked ? Colors.black54 : null,
                          )),
                        ),
                        IconButton(
                          tooltip: 'Eliminar',
                          onPressed: () => _removeItem(item),
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                    if (item.brand != null && item.brand!.isNotEmpty)
                      Text('Marca: ' + item.brand!, style: const TextStyle(color: Colors.black54, fontSize: 11)),
                    if (item.variant != null && item.variant!.isNotEmpty)
                      Text('Presentación: ' + item.variant!, style: const TextStyle(color: Colors.black54, fontSize: 11)),
                    if (item.ean != null)
                      Text('EAN: ${item.ean}',
                          style: const TextStyle(
                              color: Colors.black54, fontSize: 11)),
                    if (item.offers.isEmpty)
                      const Text(
                        'Pendiente de comparar · todavía no consultamos precios',
                        style: TextStyle(color: Colors.deepOrange, fontSize: 12),
                      ),
                    if (bestOffer != null)
                      Text(
                        'Mejor precio publicado: ${money(bestOffer.price)} en ${bestOffer.store}',
                        style: const TextStyle(
                            color: Color(0xFF176B52),
                            fontWeight: FontWeight.w600,
                            fontSize: 12),
                      ),
                    if (item.offers.isNotEmpty) ...[
                      const Text(
                        'El stock es solo informativo: nunca elimina ni modifica el precio publicado.',
                        style: TextStyle(color: Colors.black54, fontSize: 11),
                      ),
                      ...item.offers.map((offer) => Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(
                          '${offer.store}: ${money(offer.price)} · ${offer.stock == null ? 'stock no informado' : offer.stock! <= 0 ? 'sin stock' : 'stock informado: ${offer.stock}'}',
                          style: TextStyle(
                            color: offer.stock != null && offer.stock! <= 0
                                ? Colors.deepOrange
                                : Colors.black54,
                            fontSize: 11,
                          ),
                        ),
                      )),
                    ],
                    Text(
                      'Precios consultados: ${_dateLabel(item.observedAt)}',
                      style: const TextStyle(
                          color: Colors.black54, fontSize: 10),
                    ),
                    Row(
                      children: [
                        IconButton(
                          onPressed: () => _changeQuantity(item, -1),
                          icon: const Icon(Icons.remove_circle_outline),
                        ),
                        Text('${item.quantity}',
                            style: const TextStyle(fontWeight: FontWeight.bold)),
                        IconButton(
                          onPressed: () => _changeQuantity(item, 1),
                          icon: const Icon(Icons.add_circle_outline),
                        ),
                        const Spacer(),
                        Text(
                          bestOffer == null
                              ? 'Sin precio'
                              : money(bestOffer.price * item.quantity),
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
          const SizedBox(height: 8),
          const Text('Comparación de precios publicados',
              style: TextStyle(fontWeight: FontWeight.bold, fontSize: 17)),
          const SizedBox(height: 8),
          if (bestStore == null)
            const _Notice(
              title: 'Todavía no hay precios publicados para comparar',
              body: 'Agregá productos con EAN y precios publicados. El stock no se consulta para decidir si un precio entra en la comparación.',
              icon: Icons.info_outline,
            )
          else if (complete.isEmpty)
            _Notice(
              title: 'Mayor cobertura: ${partial.first.store}',
              body: 'Hay precio para ${partial.first.pricedProducts} de ${basket.length} productos. Subtotal parcial: ${money(partial.first.total)}. Faltan ${partial.first.missing} productos. No es el total de la compra.',
              icon: Icons.info_outline,
            ),
          ...totals.map((item) => Card(
                elevation: 0,
                margin: const EdgeInsets.only(bottom: 7),
                child: ListTile(
                  leading: Icon(
                    item.store == bestStore
                        ? Icons.emoji_events_outlined
                        : Icons.storefront_outlined,
                    color: item.store == bestStore
                        ? const Color(0xFF176B52)
                        : null,
                  ),
                  title: Text(item.store,
                      style: const TextStyle(fontWeight: FontWeight.bold)),
                  subtitle: Text(item.missing == 0
                      ? 'Todos los productos encontrados'
                      : 'Precios para ${item.pricedProducts} de ${basket.length} productos · faltan ${item.missing} · subtotal parcial, no es total'),
                  trailing: item.pricedProducts == 0
                      ? const Text('Sin precios')
                      : Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(money(item.total),
                                style: const TextStyle(fontWeight: FontWeight.bold)),
                            if (item.missing > 0)
                              const Text('Parcial', style: TextStyle(
                                color: Colors.deepOrange, fontSize: 11)),
                          ],
                        ),
                ),
              )),
          const SizedBox(height: 8),
          const _Notice(
            title: 'Importante sobre los precios',
            body: 'Los precios publicados se muestran aunque el stock sea cero o no esté informado. La lista no verifica disponibilidad física. Mirá la fecha de consulta y actualizá los precios antes de comprar; un precio antiguo no se garantiza vigente.',
            icon: Icons.schedule,
          ),
          OutlinedButton.icon(
            onPressed: () async {
              setState(() { basket.clear(); editingSavedPurchaseId = null; });
              await _saveBasket();
            },
            icon: const Icon(Icons.delete_sweep_outlined),
            label: const Text('Vaciar lista'),
          ),
        ],
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: () => setState(() => page = 0),
          icon: const Icon(Icons.search),
          label: const Text('Buscar más productos'),
        ),
      ],
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.title, required this.body, required this.icon});
  final String title;
  final String body;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFE1E8E4)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: const Color(0xFF176B52)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 5),
                Text(body, style: const TextStyle(
                    color: Colors.black54, height: 1.35, fontSize: 13)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}


class ComparePage extends StatefulWidget {
  const ComparePage({super.key, required this.basket, required this.storeIds,
    required this.refreshItem, required this.onBasketChanged,
    this.promotionZone, this.paymentMethodIds = const [],
    this.channel = PromotionChannel.either, this.isActive = false});

  final List<ShoppingItem> basket;
  final List<String> storeIds;
  final Future<CatalogSearchResult> Function(ShoppingItem item) refreshItem;
  final Future<void> Function() onBasketChanged;
  final String? promotionZone;
  final List<String> paymentMethodIds;
  final PromotionChannel channel;
  final bool isActive;

  @override
  State<ComparePage> createState() => _ComparePageState();
}

class _ComparePageState extends State<ComparePage> {
  static const _maximumPriceAge = Duration(hours: 24);
  static const _optimizer = WeeklyPromotionOptimizer();
  final _promotionApi = PromotionApiService();
  PromotionCatalog? _promotionCatalog;
  bool _loadingPromotions = false;
  String? _promotionMessage;
  int _promotionRequest = 0;

  WeeklyOptimizationResult? _optimization;
  int _unidentifiedItems = 0;
  bool _refreshing = false;
  String? _refreshMessage;

  @override
  void initState() {
    super.initState();
    _recalculate();
    _loadPromotions();
  }

  @override
  void didUpdateWidget(covariant ComparePage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.isActive && widget.isActive) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _refreshPrices();
      });
    }
    final paymentMethodsChanged = oldWidget.paymentMethodIds.length != widget.paymentMethodIds.length ||
        !oldWidget.paymentMethodIds.toSet().containsAll(widget.paymentMethodIds);
    if (oldWidget.promotionZone != widget.promotionZone ||
        paymentMethodsChanged || oldWidget.channel != widget.channel) {
      _loadPromotions();
    } else {
      _recalculate();
    }
  }

  Future<void> _loadPromotions() async {
    final request = ++_promotionRequest;
    final zone = widget.promotionZone;
    if (zone == null || zone.isEmpty) {
      _promotionCatalog = null;
      _promotionMessage = 'Elegí una zona con cobertura verificada en Ubicación y beneficios para consultar promociones.';
      _loadingPromotions = false;
      _recalculate();
      if (mounted) setState(() {});
      return;
    }
    _promotionCatalog = null;
    _recalculate();
    setState(() {
      _loadingPromotions = true;
      _promotionMessage = 'Consultando promociones verificadas...';
    });
    try {
      final catalog = await _promotionApi.fetchForZone(zone);
      if (!mounted || request != _promotionRequest) return;
      _promotionCatalog = catalog;
      _promotionMessage = catalog.shelfPromotions.isEmpty &&
              catalog.financialPromotions.isEmpty
          ? 'No hay promociones verificadas y vigentes para esta zona. La comparación se realiza sin descuentos promocionales.'
          : 'Promociones verificadas: ${catalog.shelfPromotions.length} de góndola y ${catalog.financialPromotions.length} financieras. Registros descartados por datos incompletos: ${catalog.rejectedRecords}.';
    } catch (_) {
      if (!mounted || request != _promotionRequest) return;
      _promotionCatalog = null;
      _promotionMessage = 'No se pudieron consultar las promociones. Se muestran precios sin descuentos promocionales.';
    }
    if (!mounted || request != _promotionRequest) return;
    _recalculate();
    setState(() => _loadingPromotions = false);
  }

  @override
  void dispose() {
    _promotionRequest++;
    _promotionApi.close();
    super.dispose();
  }

  void _recalculate() {
    _unidentifiedItems = widget.basket
        .where((item) => item.ean == null || item.ean!.trim().isEmpty)
        .length;
    if (widget.basket.isEmpty || _unidentifiedItems > 0) {
      _optimization = null;
      return;
    }

    final prices = <CatalogPrice>[];
    for (final item in widget.basket) {
      if (item.ean == null) continue;
      for (final offer in item.offers) {
        // Exact EAN is preserved; trim only accidental surrounding whitespace.
        if (offer.ean?.trim() != item.ean!.trim() || offer.price <= 0 ||
            !widget.storeIds.contains(offer.store)) continue;
        prices.add(CatalogPrice(
          ean: item.ean!,
          storeId: offer.store,
          price: offer.price,
          observedAt: item.observedAt ?? offer.observedAt,
          available: true,
          source: offer.url,
          channel: offer.salesChannel,
        ));
      }
    }

    _optimization = _optimizer.optimize(
      basket: widget.basket.map((item) =>
        ShoppingLine(ean: item.ean!, quantity: item.quantity)).toList(),
      prices: prices,
      shelfPromotions: _promotionCatalog?.shelfPromotions ?? const [],
      financialPromotions: _promotionCatalog?.financialPromotions ?? const [],
      storeIds: widget.storeIds,
      paymentMethodIds: widget.paymentMethodIds.isEmpty
          ? const ['sin_beneficio_configurado']
          : widget.paymentMethodIds,
      startDate: DateTime.now(),
      channel: widget.channel,
      maximumPriceAge: _maximumPriceAge,
    );
  }

  Future<void> _refreshPrices() async {
    if (_refreshing || widget.basket.isEmpty) return;
    if (_unidentifiedItems > 0) {
      setState(() => _refreshMessage =
        'Hay productos sin EAN. Buscalos en el catálogo y agregá la coincidencia exacta antes de comparar.');
      return;
    }
    setState(() {
      _refreshing = true;
      _refreshMessage = 'Consultando nuevamente cada código de barras...';
    });

    var updated = 0;
    var notFound = 0;
    var failed = 0;
    for (final item in widget.basket) {
      if (!mounted) return;
      try {
        final result = await widget.refreshItem(item);
        final exactOffers = result.products.expand((product) => product.offers)
            .where((offer) => offer.ean?.trim() == item.ean?.trim() &&
              offer.price > 0).toList();
        if (exactOffers.isEmpty) {
          // Keep the last published prices and their original observation date.
          // The planner includes them but marks old or undated prices and skips promotions.
          notFound++;
          continue;
        }
        item.offers = exactOffers;
        item.observedAt = result.generatedAt;
        updated++;
      } catch (_) {
        // A failed refresh does not erase a published price or its observation date.
        // Freshness is reported separately by the planner.
        failed++;
      }
    }

    await widget.onBasketChanged();
    if (!mounted) return;
    _recalculate();
    setState(() {
      _refreshing = false;
      _refreshMessage = 'Productos encontrados por coincidencia exacta: $updated · Sin coincidencia exacta nueva: $notFound · Consultas fallidas: $failed';
    });
  }

  String _money(double? amount) {
    if (amount == null) return '—';
    final digits = amount.round().toString();
    final output = StringBuffer(r'$');
    for (var index = 0; index < digits.length; index++) {
      output.write(digits[index]);
      final remaining = digits.length - index - 1;
      if (remaining > 0 && remaining % 3 == 0) output.write('.');
    }
    return output.toString();
  }

  @override
  Widget build(BuildContext context) {
    final basket = widget.basket;
    final optimization = _optimization;
    final best = optimization?.bestScenario;

    final bestByStore = <String, WeeklyScenario>{};
    for (final scenario in optimization?.completeScenarios ?? const <WeeklyScenario>[]) {
      bestByStore.putIfAbsent(scenario.storeId, () => scenario);
    }
    final alternatives = bestByStore.values.toList()
      ..sort((a, b) => a.result.effectiveTotal!.compareTo(b.result.effectiveTotal!));

    final incompleteByStore = <String, WeeklyScenario>{};
    for (final scenario in optimization?.incompleteScenarios ?? const <WeeklyScenario>[]) {
      if (scenario.result.lines.isEmpty) continue;
      incompleteByStore.putIfAbsent(scenario.storeId, () => scenario);
    }

    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        const Text('Compará tu compra',
          style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        const Text(
          'Comparamos el carrito completo con precios publicados y códigos EAN exactos. Al abrir esta sección, actualizamos los precios automáticamente.',

          style: TextStyle(color: Colors.black54, height: 1.35)),
        const SizedBox(height: 8),
        Text(
          switch (widget.channel) {
            PromotionChannel.online =>
              'Canal seleccionado: online. Se usan precios publicados para compra por internet y promociones online verificadas.',
            PromotionChannel.inStore =>
              'Canal seleccionado: salón. Los precios online no se mezclan ni habilitan promociones exclusivas del local.',
            PromotionChannel.either =>
              'Canal sin definir. Se muestran los precios según su origen y solo se aplican promociones sin restricción de canal.',
          },
          style: const TextStyle(fontSize: 12, color: Colors.black54, height: 1.3),
        ),
        const SizedBox(height: 14),
        if (basket.isEmpty)
          const _Notice(title: 'Tu lista está vacía',
            body: 'Agregá productos desde el buscador para calcular el costo de tu compra.',
            icon: Icons.shopping_basket_outlined)
        else ...[
          Row(children: [
            Expanded(child: Text(
              '${basket.length} productos · precios publicados · antigüedad informada · actualización automática',
              style: const TextStyle(fontSize: 12, color: Colors.black54,
                fontWeight: FontWeight.w600))),
            FilledButton.tonalIcon(
              onPressed: _refreshing ? null : _refreshPrices,
              icon: _refreshing
                ? const SizedBox(width: 16, height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.refresh),
              label: Text(_refreshing ? 'Actualizando' : 'Actualizar')),
          ]),
          if (_refreshMessage != null) ...[
            const SizedBox(height: 8),
            Text(_refreshMessage!,
              style: const TextStyle(fontSize: 12, color: Colors.black54)),
          ],
          if (_promotionMessage != null) ...[
            const SizedBox(height: 8),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (_loadingPromotions) const Padding(
                padding: EdgeInsets.only(right: 7, top: 2),
                child: SizedBox(width: 13, height: 13,
                  child: CircularProgressIndicator(strokeWidth: 2)),
              ),
              Expanded(child: Text(_promotionMessage!,
                style: const TextStyle(fontSize: 12, color: Colors.black54))),
            ]),
          ],
          if (_promotionCatalog?.financialPromotions.isNotEmpty == true)
            const Padding(
              padding: EdgeInsets.only(top: 6),
              child: Text(
                'Los topes financieros se calculan suponiendo que no hubo consumo previo en el período. La app no puede consultar consumos realizados fuera de Comparador.',
                style: TextStyle(fontSize: 11, color: Colors.black54, height: 1.3),
              ),
            ),
          const SizedBox(height: 12),
          if (_unidentifiedItems > 0)
            _Notice(
              title: 'Faltan códigos de barras',
              body: '$_unidentifiedItems producto(s) se agregaron por texto y no tienen EAN. Para evitar comparar variantes distintas, primero buscá cada producto en el catálogo y agregá su coincidencia exacta.',
              icon: Icons.qr_code_scanner)
          else if (best == null)
            _Notice(
              title: 'Todavía no hay precios comparables',
              body: widget.channel == PromotionChannel.inStore
                  ? 'No hay precios de salón confirmados para ningún producto. Los catálogos conectados informan precios online; no los usamos como si fueran precios de sucursal.'
                  : 'No encontramos precios publicados con EAN exacto en los supermercados seleccionados. Actualizá la búsqueda para volver a consultar.',
              icon: Icons.info_outline)
          else if (!best.result.complete)
            _Notice(
              title: 'Mayor cobertura disponible: ${best.storeId}',
              body: 'Hay precio para ${best.result.lines.length} de ${basket.length} productos. Subtotal parcial: ${_money(best.result.partialSubtotalAfterShelfPromotions)}. Faltan ${best.result.missingEans.length} EAN. Este importe NO es el total de compra y no incluye beneficios financieros.',
              icon: Icons.info_outline)
          else
            Card(
              elevation: 0,
              color: const Color(0xFFE7F1EC),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(18),
                side: const BorderSide(color: Color(0xFFD2E4DA))),
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(children: [
                      Icon(Icons.emoji_events, color: Color(0xFF176B52)),
                      SizedBox(width: 8),
                      Text('MEJOR TOTAL DISPONIBLE',
                        style: TextStyle(color: Color(0xFF176B52),
                          fontWeight: FontWeight.w800, fontSize: 12,
                          letterSpacing: 0.6)),
                    ]),
                    const SizedBox(height: 12),
                    Text(best.storeId, style: const TextStyle(
                      fontSize: 22, fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    const Text(
                      'Los precios publicados se conservan aunque el stock sea cero o desconocido. Los precios antiguos o sin fecha se identifican; no se proyectan promociones sobre ellos.',
                      style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const Divider(height: 24),
                    const Text('Total estimado a pagar en caja',
                      style: TextStyle(color: Colors.black54, fontSize: 12)),
                    Text(_money(best.result.payableAtCheckout),
                      style: const TextStyle(fontSize: 30,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF176B52))),
                    const SizedBox(height: 5),
                    Text('Costo efectivo estimado: ${_money(best.result.effectiveTotal)}',
                      style: const TextStyle(fontWeight: FontWeight.w600)),
                    const SizedBox(height: 8),
                    if ((best.result.shelfDiscountTotal ?? 0) > 0)
                      Text('Descuentos de góndola: ${_money(best.result.shelfDiscountTotal)}',
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                    if ((best.result.financialBenefit ?? 0) > 0)
                      Text('Beneficio financiero estimado: ${_money(best.result.financialBenefit)}',
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                    if ((best.result.financialBenefit ?? 0) == 0)
                      const Text(
                        'No se aplicó un beneficio financiero verificado para los medios de pago seleccionados.',
                        style: TextStyle(color: Colors.black54, fontSize: 11, height: 1.35)),
                  ]))),
          if (best != null &&
              (best.result.stalePriceEans.isNotEmpty ||
               best.result.unknownObservationEans.isNotEmpty))
            _Notice(
              title: 'Precios publicados con vigencia por confirmar',
              body: [
                if (best.result.stalePriceEans.isNotEmpty)
                  '${best.result.stalePriceEans.length} precio(s) superan los 7 días',
                if (best.result.unknownObservationEans.isNotEmpty)
                  '${best.result.unknownObservationEans.length} precio(s) no tienen fecha de consulta',
                'Se incluyen en el subtotal por ser precios publicados, pero no se aplican promociones sobre esos datos. Actualizá la búsqueda antes de comprar.',
              ].join('. '),
              icon: Icons.schedule,
            ),
          if (alternatives.isNotEmpty) ...[
            const SizedBox(height: 20),
            const Text('Comparación por supermercado',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold)),
            const SizedBox(height: 4),
            const Text(
              'Los totales completos requieren todos los EAN; cuando faltan productos mostramos cobertura y subtotal parcial por separado.',
              style: TextStyle(color: Colors.black54, fontSize: 12)),
            const SizedBox(height: 8),
            ...alternatives.take(10).map((scenario) => Card(
              elevation: 0,
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: CircleAvatar(
                  backgroundColor: const Color(0xFFE7F1EC),
                  child: Text(scenario.storeId.substring(
                    0, scenario.storeId.length >= 2 ? 2 : 1).toUpperCase(),
                    style: const TextStyle(color: Color(0xFF176B52),
                      fontWeight: FontWeight.bold))),
                title: Text(scenario.storeId,
                  style: const TextStyle(fontWeight: FontWeight.bold)),
                subtitle: Text(
                  '${scenario.result.lines.length} de ${basket.length} productos · sin descuentos financieros aplicados',
                  style: const TextStyle(fontSize: 11)),
                trailing: Text(_money(scenario.result.payableAtCheckout),
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))))),
          ],
          if (incompleteByStore.isNotEmpty) ...[
            const SizedBox(height: 16),
            const Text('Supermercados con datos incompletos',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            const SizedBox(height: 6),
            ...incompleteByStore.values.map((scenario) => ListTile(
              dense: true,
              leading: const Icon(Icons.info_outline, color: Colors.deepOrange),
              title: Text(scenario.storeId),
              subtitle: Text(
                'Precios para ${scenario.result.lines.length} de ${basket.length} productos · faltan ${scenario.result.missingEans.length} EAN · subtotal parcial ${_money(scenario.result.partialSubtotalAfterShelfPromotions)} (no es total de compra).',
                style: const TextStyle(fontSize: 12)),
              trailing: const Text('Incompleto', style: TextStyle(
                color: Colors.deepOrange, fontWeight: FontWeight.w600)))),
          ],
          const SizedBox(height: 12),
          const _Notice(
            title: 'Sobre promociones y días de compra',
            body: 'Las promociones publicadas como texto en las fichas no se aplican automáticamente: primero hay que verificar sus productos, condiciones, vigencia y topes. Hasta conectar beneficios financieros verificados, no recomendamos un día como si existiera un descuento confirmado.',
            icon: Icons.verified_user_outlined),
        ],
      ],
    );
  }
}
)
                        .hasMatch(normalizedPostalCode);
                if (!validPostalCode) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('Ingresá un código postal argentino válido: 4 dígitos o CPA (ej. B1884ABC).'),
                    ),
                  );
                  return;
                }
                localityController.text = locality.text.trim();
                provinceController.text = province.text.trim();
                postalCodeController.text = normalizedPostalCode;
                selectedPromotionZone = zone;
                selectedPaymentMethods = payments;
                selectedChannel = channel;
                saved = true;
                Navigator.pop(dialogContext);
              },
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    locality.dispose();
    province.dispose();
    postalCode.dispose();
    if (saved && mounted) {
      setState(() {
        branchDirectory = null;
        branchDirectoryError = null;
      });
      if (localityController.text.trim() != originalLocality ||
          provinceController.text.trim() != originalProvince) {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString('location_source_v1', 'manual');
        await prefs.remove('user_latitude_v1');
        await prefs.remove('user_longitude_v1');
        if (mounted) {
          setState(() {
            gpsLatitude = null;
            gpsLongitude = null;
          });
        }
      }
      await _savePreferences();
    }
  }

  Future<void> _saveBasket() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      'shopping_list_v1',
      jsonEncode(basket.map((item) => item.toJson()).toList()),
    );
  }


  Future<void> _saveSavedPurchases() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('saved_purchases_v1',
      jsonEncode(savedPurchases.map((purchase) => purchase.toJson()).toList()));
  }

  List<ShoppingItem> _copyShoppingItems(Iterable<ShoppingItem> source) =>
    source.map((item) {
      final copy = ShoppingItem.fromJson(jsonDecode(jsonEncode(item.toJson())) as Map<String, dynamic>);
      copy.checked = false;
      return copy;
    }).toList();

  Future<void> _savePurchaseAsTemplate() async {
    if (basket.isEmpty) return;
    var purchaseName = 'Compra ' + (savedPurchases.length + 1).toString();
    final name = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Guardar compra realizada'),
        content: TextField(autofocus: true, maxLength: 40,
          decoration: const InputDecoration(labelText: 'Nombre de la compra',
            hintText: 'Ej.: Compra mensual', border: OutlineInputBorder()),
          onChanged: (value) => purchaseName = value,
          onSubmitted: (value) => Navigator.pop(dialogContext, value.trim())),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, purchaseName.trim()),
            child: const Text('Guardar')),
        ]));
    if (!mounted || name == null || name.trim().isEmpty) return;
    final purchase = SavedShoppingList(
      id: DateTime.now().microsecondsSinceEpoch.toString(), name: name.trim(),
      createdAt: DateTime.now(), items: _copyShoppingItems(basket));
    setState(() {
      savedPurchases.insert(0, purchase);
      editingSavedPurchaseId = purchase.id;
      page = 4;
    });
    await _saveSavedPurchases();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Compra guardada. Podés reutilizarla y editarla cuando quieras.')));
  }

  Future<void> _updateSavedPurchase() async {
    final id = editingSavedPurchaseId;
    if (id == null) return;
    final index = savedPurchases.indexWhere((item) => item.id == id);
    if (index < 0) return;
    setState(() => savedPurchases[index].items = _copyShoppingItems(basket));
    await _saveSavedPurchases();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('Se actualizaron los productos de "' + savedPurchases[index].name + '".')));
  }

  Future<void> _openSavedPurchase(SavedShoppingList purchase) async {
    setState(() {
      basket..clear()..addAll(_copyShoppingItems(purchase.items));
      editingSavedPurchaseId = purchase.id;
      page = 2;
    });
    await _saveBasket();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('"' + purchase.name + '" está lista para editar o comparar.')));
  }

  Future<void> _deleteSavedPurchase(SavedShoppingList purchase) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Eliminar compra guardada'),
        content: Text('¿Querés eliminar "' + purchase.name + '"? Esta acción no se puede deshacer.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Eliminar')),
        ]));
    if (confirmed != true) return;
    setState(() {
      savedPurchases.removeWhere((item) => item.id == purchase.id);
      if (editingSavedPurchaseId == purchase.id) editingSavedPurchaseId = null;
    });
    await _saveSavedPurchases();
  }

  Widget _savedPurchasesPage() {
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        const Text('Mis compras', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        const Text('Guardá las compras que ya realizaste para repetirlas sin volver a buscar cada producto.',
          style: TextStyle(color: Colors.black54, height: 1.35)),
        const SizedBox(height: 14),
        if (savedPurchases.isEmpty)
          const _Notice(title: 'Todavía no guardaste compras',
            body: 'Después de hacer una compra, entrá en Mi lista y tocá "Guardar compra realizada". Se conservarán los productos identificados, sus códigos, presentaciones y fotos disponibles.',
            icon: Icons.inventory_2_outlined)
        else
          ...savedPurchases.map((purchase) {
            final exactCount = purchase.items.where((item) => item.ean != null && item.ean!.isNotEmpty).length;
            final preview = purchase.items.take(4).toList();
            return Card(
              elevation: 0, margin: const EdgeInsets.only(bottom: 10),
              child: Padding(
                padding: const EdgeInsets.all(13),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    const Icon(Icons.shopping_bag_outlined, color: Color(0xFF176B52)),
                    const SizedBox(width: 9),
                    Expanded(child: Text(purchase.name,
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                    IconButton(tooltip: 'Eliminar compra guardada',
                      onPressed: () => _deleteSavedPurchase(purchase),
                      icon: const Icon(Icons.delete_outline)),
                  ]),
                  Text(purchase.items.length.toString() + ' productos · ' + exactCount.toString() +
                    ' identificados por EAN · Guardada el ' + _dateLabel(purchase.createdAt),
                    style: const TextStyle(color: Colors.black54, fontSize: 11)),
                  const SizedBox(height: 10),
                  Wrap(spacing: 7, runSpacing: 7,
                    children: preview.map((item) {
                      final image = item.image ?? item.offers.map((offer) => offer.image)
                        .whereType<String>().firstWhere((value) => value.isNotEmpty, orElse: () => '');
                      return Chip(
                        avatar: image.isEmpty ? const Icon(Icons.shopping_bag_outlined, size: 16)
                          : CircleAvatar(backgroundImage: NetworkImage(image)),
                        label: SizedBox(width: 145, child: Text(item.name, overflow: TextOverflow.ellipsis)));
                    }).toList()),
                  if (purchase.items.length > preview.length)
                    Text('+ ' + (purchase.items.length - preview.length).toString() + ' productos más',
                      style: const TextStyle(color: Colors.black54, fontSize: 11)),
                  const SizedBox(height: 8),
                  SizedBox(width: double.infinity,
                    child: FilledButton.icon(
                      onPressed: () => _openSavedPurchase(purchase),
                      icon: const Icon(Icons.replay),
                      label: const Text('Repetir o editar esta compra'))),
                ])));
          }),
        const SizedBox(height: 8),
        const _Notice(title: 'Tus datos quedan en este dispositivo',
          body: 'Las listas guardadas se almacenan localmente, sin suscripciones ni servicios pagos. Todavía no se sincronizan entre teléfonos.',
          icon: Icons.phone_android),
      ]);
  }


  String get query => searchController.text.trim();

  List<CatalogProduct> get _visibleProducts {
    final category = selectedCategory;
    final products = <CatalogProduct>[];
    for (final product in searchResult?.products ?? const <CatalogProduct>[]) {
      final matchingOffers = product.offers.where((offer) {
        final offerText = [offer.name, offer.variant ?? ''].join(' ');
        final categoryMatch = category == null ||
            ProductFacets.isCategoryProduct(category, offerText) ||
            ProductFacets.isCategoryProduct(category, product.name);
        final offerBrand = ProductFacets.normalize(
          offer.brand ?? product.brand ?? '',
        );
        final brandMatch = selectedBrand == null ||
            offerBrand == ProductFacets.normalize(selectedBrand!);
        final facetMatch = category == null ||
            ProductFacets.matches(
              category,
              offerText.isEmpty ? product.name : offerText,
              selectedFacets,
            );
        return categoryMatch && brandMatch && facetMatch;
      }).toList();
      if (matchingOffers.isEmpty) continue;
      // If one store confirms an exact EAN match, keep every store offer for
      // that same barcode even when another retailer formats its title
      // differently (for example, omitting "botella" or "1 L").
      final visibleOffers = product.comparableByEan
          ? product.offers
          : matchingOffers;
      products.add(CatalogProduct(
        name: product.name,
        ean: product.ean,
        brand: product.brand,
        comparableByEan: product.comparableByEan,
        offers: visibleOffers,
      ));
    }
    if (sortMode == 'brand') {
      products.sort((a, b) => (a.brand ?? a.name)
          .toLowerCase()
          .compareTo((b.brand ?? b.name).toLowerCase()));
    } else {
      products.sort((a, b) =>
          a.offers.first.price.compareTo(b.offers.first.price));
    }
    return products;
  }

  void _updateCategoryFromQuery(String value) {
    final category = ProductFacets.categoryForQuery(value);
    if (category == selectedCategory) {
      // Rebuild the search page even when the query is not a known category.
      // The free-text quick-add button depends on query.length and otherwise
      // would stay hidden for ordinary searches such as "yerba mate".
      setState(() {});
      return;
    }
    setState(() {
      selectedCategory = category;
      selectedFacets.clear();
      selectedBrand = null;
      searchResult = null;
      discoveryResult = null;
      searchError = null;
      brandFilterController.clear();
      variantFilterController.clear();
      packageFilterController.clear();
      sizeFilterController.clear();
    });
    if (category != null) _loadCategoryDiscovery(category);
  }

  Future<void> _loadCategoryDiscovery(String category) async {
    final request = ++discoveryRequest;
    setState(() {
      loadingDiscovery = true;
      discoveryError = null;
      discoveryResult = null;
      selectedBrand = null;
      selectedFacets.clear();
    });
    try {
      // One category discovery per selection; the returned catalog records
      // are reused to populate all dependent dropdowns.
      final result = await catalogService.search(
        ProductFacets.categories[category]!,
        limit: 50,
        onProgress: (partialResult) {
          // Show brand/facet options as soon as the first supermarket
          // responds instead of waiting for every catalogue to finish.
          if (!mounted ||
              selectedCategory != category ||
              request != discoveryRequest) {
            return;
          }
          setState(() => discoveryResult = partialResult);
        },
      );
      if (!mounted || selectedCategory != category || request != discoveryRequest) return;
      setState(() => discoveryResult = result);
    } catch (error) {
      if (!mounted || selectedCategory != category || request != discoveryRequest) return;
      setState(() => discoveryError =
          error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted && request == discoveryRequest) setState(() => loadingDiscovery = false);
    }
  }

  bool _isCategoryCatalogProduct(CatalogProduct product) {
    final category = selectedCategory;
    if (category == null) return false;
    return product.offers.any((offer) =>
        ProductFacets.isCategoryProduct(category, offer.name) ||
        ProductFacets.isCategoryProduct(category, product.name));
  }

  List<String> get _availableBrandOptions {
    final values = <String, String>{};
    for (final product in discoveryResult?.products ?? const <CatalogProduct>[]) {
      if (!_isCategoryCatalogProduct(product)) continue;
      for (final offer in product.offers) {
        if (!ProductFacets.isCategoryProduct(
          selectedCategory!,
          offer.name,
        ) && !ProductFacets.isCategoryProduct(
          selectedCategory!,
          product.name,
        )) continue;
        final brand = (offer.brand ?? product.brand ?? '').trim();
        if (brand.isEmpty) continue;
        values.putIfAbsent(ProductFacets.normalize(brand), () => brand);
      }
    }
    final result = values.values.toList()
      ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
    return result;
  }

  List<CatalogProduct> get _productsForSelectedBrand {
    if (selectedBrand == null) return const [];
    final target = ProductFacets.normalize(selectedBrand!);
    return (discoveryResult?.products ?? const <CatalogProduct>[]).where((product) {
      if (!_isCategoryCatalogProduct(product)) return false;
      return product.offers.any((offer) {
        final offerCategoryMatch =
            ProductFacets.isCategoryProduct(selectedCategory!, offer.name) ||
            ProductFacets.isCategoryProduct(selectedCategory!, product.name);
        final brand = ProductFacets.normalize(offer.brand ?? product.brand ?? '');
        return offerCategoryMatch && brand == target;
      });
    }).toList();
  }

  Map<String, List<String>> get _brandFacetOptions {
    if (selectedCategory == null || selectedBrand == null) return const {};
    final target = ProductFacets.normalize(selectedBrand!);
    final names = _productsForSelectedBrand.expand((product) =>
        product.offers.where((offer) =>
          ProductFacets.normalize(offer.brand ?? product.brand ?? '') == target &&
          (ProductFacets.isCategoryProduct(selectedCategory!, offer.name) ||
           ProductFacets.isCategoryProduct(selectedCategory!, product.name))
        ).expand((offer) => [offer.name, offer.variant ?? '']));
    return ProductFacets.available(selectedCategory!, names);
  }

  String? _selectedFacetValue(Set<String> keys) {
    for (final key in keys) {
      if (selectedFacets.containsKey(key)) return selectedFacets[key];
    }
    return null;
  }

  Widget _catalogDropdown({
    required String label,
    required List<String> options,
    required String? value,
    required ValueChanged<String?>? onChanged,
    String? hint,
  }) {
    return DropdownButtonFormField<String>(
      value: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: label,
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
      ),
      hint: Text(hint ?? 'Seleccioná una opción'),
      key: ValueKey('$label|$value|${options.join('|')}'),
      items: options
          .map((option) => DropdownMenuItem<String>(
                value: option,
                child: Text(option, overflow: TextOverflow.ellipsis),
              ))
          .toList(),
      onChanged: options.isEmpty ? null : onChanged,
    );
  }

  void _selectFacetGroup(Set<String> keys, String? value) {
    setState(() {
      for (final key in keys) {
        selectedFacets.remove(key);
      }
      if (value != null) {
        for (final entry in _brandFacetOptions.entries) {
          if (keys.contains(entry.key) && entry.value.contains(value)) {
            selectedFacets[entry.key] = value;
            break;
          }
        }
      }
      variantFilterController.text = [
        _selectedFacetValue({'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}),
      ].whereType<String>().join(' ');
      packageFilterController.text = [
        _selectedFacetValue({'Envase', 'Presentación'}),
      ].whereType<String>().join(' ');
      sizeFilterController.text = _selectedFacetValue({'Contenido'}) ?? '';
    });
  }

  String get _specificSearchQuery => [
        query,
        brandFilterController.text.trim(),
      ].where((part) => part.isNotEmpty).join(' ');

  Future<void> _performSearch({
    bool keepDiscovery = false,
  }) async {
    if (query.length < 2 || searching) return;
    FocusScope.of(context).unfocus();
    setState(() {
      page = 1;
      searching = true;
      searchError = null;
      searchResult = null;
      if (!keepDiscovery) {
        searchResult = null;
        discoveryResult = null;
        selectedBrand = null;
        selectedFacets.clear();
        sortMode = 'price';
      }
    });
    try {
      final result = await catalogService.search(
        query,
        catalogQuery: _specificSearchQuery,
        limit: 50,
        latitude: gpsLatitude,
        longitude: gpsLongitude,
        onProgress: (partialResult) {
          if (!mounted) return;
          setState(() => searchResult = partialResult);
        },
      );
      if (!mounted) return;
      setState(() {
        searchResult = result;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() =>
          searchError = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => searching = false);
    }
  }

  Future<void> _copySearch() async {
    if (query.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: query));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Búsqueda copiada.')),
    );
  }

  Future<void> _openStore(Store store) async => _openUrl(store.url);

  Future<void> _openUrl(String? value) async {
    if (value == null || value.isEmpty) return;
    try {
      final opened = await launchUrl(
        Uri.parse(value),
        mode: LaunchMode.externalApplication,
      );
      if (!opened && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No se pudo abrir el enlace.')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No se pudo abrir el enlace.')),
        );
      }
    }
  }

  Future<void> _addQuickItem() async {
    final name = query;
    if (name.length < 2) return;
    final normalized = name.toLowerCase().trim();
    final index = basket.indexWhere(
      (item) => item.name.toLowerCase().trim() == normalized,
    );
    setState(() {
      if (index >= 0) {
        basket[index].quantity++;
        basket[index].checked = false;
      } else {
        basket.add(ShoppingItem(name));
      }
    });
    await _saveBasket();
    if (!mounted) return;
    searchController.clear();
    brandFilterController.clear();
    variantFilterController.clear();
    packageFilterController.clear();
    sizeFilterController.clear();
    setState(() {
      selectedCategory = null;
      selectedBrand = null;
      selectedFacets.clear();
      searchResult = null;
      discoveryResult = null;
      searchError = null;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Producto agregado a tu lista. Podés seguir cargando sin esperar los precios.')),
    );
  }

  Future<void> _addProduct(CatalogProduct product) async {
    final index = basket.indexWhere((item) {
      if (product.ean != null && product.ean!.isNotEmpty) {
        return item.ean == product.ean;
      }
      return item.ean == null &&
          item.name.toLowerCase() == product.name.toLowerCase();
    });
    setState(() {
      if (index >= 0) {
        basket[index].quantity++;
        basket[index].checked = false;
        basket[index].offers = product.offers;
        basket[index].brand = product.brand ?? (product.offers.isEmpty ? null : product.offers.first.brand);
        basket[index].variant = (product.offers.isEmpty ? null : product.offers.first.variant);
        basket[index].image = (product.offers.isEmpty ? null : product.offers.first.image);
        basket[index].observedAt = searchResult?.generatedAt ?? DateTime.now();
      } else {
        basket.add(ShoppingItem(
          product.name,
          ean: product.ean,
          brand: product.brand ?? (product.offers.isEmpty ? null : product.offers.first.brand),
          variant: (product.offers.isEmpty ? null : product.offers.first.variant),
          image: (product.offers.isEmpty ? null : product.offers.first.image),
          offers: product.offers,
          observedAt: searchResult?.generatedAt ?? DateTime.now(),
        ));
      }
    });
    await _saveBasket();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Producto agregado a tu lista.')),
    );
  }

  Future<void> _changeQuantity(ShoppingItem item, int delta) async {
    setState(() {
      item.quantity += delta;
      item.checked = false;
      if (item.quantity <= 0) basket.remove(item);
    });
    await _saveBasket();
  }

  Future<void> _removeItem(ShoppingItem item) async {
    setState(() => basket.remove(item));
    await _saveBasket();
  }

  Future<void> _toggleItemChecked(ShoppingItem item, bool checked) async {
    setState(() => item.checked = checked);
    await _saveBasket();
  }

  Future<void> _resetCheckedItems() async {
    setState(() {
      for (final item in basket) {
        item.checked = false;
      }
    });
    await _saveBasket();
  }

  Future<void> _shareShoppingList() async {
    if (basket.isEmpty) return;
    final text = StringBuffer('Mi lista de compras\n');
    final locality = localityController.text.trim();
    if (locality.isNotEmpty) text.writeln('Zona de referencia: $locality');
    text.writeln();
    for (final item in basket) {
      text.writeln('${item.checked ? '☑' : '☐'} ${item.quantity} × ${item.name}');
      if (item.ean != null && item.ean!.isNotEmpty) {
        text.writeln('   EAN: ${item.ean}');
      }
    }
    text.writeln();
    text.writeln('Lista creada con Comparador inteligente.');
    try {
      await Share.share(text.toString(), subject: 'Mi lista de compras');
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No se pudo abrir el menú para compartir.')),
        );
      }
    }
  }

  List<_BasketTotal> _basketTotals() {
    return stores.map((store) {
      var subtotal = 0.0;
      var missing = 0;
      var pricedProducts = 0;
      for (final item in basket) {
        final ean = item.ean?.trim();
        final matching = ean == null || ean.isEmpty
            ? <StoreOffer>[]
            : item.offers.where((offer) =>
                offer.store == store.name &&
                offer.ean?.trim() == ean &&
                offer.price >= 1).toList();
        // Published prices count regardless of stock (zero, unknown, or positive)
        // and regardless of when the user last refreshed the list.
        if (matching.isEmpty) {
          missing++;
        } else {
          matching.sort((a, b) => a.price.compareTo(b.price));
          subtotal += matching.first.price * item.quantity;
          pricedProducts++;
        }
      }
      return _BasketTotal(store.name, subtotal, missing, pricedProducts);
    }).toList();
  }

  String money(double amount) {
    final digits = amount.round().toString();
    final result = StringBuffer();
    for (var i = 0; i < digits.length; i++) {
      result.write(digits[i]);
      final remaining = digits.length - i - 1;
      if (remaining > 0 && remaining % 3 == 0) result.write('.');
    }
    return r'$' + result.toString();
  }

  String _dateLabel(DateTime? value) {
    if (value == null) return 'Sin fecha de consulta';
    final local = value.toLocal();
    final day = local.day.toString().padLeft(2, '0');
    final month = local.month.toString().padLeft(2, '0');
    final hour = local.hour.toString().padLeft(2, '0');
    final minute = local.minute.toString().padLeft(2, '0');
    return '$day/$month/${local.year} $hour:$minute';
  }

  String _promotionLabel(Map<String, dynamic> promotion) {
    final parts = <String>[];
    final description = promotion['text']?.toString();
    if (description != null && description.trim().isNotEmpty) {
      parts.add(description.trim());
    }
    final promotionalPrice = promotion['price'];
    if (promotionalPrice is num && promotionalPrice > 0) {
      parts.add('Precio promocional: ${money(promotionalPrice.toDouble())}');
    }
    final restriction = promotion['restriction']?.toString();
    if (restriction != null && restriction.trim().isNotEmpty) {
      parts.add(restriction.trim());
    }
    return parts.join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFFF6F8F7),
        title: const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('comparador inteligente',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 19)),
            Text('precios publicados en supermercados',
                style: TextStyle(fontSize: 11, color: Colors.black54)),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Detectar mi ubicación',
            onPressed: locatingLocation ? null : () => _detectLocation(),
            icon: locatingLocation
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.my_location),
          ),
          IconButton(
            tooltip: 'Ubicación y beneficios',
            onPressed: _openPreferences,
            icon: const Icon(Icons.tune),
          ),
          IconButton(
            tooltip: 'Mi lista',
            onPressed: () => setState(() => page = 2),
            icon: Badge(
              label: Text('${basket.length}'),
              child: const Icon(Icons.shopping_basket_outlined),
            ),
          ),
          IconButton(
            tooltip: 'Mis compras guardadas',
            onPressed: () => setState(() => page = 4),
            icon: const Icon(Icons.inventory_2_outlined),
          ),
          IconButton(
            tooltip: 'Comparar mi compra',
            onPressed: () => setState(() => page = 3),
            icon: const Icon(Icons.compare_arrows),
          ),
        ],
      ),
      body: SafeArea(
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : IndexedStack(
                index: page,
                children: [
                  _searchPage(),
                  _storesPage(),
                  _basketPage(),
                  ComparePage(
                    basket: basket,
                    storeIds: stores.map((store) => store.name).toList(),
                    refreshItem: (item) => catalogService.search(item.ean!, limit: 50, latitude: gpsLatitude, longitude: gpsLongitude),
                    onBasketChanged: _saveBasket,
                    promotionZone: selectedPromotionZone,
                    paymentMethodIds: selectedPaymentMethods.toList(),
                    channel: selectedChannel,
                    isActive: page == 3,
                  ),
                  _savedPurchasesPage(),
                ],
              ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: page,
        onDestinationSelected: (value) => setState(() => page = value),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.search), label: 'Buscar'),
          NavigationDestination(icon: Icon(Icons.storefront), label: 'Resultados'),
          NavigationDestination(icon: Icon(Icons.list_alt), label: 'Mi lista'),
          NavigationDestination(icon: Icon(Icons.compare_arrows), label: 'Comparar'),
          NavigationDestination(icon: Icon(Icons.inventory_2_outlined), label: 'Mis compras'),
        ],
      ),
    );
  }

  Future<void> _openProductDrawer() async {
    await showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'Cerrar productos',
      barrierColor: Colors.black54,
      transitionDuration: const Duration(milliseconds: 260),
      pageBuilder: (dialogContext, animation, secondaryAnimation) {
        return Align(
          alignment: Alignment.centerLeft,
          child: Material(
            color: const Color(0xFFF6F8F7),
            borderRadius: const BorderRadius.horizontal(
              right: Radius.circular(22),
            ),
            clipBehavior: Clip.antiAlias,
            child: SizedBox(
              width: MediaQuery.of(dialogContext).size.width * 0.86,
              height: double.infinity,
              child: SafeArea(
                child: Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(18, 18, 10, 12),
                      child: Row(
                        children: [
                          const Icon(Icons.shopping_bag_outlined,
                              color: Color(0xFF176B52)),
                          const SizedBox(width: 10),
                          const Expanded(
                            child: Text('PRODUCTOS',
                                style: TextStyle(
                                  fontWeight: FontWeight.w900,
                                  fontSize: 19,
                                  letterSpacing: 1.1,
                                )),
                          ),
                          IconButton(
                            tooltip: 'Cerrar',
                            onPressed: () => Navigator.pop(dialogContext),
                            icon: const Icon(Icons.close),
                          ),
                        ],
                      ),
                    ),
                    const Divider(height: 1),
                    const Padding(
                      padding: EdgeInsets.fromLTRB(18, 12, 18, 8),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Elegí una categoría y después el producto',
                          style: TextStyle(color: Colors.black54, fontSize: 12),
                        ),
                      ),
                    ),
                    Expanded(
                      child: ListView(
                        padding: const EdgeInsets.only(bottom: 20),
                        children: ProductTaxonomy.groups.entries.map((group) {
                          return ExpansionTile(
                            leading: const Icon(Icons.category_outlined,
                                color: Color(0xFF176B52)),
                            title: Text(group.key,
                                style: const TextStyle(fontWeight: FontWeight.w700)),
                            children: group.value.toSet().map((productType) {
                              return ListTile(
                                dense: true,
                                contentPadding:
                                    const EdgeInsets.only(left: 56, right: 18),
                                title: Text(productType),
                                trailing: const Icon(Icons.chevron_right, size: 19),
                                onTap: () {
                                  Navigator.pop(dialogContext);
                                  setState(() {
                                    selectedCategory = productType;
                                    selectedFacets.clear();
                                    selectedBrand = null;
                                    brandFilterController.clear();
                                    variantFilterController.clear();
                                    packageFilterController.clear();
                                    sizeFilterController.clear();
                                    searchResult = null;
                                    discoveryResult = null;
                                    searchError = null;
                                    searchController.text =
                                        ProductFacets.categories[productType] ?? productType.toLowerCase();
                                    page = 0;
                                  });
                                  _loadCategoryDiscovery(productType);
                                },
                              );
                            }).toList(),
                          );
                        }).toList(),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
      transitionBuilder: (context, animation, secondaryAnimation, child) {
        final slide = Tween<Offset>(
          begin: const Offset(-1, 0),
          end: Offset.zero,
        ).animate(CurvedAnimation(
          parent: animation,
          curve: Curves.easeOutCubic,
        ));
        return SlideTransition(position: slide, child: child);
      },
    );
  }

  Widget _searchPage() {
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF176B52), Color(0xFF2B8A69)],
            ),
            borderRadius: BorderRadius.circular(22),
          ),
          child: const Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Una búsqueda, siete supermercados',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 21,
                      fontWeight: FontWeight.bold)),
              SizedBox(height: 7),
              Text(
                'Buscá por nombre o código de barras. Elegí la presentación exacta y compará los precios publicados.',
                style: TextStyle(color: Colors.white, height: 1.35),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Card(
          margin: EdgeInsets.zero,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  const Icon(Icons.tune, color: Color(0xFF176B52)),
                  const SizedBox(width: 8),
                  const Expanded(child: Text('Tu perfil de compra',
                    style: TextStyle(fontWeight: FontWeight.w800))),
                  TextButton(onPressed: _openPreferences,
                    child: Text(
                      localityController.text.trim().isEmpty ||
                              provinceController.text.trim().isEmpty ||
                              postalCodeController.text.trim().isEmpty
                          ? 'Completar perfil'
                          : 'Editar perfil',
                    )),
                ]),
                Text(
                  [
                    if (localityController.text.trim().isNotEmpty)
                      localityController.text.trim(),
                    if (provinceController.text.trim().isNotEmpty)
                      provinceController.text.trim(),
                    if (postalCodeController.text.trim().isNotEmpty)
                      'CP ${postalCodeController.text.trim()}',
                  ].join(' · ').isEmpty
                    ? 'Completá tu perfil para guardar tu ubicación y tus preferencias de compra.'
                    : [
                        if (localityController.text.trim().isNotEmpty)
                          localityController.text.trim(),
                        if (provinceController.text.trim().isNotEmpty)
                          provinceController.text.trim(),
                        if (postalCodeController.text.trim().isNotEmpty)
                          'CP ${postalCodeController.text.trim()}',
                      ].join(' · '),
                  style: const TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const Padding(
                  padding: EdgeInsets.only(top: 6),
                  child: Text(
                    'La ubicación permite consultar sucursales verificadas. Por ahora no modifica los precios de los supermercados.',
                    style: TextStyle(fontSize: 11, color: Colors.black54),
                  ),
                ),
                if (localityController.text.trim().isEmpty ||
                    provinceController.text.trim().isEmpty ||
                    postalCodeController.text.trim().isEmpty)
                  const Padding(
                    padding: EdgeInsets.only(top: 6),
                    child: Text('Perfil pendiente: completá localidad, provincia y código postal.',
                      style: TextStyle(fontSize: 11, color: Colors.deepOrange)),
                  ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: loadingBranches ? null : _loadVerifiedBranches,
                    icon: loadingBranches
                        ? const SizedBox(width: 16, height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.store_mall_directory_outlined),
                    label: Text(loadingBranches
                        ? 'Consultando sucursales…'
                        : 'Buscar sucursales verificadas'),
                  ),
                ),
                if (branchDirectoryError != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(branchDirectoryError!,
                      style: const TextStyle(fontSize: 12, color: Colors.deepOrange)),
                  ),
                if (branchDirectory != null) ...[
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      branchDirectory!.count == 0
                          ? 'No encontramos sucursales verificadas para estos datos.'
                          : '${branchDirectory!.count} sucursal(es) verificadas encontradas',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                  ),
                  Text(branchDirectory!.note,
                    style: const TextStyle(fontSize: 11, color: Colors.black54)),
                  ...branchDirectory!.branches.take(5).map((branch) {
                    final details = [
                      branch['address']?.toString() ?? '',
                      branch['locality']?.toString() ?? '',
                      branch['province']?.toString() ?? '',
                    ].where((value) => value.trim().isNotEmpty).join(' · ');
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.store_outlined, size: 19),
                      title: Text(
                        [branch['retailer'], branch['name']]
                            .whereType<String>()
                            .where((value) => value.trim().isNotEmpty)
                            .join(' · '),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                      ),
                      subtitle: details.isEmpty ? null : Text(details,
                        style: const TextStyle(fontSize: 11)),
                    );
                  }),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 18),
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            onPressed: searching ? null : _openProductDrawer,
            icon: const Icon(Icons.menu),
            label: const Align(
              alignment: Alignment.centerLeft,
              child: Text('PRODUCTOS',
                  style: TextStyle(fontWeight: FontWeight.w800, letterSpacing: 1)),
            ),
            style: OutlinedButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: const Color(0xFF176B52),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
              side: const BorderSide(color: Color(0xFFD7E4DD)),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
          ),
        ),
        if (selectedCategory != null) ...[
          const SizedBox(height: 8),
          Row(
            children: [
              const Icon(Icons.check_circle, size: 16, color: Color(0xFF176B52)),
              const SizedBox(width: 6),
              Expanded(
                child: Text('Producto elegido: $selectedCategory',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
              ),
              TextButton(
                onPressed: searching ? null : () {
                  setState(() {
                    selectedCategory = null;
                    selectedBrand = null;
                    selectedFacets.clear();
                    searchController.clear();
                    brandFilterController.clear();
                    discoveryResult = null;
                    searchResult = null;
                  });
                },
                child: const Text('Cambiar'),
              ),
            ],
          ),
        ],
        const SizedBox(height: 12),
        TextField(
          controller: searchController,
          textInputAction: TextInputAction.search,
          onSubmitted: (_) => _updateCategoryFromQuery(query),
          decoration: InputDecoration(
            hintText: '¿Qué buscás? Ej. leche, aceite, crema, yogur…',
            prefixIcon: const Icon(Icons.search),
            suffixIcon: IconButton(
              onPressed: () {
                searchController.clear();
                brandFilterController.clear();
                variantFilterController.clear();
                packageFilterController.clear();
                sizeFilterController.clear();
                setState(() {
                  selectedCategory = null;
                  selectedBrand = null;
                  selectedFacets.clear();
                  searchResult = null;
                  discoveryResult = null;
                  searchError = null;
                });
              },
              icon: const Icon(Icons.close),
            ),
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)),
          ),
          onChanged: _updateCategoryFromQuery,
        ),
        if (query.length >= 2) ...[
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: searching ? null : _addQuickItem,
              icon: const Icon(Icons.playlist_add),
              label: const Text('Agregar a mi lista sin buscar precios'),
            ),
          ),
        ],
        if (selectedCategory != null) ...[
          const SizedBox(height: 16),
          Text('Precisá $selectedCategory',
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
          const SizedBox(height: 6),
          const Text(
            'Elegí entre las opciones que aparecen en los catálogos. Cada lista depende de la marca y de las presentaciones publicadas para ese producto.',
            style: TextStyle(color: Colors.black54, fontSize: 12),
          ),
          const SizedBox(height: 10),
          if (loadingDiscovery)
            const Text('Consultando las opciones disponibles en los catálogos...',
                style: TextStyle(color: Colors.black54, fontSize: 12)),
          if (discoveryError != null)
            Text(
              'No pudimos cargar las opciones del catálogo: $discoveryError',
              style: const TextStyle(color: Colors.red, fontSize: 12),
            ),
          _catalogDropdown(
            label: 'Marca',
            options: _availableBrandOptions,
            value: selectedBrand,
            hint: loadingDiscovery ? 'Cargando marcas...' : 'Elegí una marca',
            onChanged: (value) {
              setState(() {
                selectedBrand = value;
                selectedFacets.clear();
                brandFilterController.text = value ?? '';
                variantFilterController.clear();
                packageFilterController.clear();
                sizeFilterController.clear();
              });
            },
          ),
          const SizedBox(height: 8),
          _catalogDropdown(
            label: 'Tipo o variedad',
            options: _brandFacetOptions.entries
                .where((entry) => {'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}.contains(entry.key))
                .expand((entry) => entry.value)
                .toSet().toList()..sort(),
            value: _selectedFacetValue({'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}),
            hint: selectedBrand == null ? 'Primero elegí una marca' : 'Elegí el tipo o variedad',
            onChanged: selectedBrand == null ? null : (value) => _selectFacetGroup(
              {'Tipo', 'Variedad', 'Preparación', 'Proceso', 'Sabor', 'Variante'}, value),
          ),
          const SizedBox(height: 8),
          _catalogDropdown(
            label: 'Envase o presentación',
            options: _brandFacetOptions.entries
                .where((entry) => {'Envase', 'Presentación'}.contains(entry.key))
                .expand((entry) => entry.value)
                .toSet().toList()..sort(),
            value: _selectedFacetValue({'Envase', 'Presentación'}),
            hint: selectedBrand == null ? 'Primero elegí una marca' : 'Elegí la presentación',
            onChanged: selectedBrand == null ? null : (value) => _selectFacetGroup({'Envase', 'Presentación'}, value),
          ),
          const SizedBox(height: 8),
          _catalogDropdown(
            label: 'Contenido',
            options: _brandFacetOptions['Contenido'] ?? const [],
            value: _selectedFacetValue({'Contenido'}),
            hint: selectedBrand == null ? 'Primero elegí una marca' : 'Elegí el contenido',
            onChanged: selectedBrand == null ? null : (value) => _selectFacetGroup({'Contenido'}, value),
          ),
        ],
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: query.length < 2 || searching ? null : () => _performSearch(keepDiscovery: true),
          icon: searching
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.travel_explore),
          label: Text(searching ? 'Buscando...' : 'Buscar en los supermercados'),
        ),
        const SizedBox(height: 18),
        const _Notice(
          title: 'Cómo se comparan los productos',
          body: 'Cuando hay código EAN, la app compara únicamente el mismo código de barras. Si una tienda no devuelve ese producto, no inventamos un precio ni lo reemplazamos por otra presentación.',
          icon: Icons.verified_outlined,
        ),
        if (message != null) ...[
          const SizedBox(height: 10),
          Text(message!, style: const TextStyle(color: Colors.red)),
        ],
      ],
    );
  }

  Widget _storesPage() {
    final result = searchResult;
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        Text(
          query.isEmpty ? 'Resultados' : 'Resultados para $query',
          style: const TextStyle(fontSize: 23, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 6),
        if (query.isNotEmpty && !searching)
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              onPressed: _copySearch,
              icon: const Icon(Icons.copy),
              label: const Text('Copiar búsqueda'),
            ),
          ),
        if (searching) ...[
          const LinearProgressIndicator(),
          const SizedBox(height: 12),
          const Text('Consultando catálogos online y precios por sucursal cuando hay GPS...'),
        ] else if (searchError != null) ...[
          _Notice(
            title: 'No pudimos completar la búsqueda',
            body: searchError!,
            icon: Icons.error_outline,
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: () => _performSearch(keepDiscovery: true),
            icon: const Icon(Icons.refresh),
            label: const Text('Reintentar'),
          ),
        ] else if (result == null) ...[
          const _Notice(
            title: 'Buscá un producto para empezar',
            body: 'La app consulta los catálogos de las siete cadenas y muestra los precios que cada una publica.',
            icon: Icons.search,
          ),
        ] else ...[
          Text(
            'Consulta: ${_dateLabel(result.generatedAt)}',
            style: const TextStyle(color: Colors.black54, fontSize: 12),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: result.stores
                .map((status) {
                  final count = result.products
                      .expand((product) => product.offers)
                      .where((offer) => status.store.startsWith('SEPA')
                          ? offer.source == 'SEPA'
                          : offer.store == status.store)
                      .length;
                  return Chip(
                    avatar: Icon(
                      status.ok ? Icons.check_circle : Icons.error_outline,
                      size: 16,
                      color: status.ok
                          ? Colors.green.shade700
                          : Colors.red.shade700,
                    ),
                    label: Text('${status.store}: $count'),
                    visualDensity: VisualDensity.compact,
                  );
                })
                .toList(),
          ),
          if (result.stores.any((status) => !status.ok)) ...[
            const SizedBox(height: 8),
            const Text(
              'Algunos supermercados no pudieron consultarse:',
              style: TextStyle(fontWeight: FontWeight.w600, color: Colors.red),
            ),
            ...result.stores.where((status) => !status.ok).map((status) =>
                Text(
                  '${status.store}: ${status.error ?? 'sin respuesta'}'
                  '${status.status == null ? '' : ' (HTTP ${status.status})'}',
                  style: const TextStyle(fontSize: 12, color: Colors.red),
                )),
          ],
          if (result.products.isEmpty) ...[
            const SizedBox(height: 16),
            const _Notice(
              title: 'No encontramos productos',
              body: 'Probá con otro nombre o con el código de barras EAN.',
              icon: Icons.search_off,
            ),
          ] else ...[
            const SizedBox(height: 8),
            Text(
              '${_visibleProducts.length} opciones encontradas',
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 4),
            const Text(
              'Estos son los productos que coinciden con los filtros elegidos. Por defecto, están ordenados desde el menor precio.',
              style: TextStyle(color: Colors.black54, fontSize: 12),
            ),
            const SizedBox(height: 10),
            DropdownButton<String>(
              value: sortMode,
              underline: const SizedBox.shrink(),
              items: const [
                DropdownMenuItem(value: 'price', child: Text('Menor precio primero')),
                DropdownMenuItem(value: 'brand', child: Text('Ordenar por marca')),
              ],
              onChanged: (value) => setState(() => sortMode = value ?? 'price'),
            ),
            const SizedBox(height: 8),
            if (_visibleProducts.isEmpty)
              const Text('No hay productos con esos filtros.')
            else
              ..._visibleProducts.map(_productCard),
          ],
          const SizedBox(height: 12),
          const _Notice(
            title: 'Importante sobre los precios',
            body: 'Los catálogos online muestran precios publicados por cada cadena. Al buscar un EAN exacto y si autorizás la ubicación GPS, también consultamos Precios Claros (SEPA) para mostrar precios declarados por sucursal cercana. SEPA no informa stock físico: “actualizado hoy” indica actualización de datos, no disponibilidad. Sin GPS, la búsqueda sigue funcionando sin esa consulta.',
            icon: Icons.info_outline,
          ),
        ],
        const SizedBox(height: 14),
        const Divider(),
        const Text('Abrir un supermercado',
            style: TextStyle(fontWeight: FontWeight.bold)),
        ...stores.map((store) => ListTile(
              dense: true,
              leading: const Icon(Icons.storefront_outlined),
              title: Text(store.name),
              trailing: const Icon(Icons.open_in_new, size: 18),
              onTap: () => _openStore(store),
            )),
      ],
    );
  }

  Widget _productCard(CatalogProduct product) {
    if (product.offers.isEmpty) return const SizedBox.shrink();
    // Los catálogos consultados publican precios online. Su stock no demuestra
    // disponibilidad física en una sucursal; el precio más bajo se muestra
    // como precio publicado, sin afirmar disponibilidad presencial.
    final cheapestOffer = lowestPublishedPrice(product.offers);
    final imageOffer = product.offers.firstWhere(
      (offer) => offer.image != null && offer.image!.isNotEmpty,
      orElse: () => product.offers.first,
    );
    return Card(
      elevation: 0,
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(13),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (imageOffer.image != null)
                  ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Image.network(
                      imageOffer.image!,
                      headers: const {
                        'User-Agent':
                            'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
                      },
                      width: 68,
                      height: 68,
                      fit: BoxFit.contain,
                      errorBuilder: (_, __, ___) => const SizedBox(
                        width: 68,
                        height: 68,
                        child: Icon(Icons.shopping_bag_outlined, size: 32),
                      ),
                    ),
                  )
                else
                  const SizedBox(
                    width: 68,
                    height: 68,
                    child: Icon(Icons.shopping_bag_outlined, size: 32),
                  ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(product.name,
                          style: const TextStyle(fontWeight: FontWeight.bold)),
                      if (product.brand != null)
                        Text(product.brand!,
                            style: const TextStyle(
                                color: Colors.black54, fontSize: 12)),
                      if (imageOffer.variant != null &&
                          imageOffer.variant!.trim().isNotEmpty)
                        Text(
                          imageOffer.variant!,
                          style: const TextStyle(
                              color: Colors.black54, fontSize: 11),
                        ),
                      Text(
                        product.comparableByEan
                            ? 'EAN: ${product.ean}'
                            : 'Sin EAN · no comparable por código',
                        style: const TextStyle(
                            color: Colors.black54, fontSize: 11),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
              decoration: BoxDecoration(
                color: cheapestOffer == null
                    ? const Color(0xFFF1F3F4)
                    : const Color(0xFFEAF4EF),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                cheapestOffer == null
                    ? 'No hay precios recientes para destacar.'
                    : 'Menor precio publicado: ${money(cheapestOffer.price)} en ${cheapestOffer.store}',
                style: TextStyle(
                  color: cheapestOffer == null
                      ? Colors.black54
                      : const Color(0xFF176B52),
                  fontWeight: FontWeight.w700,
                  fontSize: 12,
                ),
              ),
            ),
            const SizedBox(height: 6),
            ...product.offers.map((offer) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(offer.store,
                                style: const TextStyle(
                                    fontWeight: FontWeight.w600)),
                            if (cheapestOffer != null &&
                                offer.store == cheapestOffer.store &&
                                offer.price == cheapestOffer.price)
                              const Text(
                                'MENOR PRECIO PUBLICADO',
                                style: TextStyle(
                                  color: Color(0xFF176B52),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            Text(
                              offer.salesChannel == PromotionChannel.online
                                  ? 'Precio publicado en la tienda online · stock web no confirma stock en sucursal'
                                  : offer.salesChannel == PromotionChannel.inStore
                                      ? 'Precio publicado para sucursal'
                                      : 'Canal de precio no especificado',
                              style: const TextStyle(
                                  color: Colors.black54, fontSize: 10),
                            ),
                            if (offer.source == 'SEPA')
                              const Text(
                                'Precios Claros (SEPA) · precio declarado por el comercio',
                                style: TextStyle(
                                  color: Color(0xFF176B52),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            Text(
                              offer.branchLabel ??
                                  (offer.priceType == 'online_default_channel'
                                      ? 'Precio online'
                                      : 'Precio publicado'),
                              style: const TextStyle(
                                  color: Colors.black54, fontSize: 10),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(money(offer.price),
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold)),
                          if (offer.listPrice != null &&
                              offer.listPrice! > offer.price)
                            Text(
                              'Lista: ${money(offer.listPrice!)}',
                              style: const TextStyle(
                                  color: Colors.black54,
                                  fontSize: 10,
                                  decoration: TextDecoration.lineThrough),
                            ),
                          if (offer.promotions.isNotEmpty)
                            SizedBox(
                              width: 190,
                              child: Text(
                                offer.promotions
                                    .map(_promotionLabel)
                                    .where((label) => label.isNotEmpty)
                                    .join('\n'),
                                textAlign: TextAlign.end,
                                style: const TextStyle(
                                  color: Color(0xFF176B52),
                                  fontSize: 10,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                        ],
                      ),
                      if (offer.url != null && offer.url!.isNotEmpty)
                        IconButton(
                          tooltip: 'Ver producto en la tienda',
                          visualDensity: VisualDensity.compact,
                          onPressed: () => _openUrl(offer.url),
                          icon: const Icon(Icons.open_in_new, size: 18),
                        ),
                    ],
                  ),
                )),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: FilledButton.tonalIcon(
                onPressed: () => _addProduct(product),
                icon: const Icon(Icons.add_shopping_cart),
                label: const Text('Agregar a mi lista'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _basketPage() {
    final totals = _basketTotals();
    final complete = totals.where((item) => item.missing == 0).toList()
      ..sort((a, b) => a.total.compareTo(b.total));
    final partial = totals.where((item) => item.pricedProducts > 0).toList()
      ..sort((a, b) {
        final coverage = b.pricedProducts.compareTo(a.pricedProducts);
        return coverage != 0 ? coverage : a.total.compareTo(b.total);
      });
    final bestStore = complete.isNotEmpty
        ? complete.first.store
        : (partial.isNotEmpty ? partial.first.store : null);
    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        const Text('Mi lista de compras',
            style: TextStyle(fontSize: 23, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        const Text('Armá tu compra, actualizá precios y guardá la compra realizada para reutilizarla.',
            style: TextStyle(color: Colors.black54)),
        const SizedBox(height: 10),
        if (editingSavedPurchaseId != null) ...[
          Card(color: const Color(0xFFEAF4EF), elevation: 0,
            child: ListTile(
              leading: const Icon(Icons.edit_note, color: Color(0xFF176B52)),
              title: Text('Editando: ' + (savedPurchases.where((item) => item.id == editingSavedPurchaseId).isEmpty ? 'Compra guardada' : savedPurchases.firstWhere((item) => item.id == editingSavedPurchaseId).name)),
              subtitle: const Text('Los cambios se guardan en la compra original cuando tocás "Actualizar compra guardada".'),
              trailing: IconButton(tooltip: 'Dejar de editar esta compra',
                onPressed: () => setState(() => editingSavedPurchaseId = null),
                icon: const Icon(Icons.close)))),
          SizedBox(width: double.infinity,
            child: FilledButton.tonalIcon(onPressed: _updateSavedPurchase,
              icon: const Icon(Icons.save_outlined),
              label: const Text('Actualizar compra guardada'))),
        ] else if (basket.isNotEmpty)
          SizedBox(width: double.infinity,
            child: FilledButton.tonalIcon(onPressed: _savePurchaseAsTemplate,
              icon: const Icon(Icons.bookmark_add_outlined),
              label: const Text('Guardar compra realizada'))),
        const SizedBox(height: 10),
        if (basket.isNotEmpty) ...[
          Row(children: [
            Expanded(child: FilledButton.icon(
              onPressed: _shareShoppingList,
              icon: const Icon(Icons.share_outlined),
              label: const Text('Compartir lista'),
            )),
            if (basket.any((item) => item.checked)) ...[
              const SizedBox(width: 8),
              IconButton(
                tooltip: 'Desmarcar todos',
                onPressed: _resetCheckedItems,
                icon: const Icon(Icons.restart_alt),
              ),
            ],
          ]),
          const SizedBox(height: 10),
          Builder(builder: (context) {
            final checkedCount = basket.where((item) => item.checked).length;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('En el súper: $checkedCount de ${basket.length} productos',
                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                const SizedBox(height: 6),
                LinearProgressIndicator(
                  value: checkedCount / basket.length,
                  minHeight: 7,
                  borderRadius: BorderRadius.circular(8),
                  color: const Color(0xFF176B52),
                  backgroundColor: const Color(0xFFDDE8E2),
                ),
                const SizedBox(height: 10),
                const Text(
                  'Marcá cada producto a medida que lo ponés en el carrito. El estado queda guardado en el teléfono.',
                  style: TextStyle(color: Colors.black54, fontSize: 12),
                ),
              ],
            );
          }),
          const SizedBox(height: 8),
        ],
        if (basket.isEmpty)
          const _Notice(
            title: 'Tu lista está vacía',
            body: 'Escribí el producto con la marca y presentación que querés, y agregalo sin esperar la búsqueda de precios.',
            icon: Icons.add_shopping_cart,
          )
        else ...[
          ...basket.map((item) {
            final sortedOffers = item.offers.toList()
              ..sort((a, b) => a.price.compareTo(b.price));
            final bestOffer =
                sortedOffers.isEmpty ? null : sortedOffers.first;
            return Card(
              elevation: 0,
              margin: const EdgeInsets.only(bottom: 8),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        if ((item.image ?? item.offers.map((offer) => offer.image)
                            .whereType<String>().firstWhere((value) => value.isNotEmpty, orElse: () => '')).isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(8),
                              child: Image.network(
                                item.image ?? item.offers.map((offer) => offer.image)
                                  .whereType<String>().firstWhere((value) => value.isNotEmpty, orElse: () => ''),
                                width: 48, height: 48, fit: BoxFit.contain,
                                errorBuilder: (_, __, ___) => const SizedBox(width: 48, height: 48,
                                  child: Icon(Icons.shopping_bag_outlined)),
                              ))),
                        Checkbox(
                          value: item.checked,
                          onChanged: (value) =>
                              _toggleItemChecked(item, value ?? false),
                          materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        Expanded(
                          child: Text(item.name, style: TextStyle(
                            fontWeight: FontWeight.w600,
                            decoration: item.checked
                                ? TextDecoration.lineThrough
                                : TextDecoration.none,
                            color: item.checked ? Colors.black54 : null,
                          )),
                        ),
                        IconButton(
                          tooltip: 'Eliminar',
                          onPressed: () => _removeItem(item),
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                    if (item.brand != null && item.brand!.isNotEmpty)
                      Text('Marca: ' + item.brand!, style: const TextStyle(color: Colors.black54, fontSize: 11)),
                    if (item.variant != null && item.variant!.isNotEmpty)
                      Text('Presentación: ' + item.variant!, style: const TextStyle(color: Colors.black54, fontSize: 11)),
                    if (item.ean != null)
                      Text('EAN: ${item.ean}',
                          style: const TextStyle(
                              color: Colors.black54, fontSize: 11)),
                    if (item.offers.isEmpty)
                      const Text(
                        'Pendiente de comparar · todavía no consultamos precios',
                        style: TextStyle(color: Colors.deepOrange, fontSize: 12),
                      ),
                    if (bestOffer != null)
                      Text(
                        'Mejor precio publicado: ${money(bestOffer.price)} en ${bestOffer.store}',
                        style: const TextStyle(
                            color: Color(0xFF176B52),
                            fontWeight: FontWeight.w600,
                            fontSize: 12),
                      ),
                    if (item.offers.isNotEmpty) ...[
                      const Text(
                        'El stock es solo informativo: nunca elimina ni modifica el precio publicado.',
                        style: TextStyle(color: Colors.black54, fontSize: 11),
                      ),
                      ...item.offers.map((offer) => Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(
                          '${offer.store}: ${money(offer.price)} · ${offer.stock == null ? 'stock no informado' : offer.stock! <= 0 ? 'sin stock' : 'stock informado: ${offer.stock}'}',
                          style: TextStyle(
                            color: offer.stock != null && offer.stock! <= 0
                                ? Colors.deepOrange
                                : Colors.black54,
                            fontSize: 11,
                          ),
                        ),
                      )),
                    ],
                    Text(
                      'Precios consultados: ${_dateLabel(item.observedAt)}',
                      style: const TextStyle(
                          color: Colors.black54, fontSize: 10),
                    ),
                    Row(
                      children: [
                        IconButton(
                          onPressed: () => _changeQuantity(item, -1),
                          icon: const Icon(Icons.remove_circle_outline),
                        ),
                        Text('${item.quantity}',
                            style: const TextStyle(fontWeight: FontWeight.bold)),
                        IconButton(
                          onPressed: () => _changeQuantity(item, 1),
                          icon: const Icon(Icons.add_circle_outline),
                        ),
                        const Spacer(),
                        Text(
                          bestOffer == null
                              ? 'Sin precio'
                              : money(bestOffer.price * item.quantity),
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
          const SizedBox(height: 8),
          const Text('Comparación de precios publicados',
              style: TextStyle(fontWeight: FontWeight.bold, fontSize: 17)),
          const SizedBox(height: 8),
          if (bestStore == null)
            const _Notice(
              title: 'Todavía no hay precios publicados para comparar',
              body: 'Agregá productos con EAN y precios publicados. El stock no se consulta para decidir si un precio entra en la comparación.',
              icon: Icons.info_outline,
            )
          else if (complete.isEmpty)
            _Notice(
              title: 'Mayor cobertura: ${partial.first.store}',
              body: 'Hay precio para ${partial.first.pricedProducts} de ${basket.length} productos. Subtotal parcial: ${money(partial.first.total)}. Faltan ${partial.first.missing} productos. No es el total de la compra.',
              icon: Icons.info_outline,
            ),
          ...totals.map((item) => Card(
                elevation: 0,
                margin: const EdgeInsets.only(bottom: 7),
                child: ListTile(
                  leading: Icon(
                    item.store == bestStore
                        ? Icons.emoji_events_outlined
                        : Icons.storefront_outlined,
                    color: item.store == bestStore
                        ? const Color(0xFF176B52)
                        : null,
                  ),
                  title: Text(item.store,
                      style: const TextStyle(fontWeight: FontWeight.bold)),
                  subtitle: Text(item.missing == 0
                      ? 'Todos los productos encontrados'
                      : 'Precios para ${item.pricedProducts} de ${basket.length} productos · faltan ${item.missing} · subtotal parcial, no es total'),
                  trailing: item.pricedProducts == 0
                      ? const Text('Sin precios')
                      : Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(money(item.total),
                                style: const TextStyle(fontWeight: FontWeight.bold)),
                            if (item.missing > 0)
                              const Text('Parcial', style: TextStyle(
                                color: Colors.deepOrange, fontSize: 11)),
                          ],
                        ),
                ),
              )),
          const SizedBox(height: 8),
          const _Notice(
            title: 'Importante sobre los precios',
            body: 'Los precios publicados se muestran aunque el stock sea cero o no esté informado. La lista no verifica disponibilidad física. Mirá la fecha de consulta y actualizá los precios antes de comprar; un precio antiguo no se garantiza vigente.',
            icon: Icons.schedule,
          ),
          OutlinedButton.icon(
            onPressed: () async {
              setState(() { basket.clear(); editingSavedPurchaseId = null; });
              await _saveBasket();
            },
            icon: const Icon(Icons.delete_sweep_outlined),
            label: const Text('Vaciar lista'),
          ),
        ],
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: () => setState(() => page = 0),
          icon: const Icon(Icons.search),
          label: const Text('Buscar más productos'),
        ),
      ],
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.title, required this.body, required this.icon});
  final String title;
  final String body;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFE1E8E4)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: const Color(0xFF176B52)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 5),
                Text(body, style: const TextStyle(
                    color: Colors.black54, height: 1.35, fontSize: 13)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}


class ComparePage extends StatefulWidget {
  const ComparePage({super.key, required this.basket, required this.storeIds,
    required this.refreshItem, required this.onBasketChanged,
    this.promotionZone, this.paymentMethodIds = const [],
    this.channel = PromotionChannel.either, this.isActive = false});

  final List<ShoppingItem> basket;
  final List<String> storeIds;
  final Future<CatalogSearchResult> Function(ShoppingItem item) refreshItem;
  final Future<void> Function() onBasketChanged;
  final String? promotionZone;
  final List<String> paymentMethodIds;
  final PromotionChannel channel;
  final bool isActive;

  @override
  State<ComparePage> createState() => _ComparePageState();
}

class _ComparePageState extends State<ComparePage> {
  static const _maximumPriceAge = Duration(hours: 24);
  static const _optimizer = WeeklyPromotionOptimizer();
  final _promotionApi = PromotionApiService();
  PromotionCatalog? _promotionCatalog;
  bool _loadingPromotions = false;
  String? _promotionMessage;
  int _promotionRequest = 0;

  WeeklyOptimizationResult? _optimization;
  int _unidentifiedItems = 0;
  bool _refreshing = false;
  String? _refreshMessage;

  @override
  void initState() {
    super.initState();
    _recalculate();
    _loadPromotions();
  }

  @override
  void didUpdateWidget(covariant ComparePage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.isActive && widget.isActive) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _refreshPrices();
      });
    }
    final paymentMethodsChanged = oldWidget.paymentMethodIds.length != widget.paymentMethodIds.length ||
        !oldWidget.paymentMethodIds.toSet().containsAll(widget.paymentMethodIds);
    if (oldWidget.promotionZone != widget.promotionZone ||
        paymentMethodsChanged || oldWidget.channel != widget.channel) {
      _loadPromotions();
    } else {
      _recalculate();
    }
  }

  Future<void> _loadPromotions() async {
    final request = ++_promotionRequest;
    final zone = widget.promotionZone;
    if (zone == null || zone.isEmpty) {
      _promotionCatalog = null;
      _promotionMessage = 'Elegí una zona con cobertura verificada en Ubicación y beneficios para consultar promociones.';
      _loadingPromotions = false;
      _recalculate();
      if (mounted) setState(() {});
      return;
    }
    _promotionCatalog = null;
    _recalculate();
    setState(() {
      _loadingPromotions = true;
      _promotionMessage = 'Consultando promociones verificadas...';
    });
    try {
      final catalog = await _promotionApi.fetchForZone(zone);
      if (!mounted || request != _promotionRequest) return;
      _promotionCatalog = catalog;
      _promotionMessage = catalog.shelfPromotions.isEmpty &&
              catalog.financialPromotions.isEmpty
          ? 'No hay promociones verificadas y vigentes para esta zona. La comparación se realiza sin descuentos promocionales.'
          : 'Promociones verificadas: ${catalog.shelfPromotions.length} de góndola y ${catalog.financialPromotions.length} financieras. Registros descartados por datos incompletos: ${catalog.rejectedRecords}.';
    } catch (_) {
      if (!mounted || request != _promotionRequest) return;
      _promotionCatalog = null;
      _promotionMessage = 'No se pudieron consultar las promociones. Se muestran precios sin descuentos promocionales.';
    }
    if (!mounted || request != _promotionRequest) return;
    _recalculate();
    setState(() => _loadingPromotions = false);
  }

  @override
  void dispose() {
    _promotionRequest++;
    _promotionApi.close();
    super.dispose();
  }

  void _recalculate() {
    _unidentifiedItems = widget.basket
        .where((item) => item.ean == null || item.ean!.trim().isEmpty)
        .length;
    if (widget.basket.isEmpty || _unidentifiedItems > 0) {
      _optimization = null;
      return;
    }

    final prices = <CatalogPrice>[];
    for (final item in widget.basket) {
      if (item.ean == null) continue;
      for (final offer in item.offers) {
        // Exact EAN is preserved; trim only accidental surrounding whitespace.
        if (offer.ean?.trim() != item.ean!.trim() || offer.price <= 0 ||
            !widget.storeIds.contains(offer.store)) continue;
        prices.add(CatalogPrice(
          ean: item.ean!,
          storeId: offer.store,
          price: offer.price,
          observedAt: item.observedAt ?? offer.observedAt,
          available: true,
          source: offer.url,
          channel: offer.salesChannel,
        ));
      }
    }

    _optimization = _optimizer.optimize(
      basket: widget.basket.map((item) =>
        ShoppingLine(ean: item.ean!, quantity: item.quantity)).toList(),
      prices: prices,
      shelfPromotions: _promotionCatalog?.shelfPromotions ?? const [],
      financialPromotions: _promotionCatalog?.financialPromotions ?? const [],
      storeIds: widget.storeIds,
      paymentMethodIds: widget.paymentMethodIds.isEmpty
          ? const ['sin_beneficio_configurado']
          : widget.paymentMethodIds,
      startDate: DateTime.now(),
      channel: widget.channel,
      maximumPriceAge: _maximumPriceAge,
    );
  }

  Future<void> _refreshPrices() async {
    if (_refreshing || widget.basket.isEmpty) return;
    if (_unidentifiedItems > 0) {
      setState(() => _refreshMessage =
        'Hay productos sin EAN. Buscalos en el catálogo y agregá la coincidencia exacta antes de comparar.');
      return;
    }
    setState(() {
      _refreshing = true;
      _refreshMessage = 'Consultando nuevamente cada código de barras...';
    });

    var updated = 0;
    var notFound = 0;
    var failed = 0;
    for (final item in widget.basket) {
      if (!mounted) return;
      try {
        final result = await widget.refreshItem(item);
        final exactOffers = result.products.expand((product) => product.offers)
            .where((offer) => offer.ean?.trim() == item.ean?.trim() &&
              offer.price > 0).toList();
        if (exactOffers.isEmpty) {
          // Keep the last published prices and their original observation date.
          // The planner includes them but marks old or undated prices and skips promotions.
          notFound++;
          continue;
        }
        item.offers = exactOffers;
        item.observedAt = result.generatedAt;
        updated++;
      } catch (_) {
        // A failed refresh does not erase a published price or its observation date.
        // Freshness is reported separately by the planner.
        failed++;
      }
    }

    await widget.onBasketChanged();
    if (!mounted) return;
    _recalculate();
    setState(() {
      _refreshing = false;
      _refreshMessage = 'Productos encontrados por coincidencia exacta: $updated · Sin coincidencia exacta nueva: $notFound · Consultas fallidas: $failed';
    });
  }

  String _money(double? amount) {
    if (amount == null) return '—';
    final digits = amount.round().toString();
    final output = StringBuffer(r'$');
    for (var index = 0; index < digits.length; index++) {
      output.write(digits[index]);
      final remaining = digits.length - index - 1;
      if (remaining > 0 && remaining % 3 == 0) output.write('.');
    }
    return output.toString();
  }

  @override
  Widget build(BuildContext context) {
    final basket = widget.basket;
    final optimization = _optimization;
    final best = optimization?.bestScenario;

    final bestByStore = <String, WeeklyScenario>{};
    for (final scenario in optimization?.completeScenarios ?? const <WeeklyScenario>[]) {
      bestByStore.putIfAbsent(scenario.storeId, () => scenario);
    }
    final alternatives = bestByStore.values.toList()
      ..sort((a, b) => a.result.effectiveTotal!.compareTo(b.result.effectiveTotal!));

    final incompleteByStore = <String, WeeklyScenario>{};
    for (final scenario in optimization?.incompleteScenarios ?? const <WeeklyScenario>[]) {
      if (scenario.result.lines.isEmpty) continue;
      incompleteByStore.putIfAbsent(scenario.storeId, () => scenario);
    }

    return ListView(
      padding: const EdgeInsets.all(18),
      children: [
        const Text('Compará tu compra',
          style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        const Text(
          'Comparamos el carrito completo con precios publicados y códigos EAN exactos. Al abrir esta sección, actualizamos los precios automáticamente.',

          style: TextStyle(color: Colors.black54, height: 1.35)),
        const SizedBox(height: 8),
        Text(
          switch (widget.channel) {
            PromotionChannel.online =>
              'Canal seleccionado: online. Se usan precios publicados para compra por internet y promociones online verificadas.',
            PromotionChannel.inStore =>
              'Canal seleccionado: salón. Los precios online no se mezclan ni habilitan promociones exclusivas del local.',
            PromotionChannel.either =>
              'Canal sin definir. Se muestran los precios según su origen y solo se aplican promociones sin restricción de canal.',
          },
          style: const TextStyle(fontSize: 12, color: Colors.black54, height: 1.3),
        ),
        const SizedBox(height: 14),
        if (basket.isEmpty)
          const _Notice(title: 'Tu lista está vacía',
            body: 'Agregá productos desde el buscador para calcular el costo de tu compra.',
            icon: Icons.shopping_basket_outlined)
        else ...[
          Row(children: [
            Expanded(child: Text(
              '${basket.length} productos · precios publicados · antigüedad informada · actualización automática',
              style: const TextStyle(fontSize: 12, color: Colors.black54,
                fontWeight: FontWeight.w600))),
            FilledButton.tonalIcon(
              onPressed: _refreshing ? null : _refreshPrices,
              icon: _refreshing
                ? const SizedBox(width: 16, height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.refresh),
              label: Text(_refreshing ? 'Actualizando' : 'Actualizar')),
          ]),
          if (_refreshMessage != null) ...[
            const SizedBox(height: 8),
            Text(_refreshMessage!,
              style: const TextStyle(fontSize: 12, color: Colors.black54)),
          ],
          if (_promotionMessage != null) ...[
            const SizedBox(height: 8),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (_loadingPromotions) const Padding(
                padding: EdgeInsets.only(right: 7, top: 2),
                child: SizedBox(width: 13, height: 13,
                  child: CircularProgressIndicator(strokeWidth: 2)),
              ),
              Expanded(child: Text(_promotionMessage!,
                style: const TextStyle(fontSize: 12, color: Colors.black54))),
            ]),
          ],
          if (_promotionCatalog?.financialPromotions.isNotEmpty == true)
            const Padding(
              padding: EdgeInsets.only(top: 6),
              child: Text(
                'Los topes financieros se calculan suponiendo que no hubo consumo previo en el período. La app no puede consultar consumos realizados fuera de Comparador.',
                style: TextStyle(fontSize: 11, color: Colors.black54, height: 1.3),
              ),
            ),
          const SizedBox(height: 12),
          if (_unidentifiedItems > 0)
            _Notice(
              title: 'Faltan códigos de barras',
              body: '$_unidentifiedItems producto(s) se agregaron por texto y no tienen EAN. Para evitar comparar variantes distintas, primero buscá cada producto en el catálogo y agregá su coincidencia exacta.',
              icon: Icons.qr_code_scanner)
          else if (best == null)
            _Notice(
              title: 'Todavía no hay precios comparables',
              body: widget.channel == PromotionChannel.inStore
                  ? 'No hay precios de salón confirmados para ningún producto. Los catálogos conectados informan precios online; no los usamos como si fueran precios de sucursal.'
                  : 'No encontramos precios publicados con EAN exacto en los supermercados seleccionados. Actualizá la búsqueda para volver a consultar.',
              icon: Icons.info_outline)
          else if (!best.result.complete)
            _Notice(
              title: 'Mayor cobertura disponible: ${best.storeId}',
              body: 'Hay precio para ${best.result.lines.length} de ${basket.length} productos. Subtotal parcial: ${_money(best.result.partialSubtotalAfterShelfPromotions)}. Faltan ${best.result.missingEans.length} EAN. Este importe NO es el total de compra y no incluye beneficios financieros.',
              icon: Icons.info_outline)
          else
            Card(
              elevation: 0,
              color: const Color(0xFFE7F1EC),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(18),
                side: const BorderSide(color: Color(0xFFD2E4DA))),
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(children: [
                      Icon(Icons.emoji_events, color: Color(0xFF176B52)),
                      SizedBox(width: 8),
                      Text('MEJOR TOTAL DISPONIBLE',
                        style: TextStyle(color: Color(0xFF176B52),
                          fontWeight: FontWeight.w800, fontSize: 12,
                          letterSpacing: 0.6)),
                    ]),
                    const SizedBox(height: 12),
                    Text(best.storeId, style: const TextStyle(
                      fontSize: 22, fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    const Text(
                      'Los precios publicados se conservan aunque el stock sea cero o desconocido. Los precios antiguos o sin fecha se identifican; no se proyectan promociones sobre ellos.',
                      style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const Divider(height: 24),
                    const Text('Total estimado a pagar en caja',
                      style: TextStyle(color: Colors.black54, fontSize: 12)),
                    Text(_money(best.result.payableAtCheckout),
                      style: const TextStyle(fontSize: 30,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF176B52))),
                    const SizedBox(height: 5),
                    Text('Costo efectivo estimado: ${_money(best.result.effectiveTotal)}',
                      style: const TextStyle(fontWeight: FontWeight.w600)),
                    const SizedBox(height: 8),
                    if ((best.result.shelfDiscountTotal ?? 0) > 0)
                      Text('Descuentos de góndola: ${_money(best.result.shelfDiscountTotal)}',
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                    if ((best.result.financialBenefit ?? 0) > 0)
                      Text('Beneficio financiero estimado: ${_money(best.result.financialBenefit)}',
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                    if ((best.result.financialBenefit ?? 0) == 0)
                      const Text(
                        'No se aplicó un beneficio financiero verificado para los medios de pago seleccionados.',
                        style: TextStyle(color: Colors.black54, fontSize: 11, height: 1.35)),
                  ]))),
          if (best != null &&
              (best.result.stalePriceEans.isNotEmpty ||
               best.result.unknownObservationEans.isNotEmpty))
            _Notice(
              title: 'Precios publicados con vigencia por confirmar',
              body: [
                if (best.result.stalePriceEans.isNotEmpty)
                  '${best.result.stalePriceEans.length} precio(s) superan los 7 días',
                if (best.result.unknownObservationEans.isNotEmpty)
                  '${best.result.unknownObservationEans.length} precio(s) no tienen fecha de consulta',
                'Se incluyen en el subtotal por ser precios publicados, pero no se aplican promociones sobre esos datos. Actualizá la búsqueda antes de comprar.',
              ].join('. '),
              icon: Icons.schedule,
            ),
          if (alternatives.isNotEmpty) ...[
            const SizedBox(height: 20),
            const Text('Comparación por supermercado',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold)),
            const SizedBox(height: 4),
            const Text(
              'Los totales completos requieren todos los EAN; cuando faltan productos mostramos cobertura y subtotal parcial por separado.',
              style: TextStyle(color: Colors.black54, fontSize: 12)),
            const SizedBox(height: 8),
            ...alternatives.take(10).map((scenario) => Card(
              elevation: 0,
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: CircleAvatar(
                  backgroundColor: const Color(0xFFE7F1EC),
                  child: Text(scenario.storeId.substring(
                    0, scenario.storeId.length >= 2 ? 2 : 1).toUpperCase(),
                    style: const TextStyle(color: Color(0xFF176B52),
                      fontWeight: FontWeight.bold))),
                title: Text(scenario.storeId,
                  style: const TextStyle(fontWeight: FontWeight.bold)),
                subtitle: Text(
                  '${scenario.result.lines.length} de ${basket.length} productos · sin descuentos financieros aplicados',
                  style: const TextStyle(fontSize: 11)),
                trailing: Text(_money(scenario.result.payableAtCheckout),
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))))),
          ],
          if (incompleteByStore.isNotEmpty) ...[
            const SizedBox(height: 16),
            const Text('Supermercados con datos incompletos',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            const SizedBox(height: 6),
            ...incompleteByStore.values.map((scenario) => ListTile(
              dense: true,
              leading: const Icon(Icons.info_outline, color: Colors.deepOrange),
              title: Text(scenario.storeId),
              subtitle: Text(
                'Precios para ${scenario.result.lines.length} de ${basket.length} productos · faltan ${scenario.result.missingEans.length} EAN · subtotal parcial ${_money(scenario.result.partialSubtotalAfterShelfPromotions)} (no es total de compra).',
                style: const TextStyle(fontSize: 12)),
              trailing: const Text('Incompleto', style: TextStyle(
                color: Colors.deepOrange, fontWeight: FontWeight.w600)))),
          ],
          const SizedBox(height: 12),
          const _Notice(
            title: 'Sobre promociones y días de compra',
            body: 'Las promociones publicadas como texto en las fichas no se aplican automáticamente: primero hay que verificar sus productos, condiciones, vigencia y topes. Hasta conectar beneficios financieros verificados, no recomendamos un día como si existiera un descuento confirmado.',
            icon: Icons.verified_user_outlined),
        ],
      ],
    );
  }
}

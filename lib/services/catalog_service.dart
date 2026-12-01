import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'product_facets.dart';
import 'pricing_models.dart';

const _workerApiBase = String.fromEnvironment(
  'COMPARADOR_API_BASE_URL',
  defaultValue: '',
);

const _vtexStores = <_Store>[
  _Store('Jumbo', 'www.jumbo.com.ar'),
  _Store('Disco', 'www.disco.com.ar'),
  _Store('Vea', 'www.vea.com.ar'),
  _Store('Carrefour', 'www.carrefour.com.ar'),
  _Store('DIA', 'diaonline.supermercadosdia.com.ar'),
  _Store('ChangoMás', 'www.masonline.com.ar'),
];

class StoreStatus {
  const StoreStatus({
    required this.store,
    required this.ok,
    this.status,
    this.error,
  });

  final String store;
  final bool ok;
  final int? status;
  final String? error;

  factory StoreStatus.fromJson(Map<String, dynamic> json) => StoreStatus(
        store: json['store']?.toString() ?? 'Comercio',
        ok: json['ok'] == true,
        status: (json['status'] as num?)?.toInt(),
        error: json['error']?.toString(),
      );
}

class StoreOffer {
  const StoreOffer({
    required this.store,
    required this.name,
    required this.price,
    this.ean,
    this.brand,
    this.variant,
    this.listPrice,
    this.stock,
    this.image,
    this.url,
    this.priceType,
    this.branchLabel,
    this.promotions = const [],
    this.source = 'CATALOG',
    this.sourceBranchId,
    this.address,
    this.locality,
    this.province,
    this.latitude,
    this.longitude,
    this.distanceKm,
    this.sourceUpdatedToday,
    this.observedAt,
  });

  final String store;
  final String name;
  final double price;
  final String? ean;
  final String? brand;
  final String? variant;
  final double? listPrice;
  final int? stock;
  final String? image;
  final String? url;
  final String? priceType;
  final String? branchLabel;
  final List<Map<String, dynamic>> promotions;
  final String source;
  final String? sourceBranchId;
  final String? address;
  final String? locality;
  final String? province;
  final double? latitude;
  final double? longitude;
  final double? distanceKm;
  final bool? sourceUpdatedToday;
  final DateTime? observedAt;

  PromotionChannel get salesChannel => switch (priceType) {
        'online_default_channel' || 'online_branch_200' => PromotionChannel.online,
        'in_store' => PromotionChannel.inStore,
        _ => PromotionChannel.either,
      };

  Map<String, dynamic> toJson() => {
        'store': store,
        'name': name,
        'price': price,
        'ean': ean,
        'brand': brand,
        'variant': variant,
        'listPrice': listPrice,
        'stock': stock,
        'image': image,
        'url': url,
        'priceType': priceType,
        'branchLabel': branchLabel,
        'promotions': promotions,
        'source': source,
        'sourceBranchId': sourceBranchId,
        'address': address,
        'locality': locality,
        'province': province,
        'latitude': latitude,
        'longitude': longitude,
        'distanceKm': distanceKm,
        'sourceUpdatedToday': sourceUpdatedToday,
        'observedAt': observedAt?.toIso8601String(),
      };

  factory StoreOffer.fromJson(Map<String, dynamic> json) => StoreOffer(
        store: json['store']?.toString() ?? '',
        name: catalogDisplayName(json['ean']?.toString(), json['name']?.toString() ?? ''),
        price: _number(json['price']) ?? 0,
        ean: json['ean']?.toString(),
        brand: json['brand']?.toString(),
        variant: json['variant']?.toString(),
        listPrice: _vtexListPrice(json['store']?.toString() ?? '', json['listPrice']),
        stock: (json['stock'] as num?)?.toInt(),
        image: json['image']?.toString(),
        url: json['url']?.toString(),
        priceType: json['priceType']?.toString(),
        branchLabel: json['branchLabel']?.toString(),
        promotions: (json['promotions'] as List<dynamic>? ?? [])
            .whereType<Map<String, dynamic>>()
            .toList(),
        source: json['source']?.toString() ?? 'CATALOG',
        sourceBranchId: json['sourceBranchId']?.toString(),
        address: json['address']?.toString(),
        locality: json['locality']?.toString(),
        province: json['province']?.toString(),
        latitude: _number(json['latitude']),
        longitude: _number(json['longitude']),
        distanceKm: _number(json['distanceKm']),
        sourceUpdatedToday: json['sourceUpdatedToday'] as bool?,
        observedAt: DateTime.tryParse(json['observedAt']?.toString() ?? ''),
      );
}

/// Returns the lowest published catalog price. This does not assert
/// physical branch availability: the catalog stock field is online-only
/// unless a retailer provides a separately verified branch-level source.
StoreOffer? lowestPublishedPrice(Iterable<StoreOffer> offers) {
  final published = offers.where((offer) =>
      offer.price > 0 &&
      (offer.source != 'SEPA' || offer.sourceUpdatedToday == true));
  if (published.isEmpty) return null;
  return published.reduce((a, b) => a.price <= b.price ? a : b);
}

class CatalogProduct {
  const CatalogProduct({
    required this.name,
    required this.offers,
    this.ean,
    this.brand,
    this.comparableByEan = false,
  });

  final String name;
  final String? ean;
  final String? brand;
  final bool comparableByEan;
  final List<StoreOffer> offers;

  factory CatalogProduct.fromJson(Map<String, dynamic> json) {
    final offers = (json['offers'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(StoreOffer.fromJson)
        .toList();
    return CatalogProduct(
      name: json['name']?.toString() ?? 'Producto sin nombre',
      ean: json['ean']?.toString(),
      brand: json['brand']?.toString(),
      comparableByEan: json['comparableByEan'] == true,
      offers: offers,
    );
  }
}

class CatalogSearchResult {
  const CatalogSearchResult({
    required this.query,
    required this.generatedAt,
    required this.products,
    required this.stores,
  });

  final String query;
  final DateTime generatedAt;
  final List<CatalogProduct> products;
  final List<StoreStatus> stores;

  factory CatalogSearchResult.fromJson(Map<String, dynamic> json) {
    return CatalogSearchResult(
      query: json['query']?.toString() ?? '',
      generatedAt: DateTime.tryParse(json['generatedAt']?.toString() ?? '') ??
          DateTime.now(),
      products: (json['products'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(CatalogProduct.fromJson)
          .toList(),
      stores: (json['stores'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(StoreStatus.fromJson)
          .toList(),
    );
  }
}

class _Store {
  const _Store(this.name, this.domain);
  final String name;
  final String domain;
}

class _StoreSearch {
  const _StoreSearch(this.status, this.offers);
  final StoreStatus status;
  final List<StoreOffer> offers;
}

String _normalizeApiBase(String value) {
  var normalized = value.trim();
  while (normalized.endsWith('/')) {
    normalized = normalized.substring(0, normalized.length - 1);
  }
  return normalized;
}

class CatalogService {
  CatalogService({http.Client? client, String? apiBaseUrl})
      : _client = client ?? http.Client(),
        _apiBase = _normalizeApiBase(apiBaseUrl ?? _workerApiBase);

  final http.Client _client;
  final String _apiBase;

  Future<CatalogSearchResult> search(
    String rawQuery, {
    int limit = 20,
    String? catalogQuery,
    double? latitude,
    double? longitude,
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    limit = limit.clamp(1, 50).toInt();
    final query = rawQuery.trim();
    final sourceQuery = (catalogQuery ?? query).trim();
    if (query.length < 2 || sourceQuery.length < 2) {
      throw Exception('Escribí al menos dos caracteres para buscar.');
    }

    if (_apiBase.isNotEmpty) {
      // Use the server-side catalog proxy on Android and Web. Retailer APIs
      // can reject direct mobile requests even when they work server-side.
      final workerResult = await _searchThroughWorker(sourceQuery, limit, onProgress: onProgress);
      final isBarcode = sourceQuery.length >= 8 &&
          sourceQuery.length <= 14 &&
          int.tryParse(sourceQuery) != null;
      if (isBarcode) {
        final exactProducts = workerResult.products
            .where((product) => product.ean?.trim() == sourceQuery)
            .toList();
        final sepaOffers = <StoreOffer>[];
        StoreStatus? sepaStatus;
        if (latitude != null && longitude != null) {
          try {
            final sepa = await _searchSepaBranches(
              sourceQuery, latitude, longitude, limit,
            );
            sepaOffers.addAll(sepa.offers);
            sepaStatus = sepa.status;
          } catch (error) {
            sepaStatus = StoreStatus(
              store: 'SEPA · Precios Claros',
              ok: false,
              error: error.toString().replaceFirst('Exception: ', ''),
            );
          }
        }
        final enrichedProducts = exactProducts.isEmpty && sepaOffers.isNotEmpty
            ? [
                CatalogProduct(
                  name: sepaOffers.first.name,
                  ean: sourceQuery,
                  brand: sepaOffers.first.brand,
                  comparableByEan: true,
                  offers: sepaOffers,
                ),
              ]
            : exactProducts.map((product) => CatalogProduct(
                name: product.name,
                ean: product.ean,
                brand: product.brand,
                comparableByEan: product.comparableByEan,
                offers: [...product.offers, ...sepaOffers],
              )).toList();
        return CatalogSearchResult(
          query: query,
          generatedAt: workerResult.generatedAt,
          products: enrichedProducts,
          stores: [...workerResult.stores, if (sepaStatus != null) sepaStatus],
        );
      }
      final filteredProducts = workerResult.products
          .where((product) => _matchesSearchQuery(
            [
              product.name,
              product.brand ?? '',
              ...product.offers.expand((offer) => [
                offer.name,
                offer.brand ?? '',
                offer.variant ?? '',
              ]),
            ].join(' '),
            sourceQuery,
          ))
          .toList();
      return CatalogSearchResult(
        query: query,
        generatedAt: workerResult.generatedAt,
        products: filteredProducts,
        stores: workerResult.stores,
      );
    }
    if (kIsWeb) {
      throw Exception(
        'La búsqueda web necesita configurar COMPARADOR_API_BASE_URL.',
      );
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(sourceQuery);
    final vtexFuture = Future.wait(
      _vtexStores.map((store) => _searchVtex(store, sourceQuery, limit)),
    );
    final cotoFuture = isBarcode ? null : _searchCoto(sourceQuery, limit);
    final vtexResults = await vtexFuture;

    var cotoQuery = sourceQuery;
    if (isBarcode) {
      for (final result in vtexResults) {
        final match = result.offers.where((offer) => offer.ean == sourceQuery);
        if (match.isNotEmpty) {
          cotoQuery = match.first.name;
          break;
        }
      }
    }

    final cotoResult = isBarcode
        ? await _searchCoto(cotoQuery, limit)
        : await cotoFuture!;
    final results = [...vtexResults, cotoResult];
    final filteredResults = isBarcode
        ? results.map((result) => _StoreSearch(
            result.status,
            result.offers.where((offer) => offer.ean?.trim() == sourceQuery).toList(),
          )).toList()
        : results
            .map((result) => _StoreSearch(
                  result.status,
                  result.offers
                      .where((offer) => _matchesSearchQuery(
                        [offer.name, offer.brand ?? '', offer.variant ?? ''].join(' '),
                        sourceQuery,
                      ))
                      .toList(),
                ))
            .toList();
    return _groupResults(query, filteredResults);
  }

  Future<_StoreSearch> _searchSepaBranches(
    String ean,
    double latitude,
    double longitude,
    int limit,
  ) async {
    final uri = Uri.parse('$_apiBase/sepa/producto').replace(
      queryParameters: {
        'ean': ean,
        'lat': '$latitude',
        'lng': '$longitude',
        'limit': '${limit.clamp(1, 50)}',
        'offset': '0',
      },
    );
    final response = await _client.get(uri).timeout(
      const Duration(seconds: 20),
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception('Precios Claros respondió HTTP ${response.statusCode}.');
    }
    final decoded = jsonDecode(response.body) as Map<String, dynamic>;
    if (decoded['ean']?.toString() != ean) {
      throw Exception('Precios Claros no confirmó el EAN solicitado.');
    }
    final branches = (decoded['branches'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>();
    final offers = <StoreOffer>[];
    for (final branch in branches) {
      final price = _number(branch['price']);
      final channel = branch['channel']?.toString();
      if (price == null || price <= 0 || !['in_store', 'online'].contains(channel)) {
        continue;
      }
      final branchName = branch['branchName']?.toString().trim() ?? '';
      final address = branch['address']?.toString().trim() ?? '';
      final locality = branch['locality']?.toString().trim() ?? '';
      final province = branch['province']?.toString().trim() ?? '';
      final distance = _number(branch['distanceKm']);
      final updatedToday = branch['sourceUpdatedToday'] == true;
      final locationParts = [
        if (branchName.isNotEmpty) branchName,
        if (address.isNotEmpty) address,
        if (locality.isNotEmpty) locality,
        if (province.isNotEmpty) province,
        if (distance != null) '${distance.toStringAsFixed(1)} km',
      ];
      final promos = (branch['promotions'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map((promo) {
            final description = promo['description']?.toString().trim() ?? '';
            final promoPrice = _number(promo['priceWithTax']) ?? _number(promo['price']);
            if (description.isEmpty && promoPrice == null) return null;
            return <String, dynamic>{
              'text': [
                if (description.isNotEmpty) description,
                if (promoPrice != null) 'Precio promocional declarado: ARS ${promoPrice.toStringAsFixed(2)}',
                'Condiciones pendientes de verificación',
              ].join(' · '),
              'verified': false,
            };
          })
          .whereType<Map<String, dynamic>>()
          .toList();
      offers.add(StoreOffer(
        store: branch['retailer']?.toString() ?? 'Comercio',
        name: branch['productName']?.toString() ?? 'Producto',
        price: price,
        ean: ean,
        brand: branch['brand']?.toString(),
        variant: branch['presentation']?.toString(),
        priceType: channel == 'in_store' ? 'in_store' : 'online_default_channel',
        branchLabel: [
          ...locationParts,
          updatedToday ? 'Fuente actualizada hoy' : 'Fuente no actualizada hoy',
          channel == 'in_store' ? 'Stock físico no informado' : 'Stock web no informado',
        ].join(' · '),
        promotions: promos,
        source: 'SEPA',
        sourceBranchId: branch['sourceBranchId']?.toString(),
        address: address.isEmpty ? null : address,
        locality: locality.isEmpty ? null : locality,
        province: province.isEmpty ? null : province,
        latitude: _number(branch['latitude']),
        longitude: _number(branch['longitude']),
        distanceKm: distance,
        sourceUpdatedToday: updatedToday,
        observedAt: DateTime.tryParse(branch['observedAt']?.toString() ?? ''),
      ));
    }
    return _StoreSearch(
      StoreStatus(
        store: 'SEPA · Precios Claros',
        ok: true,
        status: response.statusCode,
      ),
      offers,
    );
  }

  Future<CatalogSearchResult> _searchThroughWorker(
    String query,
    int limit, {
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    final base = _apiBase;
    if (base.isEmpty) {
      throw Exception('Falta configurar el servicio de catálogos.');
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(query);
    final results = <_StoreSearch>[];
    var cotoQuery = query;

    Future<_StoreSearch> requestStore(String storeName, String storeQuery) async {
      StoreStatus? lastStatus;
      for (var attempt = 0; attempt < 3; attempt++) {
        try {
          final uri = Uri.parse('$base/search').replace(
            queryParameters: {
              'q': storeQuery,
              'store': storeName,
              'limit': '$limit',
              if (isBarcode) 'ean': query,
            },
          );
          final response = await _client.get(uri).timeout(
            const Duration(seconds: 25),
          );
          if (response.statusCode < 200 || response.statusCode >= 300) {
            lastStatus = StoreStatus(
              store: storeName,
              ok: false,
              status: response.statusCode,
              error: 'El servicio respondió HTTP ${response.statusCode}.',
            );
          } else {
            final decoded = jsonDecode(response.body) as Map<String, dynamic>;
            final statuses = (decoded['stores'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map(StoreStatus.fromJson)
                .toList();
            lastStatus = statuses.isEmpty
                ? StoreStatus(
                    store: storeName,
                    ok: false,
                    error: 'El servicio no informó el estado del supermercado.',
                  )
                : statuses.first;
            if (lastStatus.ok) {
              final products = (decoded['products'] as List<dynamic>? ?? [])
                  .whereType<Map<String, dynamic>>()
                  .map(CatalogProduct.fromJson)
                  .toList();
              final offers = products.expand((product) => product.offers).toList();
              return _StoreSearch(lastStatus, offers);
            }
          }
        } catch (error) {
          lastStatus = StoreStatus(
            store: storeName,
            ok: false,
            error: error.toString().replaceFirst('Exception: ', ''),
          );
        }
        // A malformed/blocked request (4xx other than throttling or
        // timeout) will not improve by sending it again. Retry only network
        // failures and transient upstream statuses.
        final statusCode = lastStatus.status;
        final retryableStatus = statusCode == null ||
            statusCode == 408 ||
            statusCode == 425 ||
            statusCode == 429 ||
            statusCode >= 500;
        if (!retryableStatus || attempt == 2) break;
        await Future<void>.delayed(
          Duration(milliseconds: attempt == 0 ? 400 : 900),
        );
      }
      return _StoreSearch(
        lastStatus ?? StoreStatus(
          store: storeName,
          ok: false,
          error: 'No hubo respuesta del supermercado.',
        ),
        const [],
      );
    }

    void publishProgress() {
      if (onProgress != null) {
        onProgress(_groupResults(query, List<_StoreSearch>.unmodifiable(results)));
      }
    }

    // Each request is a separate Worker invocation, so its ten-page search
    // cannot consume another supermarket's Cloudflare subrequest allowance.
    for (final store in _vtexStores) {
      final rawResult = await requestStore(store.name, query);
      final result = isBarcode
          ? _StoreSearch(rawResult.status, rawResult.offers.where((offer) => offer.ean?.trim() == query).toList())
          : rawResult;
      results.add(result);
      if (isBarcode && cotoQuery == query) {
        final match = result.offers.where((offer) => offer.ean == query);
        if (match.isNotEmpty) cotoQuery = match.first.name;
      }
      publishProgress();
    }

    final rawCotoResult = await requestStore('Coto', cotoQuery);
    final cotoResult = isBarcode
        ? _StoreSearch(rawCotoResult.status, rawCotoResult.offers.where((offer) => offer.ean?.trim() == query).toList())
        : rawCotoResult;
    results.add(cotoResult);
    publishProgress();

    return _groupResults(query, results);
  }

  Future<_StoreSearch> _searchVtex(
    _Store store,
    String query,
    int limit,
  ) async {
    try {
      final decodedProducts = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // La consulta ya incluye los criterios elegidos por el usuario. Paginamos
      // hasta agotar coincidencias o alcanzar un límite de seguridad.
      // Respetamos el tamaño de página solicitado por el servicio.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          store.domain,
          '/api/catalog_system/pub/products/search',
          {
            'ft': query,
            '_from': '$offset',
            '_to': '${offset + limit - 1}',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'user-agent': 'ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }
        final decoded = jsonDecode(response.body);
        if (decoded is! List) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo devolvió un formato inesperado.',
            ),
            const [],
          );
        }
        final pageProducts = decoded.whereType<Map<String, dynamic>>().toList();
        if (pageProducts.isEmpty) break;
        decodedProducts.addAll(pageProducts);
        if (pageProducts.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawProduct in decodedProducts) {
        final items = rawProduct['items'] as List<dynamic>? ?? [];
        for (final rawItem in items.whereType<Map<String, dynamic>>()) {
          final sellers = rawItem['sellers'] as List<dynamic>? ?? [];
          final candidates = <Map<String, dynamic>>[];
          for (final rawSeller in sellers.whereType<Map<String, dynamic>>()) {
            final offer = rawSeller['commertialOffer'] ??
                rawSeller['commercialOffer'];
            if (offer is Map<String, dynamic>) {
              final quantity = offer['AvailableQuantity'] ??
                  offer['availableQuantity'];
              final explicitlyUnavailable = offer['IsAvailable'] == false ||
                  offer['isAvailable'] == false;
              final hasStock = quantity == null ||
                  (quantity is num && quantity > 0);
              if (!explicitlyUnavailable &&
                  hasStock &&
                  _number(offer['Price'] ?? offer['price']) != null) {
                candidates.add(offer);
              }
            }
          }
          if (candidates.isEmpty) continue;
          candidates.sort((a, b) =>
              (_number(a['Price'] ?? a['price']) ?? double.infinity)
                  .compareTo(
                _number(b['Price'] ?? b['price']) ?? double.infinity,
              ));
          final offer = candidates.first;
          final images = rawItem['images'] as List<dynamic>? ?? [];
          final image = images.isNotEmpty &&
                  images.first is Map<String, dynamic>
              ? (images.first as Map<String, dynamic>)['imageUrl']?.toString()
              : null;
          final link = rawProduct['link']?.toString();
          final productUrl = link == null
              ? null
              : Uri.parse('https://${store.domain}').resolve(link).toString();

          offers.add(StoreOffer(
            store: store.name,
            name: catalogDisplayName(
              rawItem['ean']?.toString(),
              rawProduct['productName']?.toString() ??
                  rawItem['name']?.toString() ?? 'Producto sin nombre',
            ),
            brand: rawProduct['brand']?.toString(),
            variant: rawItem['name']?.toString(),
            ean: rawItem['ean']?.toString(),
            price: _number(offer['Price'] ?? offer['price'])!,
            // Live catalog samples show ListPrice at a different scale (100x
            // Price) for Jumbo, Disco and Vea. Keep it hidden; do not guess.
            listPrice: _vtexListPrice(
              store.name, offer['ListPrice'] ?? offer['listPrice'],
            ),
            stock: (offer['AvailableQuantity'] ??
                    offer['availableQuantity']) is num
                ? ((offer['AvailableQuantity'] ??
                        offer['availableQuantity']) as num)
                    .toInt()
                : null,
            image: image,
            url: productUrl,
            priceType: 'online_default_channel',
            promotions: (offer['Teasers'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map((teaser) => {
                      'text': teaser['name']?.toString() ??
                          teaser['teaserName']?.toString() ??
                          'Promoción publicada por el supermercado',
                    })
                .toList(),
          ));
        }
      }
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: true,
          status: lastStatus,
        ),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: false,
          error: error.toString(),
        ),
        const [],
      );
    }
  }

  Future<_StoreSearch> _searchCoto(String query, int limit) async {
    try {
      final allRecords = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // Coto utiliza paginación Endeca (No + Nrpp). La búsqueda específica
      // permite ampliar la cobertura sin descargar catálogos genéricos.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          'www.cotodigital.com.ar',
          '/sitios/cdigi/categoria',
          {
            '_dyncharset': 'utf8',
            'Dy': '1',
            'No': '$offset',
            'Nrpp': '$limit',
            'Ntt': query,
            'idSucursal': '200',
            'format': 'json',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'referer': 'https://www.cotodigital.com.ar/',
            'user-agent': 'Mozilla/5.0 ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: 'Coto',
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }

        final decoded = jsonDecode(response.body) as Map<String, dynamic>;
        final contents = decoded['contents'] as List<dynamic>? ?? [];
        final main = contents.isNotEmpty && contents.first is Map<String, dynamic>
            ? (contents.first as Map<String, dynamic>)['Main'] as List<dynamic>? ?? []
            : [];
        final pageRecords = main.length > 2 && main[2] is Map<String, dynamic>
            ? ((main[2] as Map<String, dynamic>)['contents'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .expand((item) => (item['records'] as List<dynamic>? ?? []))
                .whereType<Map<String, dynamic>>()
                .toList()
            : <Map<String, dynamic>>[];

        if (pageRecords.isEmpty) break;
        allRecords.addAll(pageRecords);
        if (pageRecords.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawRecord in allRecords) {
        final recordRows = rawRecord['records'] as List<dynamic>? ?? [];
        if (recordRows.isEmpty || recordRows.first is! Map<String, dynamic>) {
          continue;
        }
        final record = recordRows.first as Map<String, dynamic>;
        final attributes =
            record['attributes'] as Map<String, dynamic>? ?? {};
        String? value(String key) {
          final values = attributes[key] as List<dynamic>? ?? [];
          return values.isEmpty ? null : values.first?.toString();
        }

        final price = _parseLocalizedPrice(value('sku.activePrice'));
        if (price == null) continue;
        final state = record['detailsAction'] is Map<String, dynamic>
            ? (record['detailsAction'] as Map<String, dynamic>)['recordState']
                ?.toString()
            : null;
        final productUrl = state == null
            ? null
            : 'https://www.cotodigital.com.ar/sitios/cdigi/productos${state.split('?').first}';
        final promotions = <Map<String, dynamic>>[];
        try {
          final rawPromotions = value('product.dtoDescuentos');
          if (rawPromotions != null) {
            final decodedPromotions = jsonDecode(rawPromotions) as List<dynamic>;
            for (final promotion in decodedPromotions.whereType<Map<String, dynamic>>()) {
              promotions.add({
                'text': promotion['textoDescuento'],
                'price': _parseLocalizedPrice(
                  promotion['precioDescuento']?.toString().replaceAll('c/u', ''),
                ),
                'restriction': (promotion['imagenDescuento']?.toString() ?? '')
                        .contains('comunidad')
                    ? 'Exclusivo Comunidad Coto'
                    : null,
              });
            }
          }
        } catch (_) {
          // Keep the regular price when promotional metadata is malformed.
        }

        offers.add(StoreOffer(
          store: 'Coto',
          name: value('sku.displayName') ?? 'Producto sin nombre',
          brand: value('product.brand') ?? value('product.brandName'),
          ean: value('product.eanPrincipal'),
          price: price,
          listPrice: _parseLocalizedPrice(value('sku.listPrice')),
          image: value('product.largeImage.url'),
          url: productUrl,
          priceType: 'online_branch_200',
          branchLabel: 'Sucursal de referencia 200',
          promotions: promotions,
        ));
      }

      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: true, status: lastStatus),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: false, error: error.toString()),
        const [],
      );
    }
  }

  CatalogSearchResult _groupResults(
    String query,
    List<_StoreSearch> results,
  ) {
    final grouped = <String, List<StoreOffer>>{};
    for (final offer in results.expand((result) => result.offers)) {
      final key = offer.ean != null && offer.ean!.isNotEmpty
          ? 'ean:${offer.ean}'
          : 'unique:${offer.store}:${offer.name}';
      grouped.putIfAbsent(key, () => []).add(offer);
    }

    final products = grouped.values.map((offers) {
      // Keep at most one current offer per supermarket for an exact EAN.
      final byStore = <String, StoreOffer>{};
      for (final offer in offers) {
        final previous = byStore[offer.store];
        if (previous == null || offer.price < previous.price) {
          byStore[offer.store] = offer;
        }
      }
      final uniqueOffers = byStore.values.toList()
        ..sort((a, b) => a.price.compareTo(b.price));
      final first = uniqueOffers.first;
      return CatalogProduct(
        name: first.name,
        ean: first.ean,
        brand: first.brand,
        comparableByEan: first.ean != null && first.ean!.isNotEmpty,
        offers: uniqueOffers,
      );
    }).toList()
      ..sort((a, b) => a.offers.first.price.compareTo(b.offers.first.price));

    return CatalogSearchResult(
      query: query,
      generatedAt: DateTime.now(),
      products: products,
      stores: results.map((result) => result.status).toList(),
    );
  }

  void close() => _client.close();
}

String catalogDisplayName(String? ean, String sourceName) {
  if (ean == '7790742335401' &&
      sourceName.toLowerCase().contains('descremada')) {
    return sourceName.replaceAll(RegExp(r'\b21\s*lt\b', caseSensitive: false), '1 lt');
  }
  return sourceName;
}

String _normalizeSearchText(String value) {
  return value
      .toLowerCase()
      .replaceAll('á', 'a')
      .replaceAll('é', 'e')
      .replaceAll('í', 'i')
      .replaceAll('ó', 'o')
      .replaceAll('ú', 'u')
      .replaceAll('ü', 'u')
      .replaceAll(RegExp(r'[^a-z0-9ñ]+'), ' ')
      .trim();
}

bool _matchesSearchQuery(String productName, String query) {
  const ignoredTerms = {
    'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los',
    'para', 'por', 'un', 'una', 'unos', 'unas', 'y',
    'g', 'gr', 'gramo', 'gramos', 'kg', 'kilo', 'kilos', 'ml', 'cc',
    'l', 'lt', 'lts', 'litro', 'litros', 'unidad', 'unidades',
  };
  final normalizedName = _normalizeSearchText(productName);
  final terms = _normalizeSearchText(query)
      .split(' ')
      .where((term) => term.isNotEmpty && !ignoredTerms.contains(term))
      .toList();
  if (normalizedName.isEmpty || terms.isEmpty) return false;
  final productTerms = normalizedName.split(' ');
  final isSoftDrinkCategory = terms.length == 1 &&
      terms.first == 'gaseosa' &&
      ProductFacets.isCategoryProduct('Gaseosas', productName);
  if (!terms.every(productTerms.contains) && !isSoftDrinkCategory) return false;
  if (terms.length == 1 &&
      ['leche', 'cafe', 'manteca'].contains(terms.first)) {
    final category = terms.first == 'cafe'
        ? 'Café'
        : terms.first == 'leche'
            ? 'Leche'
            : 'Manteca';
    if (!ProductFacets.isCategoryProduct(category, productName)) return false;
  }
  if (terms.length == 1 &&
      terms.first == 'leche' &&
      productTerms.length >= 2 &&
      productTerms[0] == 'dulce' &&
      productTerms[1] == 'de') {
    return false;
  }
  return true;
}

double? _vtexListPrice(String storeName, dynamic value) {
  if (const {'Jumbo', 'Disco', 'Vea'}.contains(storeName)) return null;
  return _number(value);
}

double? _number(dynamic value) {
  if (value is num) return value.toDouble() > 0 ? value.toDouble() : null;
  return _parseLocalizedPrice(value?.toString());
}

double? _parseLocalizedPrice(String? value) {
  if (value == null) return null;
  var raw = value.trim().replaceAll(RegExp(r'[^0-9,.-]'), '');
  if (raw.contains(',') && raw.contains('.')) {
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      raw = raw.replaceAll('.', '').replaceFirst(',', '.');
    } else {
      raw = raw.replaceAll(',', '');
    }
  } else if (raw.contains(',')) {
    if (RegExp(r'^\d{1,3}(,\d{3})+$').hasMatch(raw)) {
      raw = raw.replaceAll(',', '');
    } else {
      raw = raw.replaceFirst(',', '.');
    }
  } else if (RegExp(r'^\d{1,3}(\.\d{3})+$').hasMatch(raw)) {
    raw = raw.replaceAll('.', '');
  }
  final parsed = double.tryParse(raw);
  return parsed != null && parsed > 0 ? parsed : null;
}
), '');

  final http.Client _client;
  final String _apiBase;

  Future<CatalogSearchResult> search(
    String rawQuery, {
    int limit = 20,
    String? catalogQuery,
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    limit = limit.clamp(1, 50).toInt();
    final query = rawQuery.trim();
    final sourceQuery = (catalogQuery ?? query).trim();
    if (query.length < 2 || sourceQuery.length < 2) {
      throw Exception('Escribí al menos dos caracteres para buscar.');
    }

    if (_workerApiBase.trim().isNotEmpty) {
      // Use the server-side catalog proxy on Android and Web. Retailer APIs
      // can reject direct mobile requests even when they work server-side.
      final workerResult = await _searchThroughWorker(sourceQuery, limit, onProgress: onProgress);
      if (RegExp(r'^\d{8,14}$').hasMatch(sourceQuery)) {
        return CatalogSearchResult(
          query: query,
          generatedAt: workerResult.generatedAt,
          products: workerResult.products.where((product) => product.ean?.trim() == sourceQuery).toList(),
          stores: workerResult.stores,
        );
      }
      final filteredProducts = workerResult.products
          .where((product) => _matchesSearchQuery(
            [
              product.name,
              product.brand ?? '',
              ...product.offers.expand((offer) => [
                offer.name,
                offer.brand ?? '',
                offer.variant ?? '',
              ]),
            ].join(' '),
            sourceQuery,
          ))
          .toList();
      return CatalogSearchResult(
        query: query,
        generatedAt: workerResult.generatedAt,
        products: filteredProducts,
        stores: workerResult.stores,
      );
    }
    if (kIsWeb) {
      throw Exception(
        'La búsqueda web necesita configurar COMPARADOR_API_BASE_URL.',
      );
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(sourceQuery);
    final vtexFuture = Future.wait(
      _vtexStores.map((store) => _searchVtex(store, sourceQuery, limit)),
    );
    final cotoFuture = isBarcode ? null : _searchCoto(sourceQuery, limit);
    final vtexResults = await vtexFuture;

    var cotoQuery = sourceQuery;
    if (isBarcode) {
      for (final result in vtexResults) {
        final match = result.offers.where((offer) => offer.ean == sourceQuery);
        if (match.isNotEmpty) {
          cotoQuery = match.first.name;
          break;
        }
      }
    }

    final cotoResult = isBarcode
        ? await _searchCoto(cotoQuery, limit)
        : await cotoFuture!;
    final results = [...vtexResults, cotoResult];
    final filteredResults = isBarcode
        ? results.map((result) => _StoreSearch(
            result.status,
            result.offers.where((offer) => offer.ean?.trim() == sourceQuery).toList(),
          )).toList()
        : results
            .map((result) => _StoreSearch(
                  result.status,
                  result.offers
                      .where((offer) => _matchesSearchQuery(
                        [offer.name, offer.brand ?? '', offer.variant ?? ''].join(' '),
                        sourceQuery,
                      ))
                      .toList(),
                ))
            .toList();
    return _groupResults(query, filteredResults);
  }

  Future<CatalogSearchResult> _searchThroughWorker(
    String query,
    int limit, {
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    final base = _workerApiBase.trim().replaceFirst(RegExp(r'/+$'), '');
    if (base.isEmpty) {
      throw Exception('Falta configurar el servicio de catálogos.');
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(query);
    final results = <_StoreSearch>[];
    var cotoQuery = query;

    Future<_StoreSearch> requestStore(String storeName, String storeQuery) async {
      StoreStatus? lastStatus;
      for (var attempt = 0; attempt < 3; attempt++) {
        try {
          final uri = Uri.parse('$base/search').replace(
            queryParameters: {
              'q': storeQuery,
              'store': storeName,
              'limit': '$limit',
              if (isBarcode) 'ean': query,
            },
          );
          final response = await _client.get(uri).timeout(
            const Duration(seconds: 25),
          );
          if (response.statusCode < 200 || response.statusCode >= 300) {
            lastStatus = StoreStatus(
              store: storeName,
              ok: false,
              status: response.statusCode,
              error: 'El servicio respondió HTTP ${response.statusCode}.',
            );
          } else {
            final decoded = jsonDecode(response.body) as Map<String, dynamic>;
            final statuses = (decoded['stores'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map(StoreStatus.fromJson)
                .toList();
            lastStatus = statuses.isEmpty
                ? StoreStatus(
                    store: storeName,
                    ok: false,
                    error: 'El servicio no informó el estado del supermercado.',
                  )
                : statuses.first;
            if (lastStatus.ok) {
              final products = (decoded['products'] as List<dynamic>? ?? [])
                  .whereType<Map<String, dynamic>>()
                  .map(CatalogProduct.fromJson)
                  .toList();
              final offers = products.expand((product) => product.offers).toList();
              return _StoreSearch(lastStatus, offers);
            }
          }
        } catch (error) {
          lastStatus = StoreStatus(
            store: storeName,
            ok: false,
            error: error.toString().replaceFirst('Exception: ', ''),
          );
        }
        // A malformed/blocked request (4xx other than throttling or
        // timeout) will not improve by sending it again. Retry only network
        // failures and transient upstream statuses.
        final statusCode = lastStatus.status;
        final retryableStatus = statusCode == null ||
            statusCode == 408 ||
            statusCode == 425 ||
            statusCode == 429 ||
            statusCode >= 500;
        if (!retryableStatus || attempt == 2) break;
        await Future<void>.delayed(
          Duration(milliseconds: attempt == 0 ? 400 : 900),
        );
      }
      return _StoreSearch(
        lastStatus ?? StoreStatus(
          store: storeName,
          ok: false,
          error: 'No hubo respuesta del supermercado.',
        ),
        const [],
      );
    }

    void publishProgress() {
      if (onProgress != null) {
        onProgress(_groupResults(query, List<_StoreSearch>.unmodifiable(results)));
      }
    }

    // Each request is a separate Worker invocation, so its ten-page search
    // cannot consume another supermarket's Cloudflare subrequest allowance.
    for (final store in _vtexStores) {
      final rawResult = await requestStore(store.name, query);
      final result = isBarcode
          ? _StoreSearch(rawResult.status, rawResult.offers.where((offer) => offer.ean?.trim() == query).toList())
          : rawResult;
      results.add(result);
      if (isBarcode && cotoQuery == query) {
        final match = result.offers.where((offer) => offer.ean == query);
        if (match.isNotEmpty) cotoQuery = match.first.name;
      }
      publishProgress();
    }

    final rawCotoResult = await requestStore('Coto', cotoQuery);
    final cotoResult = isBarcode
        ? _StoreSearch(rawCotoResult.status, rawCotoResult.offers.where((offer) => offer.ean?.trim() == query).toList())
        : rawCotoResult;
    results.add(cotoResult);
    publishProgress();

    return _groupResults(query, results);
  }

  Future<_StoreSearch> _searchVtex(
    _Store store,
    String query,
    int limit,
  ) async {
    try {
      final decodedProducts = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // La consulta ya incluye los criterios elegidos por el usuario. Paginamos
      // hasta agotar coincidencias o alcanzar un límite de seguridad.
      // Respetamos el tamaño de página solicitado por el servicio.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          store.domain,
          '/api/catalog_system/pub/products/search',
          {
            'ft': query,
            '_from': '$offset',
            '_to': '${offset + limit - 1}',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'user-agent': 'ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }
        final decoded = jsonDecode(response.body);
        if (decoded is! List) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo devolvió un formato inesperado.',
            ),
            const [],
          );
        }
        final pageProducts = decoded.whereType<Map<String, dynamic>>().toList();
        if (pageProducts.isEmpty) break;
        decodedProducts.addAll(pageProducts);
        if (pageProducts.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawProduct in decodedProducts) {
        final items = rawProduct['items'] as List<dynamic>? ?? [];
        for (final rawItem in items.whereType<Map<String, dynamic>>()) {
          final sellers = rawItem['sellers'] as List<dynamic>? ?? [];
          final candidates = <Map<String, dynamic>>[];
          for (final rawSeller in sellers.whereType<Map<String, dynamic>>()) {
            final offer = rawSeller['commertialOffer'] ??
                rawSeller['commercialOffer'];
            if (offer is Map<String, dynamic>) {
              final quantity = offer['AvailableQuantity'] ??
                  offer['availableQuantity'];
              final explicitlyUnavailable = offer['IsAvailable'] == false ||
                  offer['isAvailable'] == false;
              final hasStock = quantity == null ||
                  (quantity is num && quantity > 0);
              if (!explicitlyUnavailable &&
                  hasStock &&
                  _number(offer['Price'] ?? offer['price']) != null) {
                candidates.add(offer);
              }
            }
          }
          if (candidates.isEmpty) continue;
          candidates.sort((a, b) =>
              (_number(a['Price'] ?? a['price']) ?? double.infinity)
                  .compareTo(
                _number(b['Price'] ?? b['price']) ?? double.infinity,
              ));
          final offer = candidates.first;
          final images = rawItem['images'] as List<dynamic>? ?? [];
          final image = images.isNotEmpty &&
                  images.first is Map<String, dynamic>
              ? (images.first as Map<String, dynamic>)['imageUrl']?.toString()
              : null;
          final link = rawProduct['link']?.toString();
          final productUrl = link == null
              ? null
              : Uri.parse('https://${store.domain}').resolve(link).toString();

          offers.add(StoreOffer(
            store: store.name,
            name: catalogDisplayName(
              rawItem['ean']?.toString(),
              rawProduct['productName']?.toString() ??
                  rawItem['name']?.toString() ?? 'Producto sin nombre',
            ),
            brand: rawProduct['brand']?.toString(),
            variant: rawItem['name']?.toString(),
            ean: rawItem['ean']?.toString(),
            price: _number(offer['Price'] ?? offer['price'])!,
            // Live catalog samples show ListPrice at a different scale (100x
            // Price) for Jumbo, Disco and Vea. Keep it hidden; do not guess.
            listPrice: _vtexListPrice(
              store.name, offer['ListPrice'] ?? offer['listPrice'],
            ),
            stock: (offer['AvailableQuantity'] ??
                    offer['availableQuantity']) is num
                ? ((offer['AvailableQuantity'] ??
                        offer['availableQuantity']) as num)
                    .toInt()
                : null,
            image: image,
            url: productUrl,
            priceType: 'online_default_channel',
            promotions: (offer['Teasers'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map((teaser) => {
                      'text': teaser['name']?.toString() ??
                          teaser['teaserName']?.toString() ??
                          'Promoción publicada por el supermercado',
                    })
                .toList(),
          ));
        }
      }
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: true,
          status: lastStatus,
        ),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: false,
          error: error.toString(),
        ),
        const [],
      );
    }
  }

  Future<_StoreSearch> _searchCoto(String query, int limit) async {
    try {
      final allRecords = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // Coto utiliza paginación Endeca (No + Nrpp). La búsqueda específica
      // permite ampliar la cobertura sin descargar catálogos genéricos.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          'www.cotodigital.com.ar',
          '/sitios/cdigi/categoria',
          {
            '_dyncharset': 'utf8',
            'Dy': '1',
            'No': '$offset',
            'Nrpp': '$limit',
            'Ntt': query,
            'idSucursal': '200',
            'format': 'json',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'referer': 'https://www.cotodigital.com.ar/',
            'user-agent': 'Mozilla/5.0 ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: 'Coto',
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }

        final decoded = jsonDecode(response.body) as Map<String, dynamic>;
        final contents = decoded['contents'] as List<dynamic>? ?? [];
        final main = contents.isNotEmpty && contents.first is Map<String, dynamic>
            ? (contents.first as Map<String, dynamic>)['Main'] as List<dynamic>? ?? []
            : [];
        final pageRecords = main.length > 2 && main[2] is Map<String, dynamic>
            ? ((main[2] as Map<String, dynamic>)['contents'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .expand((item) => (item['records'] as List<dynamic>? ?? []))
                .whereType<Map<String, dynamic>>()
                .toList()
            : <Map<String, dynamic>>[];

        if (pageRecords.isEmpty) break;
        allRecords.addAll(pageRecords);
        if (pageRecords.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawRecord in allRecords) {
        final recordRows = rawRecord['records'] as List<dynamic>? ?? [];
        if (recordRows.isEmpty || recordRows.first is! Map<String, dynamic>) {
          continue;
        }
        final record = recordRows.first as Map<String, dynamic>;
        final attributes =
            record['attributes'] as Map<String, dynamic>? ?? {};
        String? value(String key) {
          final values = attributes[key] as List<dynamic>? ?? [];
          return values.isEmpty ? null : values.first?.toString();
        }

        final price = _parseLocalizedPrice(value('sku.activePrice'));
        if (price == null) continue;
        final state = record['detailsAction'] is Map<String, dynamic>
            ? (record['detailsAction'] as Map<String, dynamic>)['recordState']
                ?.toString()
            : null;
        final productUrl = state == null
            ? null
            : 'https://www.cotodigital.com.ar/sitios/cdigi/productos${state.split('?').first}';
        final promotions = <Map<String, dynamic>>[];
        try {
          final rawPromotions = value('product.dtoDescuentos');
          if (rawPromotions != null) {
            final decodedPromotions = jsonDecode(rawPromotions) as List<dynamic>;
            for (final promotion in decodedPromotions.whereType<Map<String, dynamic>>()) {
              promotions.add({
                'text': promotion['textoDescuento'],
                'price': _parseLocalizedPrice(
                  promotion['precioDescuento']?.toString().replaceAll('c/u', ''),
                ),
                'restriction': (promotion['imagenDescuento']?.toString() ?? '')
                        .contains('comunidad')
                    ? 'Exclusivo Comunidad Coto'
                    : null,
              });
            }
          }
        } catch (_) {
          // Keep the regular price when promotional metadata is malformed.
        }

        offers.add(StoreOffer(
          store: 'Coto',
          name: value('sku.displayName') ?? 'Producto sin nombre',
          brand: value('product.brand') ?? value('product.brandName'),
          ean: value('product.eanPrincipal'),
          price: price,
          listPrice: _parseLocalizedPrice(value('sku.listPrice')),
          image: value('product.largeImage.url'),
          url: productUrl,
          priceType: 'online_branch_200',
          branchLabel: 'Sucursal de referencia 200',
          promotions: promotions,
        ));
      }

      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: true, status: lastStatus),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: false, error: error.toString()),
        const [],
      );
    }
  }

  CatalogSearchResult _groupResults(
    String query,
    List<_StoreSearch> results,
  ) {
    final grouped = <String, List<StoreOffer>>{};
    for (final offer in results.expand((result) => result.offers)) {
      final key = offer.ean != null && offer.ean!.isNotEmpty
          ? 'ean:${offer.ean}'
          : 'unique:${offer.store}:${offer.name}';
      grouped.putIfAbsent(key, () => []).add(offer);
    }

    final products = grouped.values.map((offers) {
      // Keep at most one current offer per supermarket for an exact EAN.
      final byStore = <String, StoreOffer>{};
      for (final offer in offers) {
        final previous = byStore[offer.store];
        if (previous == null || offer.price < previous.price) {
          byStore[offer.store] = offer;
        }
      }
      final uniqueOffers = byStore.values.toList()
        ..sort((a, b) => a.price.compareTo(b.price));
      final first = uniqueOffers.first;
      return CatalogProduct(
        name: first.name,
        ean: first.ean,
        brand: first.brand,
        comparableByEan: first.ean != null && first.ean!.isNotEmpty,
        offers: uniqueOffers,
      );
    }).toList()
      ..sort((a, b) => a.offers.first.price.compareTo(b.offers.first.price));

    return CatalogSearchResult(
      query: query,
      generatedAt: DateTime.now(),
      products: products,
      stores: results.map((result) => result.status).toList(),
    );
  }

  void close() => _client.close();
}

String catalogDisplayName(String? ean, String sourceName) {
  if (ean == '7790742335401' &&
      sourceName.toLowerCase().contains('descremada')) {
    return sourceName.replaceAll(RegExp(r'\b21\s*lt\b', caseSensitive: false), '1 lt');
  }
  return sourceName;
}

String _normalizeSearchText(String value) {
  return value
      .toLowerCase()
      .replaceAll('á', 'a')
      .replaceAll('é', 'e')
      .replaceAll('í', 'i')
      .replaceAll('ó', 'o')
      .replaceAll('ú', 'u')
      .replaceAll('ü', 'u')
      .replaceAll(RegExp(r'[^a-z0-9ñ]+'), ' ')
      .trim();
}

bool _matchesSearchQuery(String productName, String query) {
  const ignoredTerms = {
    'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los',
    'para', 'por', 'un', 'una', 'unos', 'unas', 'y',
    'g', 'gr', 'gramo', 'gramos', 'kg', 'kilo', 'kilos', 'ml', 'cc',
    'l', 'lt', 'lts', 'litro', 'litros', 'unidad', 'unidades',
  };
  final normalizedName = _normalizeSearchText(productName);
  final terms = _normalizeSearchText(query)
      .split(' ')
      .where((term) => term.isNotEmpty && !ignoredTerms.contains(term))
      .toList();
  if (normalizedName.isEmpty || terms.isEmpty) return false;
  final productTerms = normalizedName.split(' ');
  final isSoftDrinkCategory = terms.length == 1 &&
      terms.first == 'gaseosa' &&
      ProductFacets.isCategoryProduct('Gaseosas', productName);
  if (!terms.every(productTerms.contains) && !isSoftDrinkCategory) return false;
  if (terms.length == 1 &&
      ['leche', 'cafe', 'manteca'].contains(terms.first)) {
    final category = terms.first == 'cafe'
        ? 'Café'
        : terms.first == 'leche'
            ? 'Leche'
            : 'Manteca';
    if (!ProductFacets.isCategoryProduct(category, productName)) return false;
  }
  if (terms.length == 1 &&
      terms.first == 'leche' &&
      productTerms.length >= 2 &&
      productTerms[0] == 'dulce' &&
      productTerms[1] == 'de') {
    return false;
  }
  return true;
}

double? _vtexListPrice(String storeName, dynamic value) {
  if (const {'Jumbo', 'Disco', 'Vea'}.contains(storeName)) return null;
  return _number(value);
}

double? _number(dynamic value) {
  if (value is num) return value.toDouble() > 0 ? value.toDouble() : null;
  return _parseLocalizedPrice(value?.toString());
}

double? _parseLocalizedPrice(String? value) {
  if (value == null) return null;
  var raw = value.trim().replaceAll(RegExp(r'[^0-9,.-]'), '');
  if (raw.contains(',') && raw.contains('.')) {
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      raw = raw.replaceAll('.', '').replaceFirst(',', '.');
    } else {
      raw = raw.replaceAll(',', '');
    }
  } else if (raw.contains(',')) {
    if (RegExp(r'^\d{1,3}(,\d{3})+$').hasMatch(raw)) {
      raw = raw.replaceAll(',', '');
    } else {
      raw = raw.replaceFirst(',', '.');
    }
  } else if (RegExp(r'^\d{1,3}(\.\d{3})+$').hasMatch(raw)) {
    raw = raw.replaceAll('.', '');
  }
  final parsed = double.tryParse(raw);
  return parsed != null && parsed > 0 ? parsed : null;
}
).hasMatch(sourceQuery)) {
        final exactProducts = workerResult.products
            .where((product) => product.ean?.trim() == sourceQuery)
            .toList();
        final sepaOffers = <StoreOffer>[];
        StoreStatus? sepaStatus;
        if (latitude != null && longitude != null) {
          try {
            final sepa = await _searchSepaBranches(
              sourceQuery, latitude, longitude, limit,
            );
            sepaOffers.addAll(sepa.offers);
            sepaStatus = sepa.status;
          } catch (error) {
            sepaStatus = StoreStatus(
              store: 'SEPA · Precios Claros',
              ok: false,
              error: error.toString().replaceFirst('Exception: ', ''),
            );
          }
        }
        final enrichedProducts = exactProducts.isEmpty && sepaOffers.isNotEmpty
            ? [
                CatalogProduct(
                  name: sepaOffers.first.name,
                  ean: sourceQuery,
                  brand: sepaOffers.first.brand,
                  comparableByEan: true,
                  offers: sepaOffers,
                ),
              ]
            : exactProducts.map((product) => CatalogProduct(
                name: product.name,
                ean: product.ean,
                brand: product.brand,
                comparableByEan: product.comparableByEan,
                offers: [...product.offers, ...sepaOffers],
              )).toList();
        return CatalogSearchResult(
          query: query,
          generatedAt: workerResult.generatedAt,
          products: enrichedProducts,
          stores: [...workerResult.stores, if (sepaStatus != null) sepaStatus],
        );
      }
      final filteredProducts = workerResult.products
          .where((product) => _matchesSearchQuery(
            [
              product.name,
              product.brand ?? '',
              ...product.offers.expand((offer) => [
                offer.name,
                offer.brand ?? '',
                offer.variant ?? '',
              ]),
            ].join(' '),
            sourceQuery,
          ))
          .toList();
      return CatalogSearchResult(
        query: query,
        generatedAt: workerResult.generatedAt,
        products: filteredProducts,
        stores: workerResult.stores,
      );
    }
    if (kIsWeb) {
      throw Exception(
        'La búsqueda web necesita configurar COMPARADOR_API_BASE_URL.',
      );
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(sourceQuery);
    final vtexFuture = Future.wait(
      _vtexStores.map((store) => _searchVtex(store, sourceQuery, limit)),
    );
    final cotoFuture = isBarcode ? null : _searchCoto(sourceQuery, limit);
    final vtexResults = await vtexFuture;

    var cotoQuery = sourceQuery;
    if (isBarcode) {
      for (final result in vtexResults) {
        final match = result.offers.where((offer) => offer.ean == sourceQuery);
        if (match.isNotEmpty) {
          cotoQuery = match.first.name;
          break;
        }
      }
    }

    final cotoResult = isBarcode
        ? await _searchCoto(cotoQuery, limit)
        : await cotoFuture!;
    final results = [...vtexResults, cotoResult];
    final filteredResults = isBarcode
        ? results.map((result) => _StoreSearch(
            result.status,
            result.offers.where((offer) => offer.ean?.trim() == sourceQuery).toList(),
          )).toList()
        : results
            .map((result) => _StoreSearch(
                  result.status,
                  result.offers
                      .where((offer) => _matchesSearchQuery(
                        [offer.name, offer.brand ?? '', offer.variant ?? ''].join(' '),
                        sourceQuery,
                      ))
                      .toList(),
                ))
            .toList();
    return _groupResults(query, filteredResults);
  }

  Future<CatalogSearchResult> _searchThroughWorker(
    String query,
    int limit, {
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    final base = _workerApiBase.trim().replaceFirst(RegExp(r'/+$'), '');
    if (base.isEmpty) {
      throw Exception('Falta configurar el servicio de catálogos.');
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(query);
    final results = <_StoreSearch>[];
    var cotoQuery = query;

    Future<_StoreSearch> requestStore(String storeName, String storeQuery) async {
      StoreStatus? lastStatus;
      for (var attempt = 0; attempt < 3; attempt++) {
        try {
          final uri = Uri.parse('$base/search').replace(
            queryParameters: {
              'q': storeQuery,
              'store': storeName,
              'limit': '$limit',
              if (isBarcode) 'ean': query,
            },
          );
          final response = await _client.get(uri).timeout(
            const Duration(seconds: 25),
          );
          if (response.statusCode < 200 || response.statusCode >= 300) {
            lastStatus = StoreStatus(
              store: storeName,
              ok: false,
              status: response.statusCode,
              error: 'El servicio respondió HTTP ${response.statusCode}.',
            );
          } else {
            final decoded = jsonDecode(response.body) as Map<String, dynamic>;
            final statuses = (decoded['stores'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map(StoreStatus.fromJson)
                .toList();
            lastStatus = statuses.isEmpty
                ? StoreStatus(
                    store: storeName,
                    ok: false,
                    error: 'El servicio no informó el estado del supermercado.',
                  )
                : statuses.first;
            if (lastStatus.ok) {
              final products = (decoded['products'] as List<dynamic>? ?? [])
                  .whereType<Map<String, dynamic>>()
                  .map(CatalogProduct.fromJson)
                  .toList();
              final offers = products.expand((product) => product.offers).toList();
              return _StoreSearch(lastStatus, offers);
            }
          }
        } catch (error) {
          lastStatus = StoreStatus(
            store: storeName,
            ok: false,
            error: error.toString().replaceFirst('Exception: ', ''),
          );
        }
        // A malformed/blocked request (4xx other than throttling or
        // timeout) will not improve by sending it again. Retry only network
        // failures and transient upstream statuses.
        final statusCode = lastStatus.status;
        final retryableStatus = statusCode == null ||
            statusCode == 408 ||
            statusCode == 425 ||
            statusCode == 429 ||
            statusCode >= 500;
        if (!retryableStatus || attempt == 2) break;
        await Future<void>.delayed(
          Duration(milliseconds: attempt == 0 ? 400 : 900),
        );
      }
      return _StoreSearch(
        lastStatus ?? StoreStatus(
          store: storeName,
          ok: false,
          error: 'No hubo respuesta del supermercado.',
        ),
        const [],
      );
    }

    void publishProgress() {
      if (onProgress != null) {
        onProgress(_groupResults(query, List<_StoreSearch>.unmodifiable(results)));
      }
    }

    // Each request is a separate Worker invocation, so its ten-page search
    // cannot consume another supermarket's Cloudflare subrequest allowance.
    for (final store in _vtexStores) {
      final rawResult = await requestStore(store.name, query);
      final result = isBarcode
          ? _StoreSearch(rawResult.status, rawResult.offers.where((offer) => offer.ean?.trim() == query).toList())
          : rawResult;
      results.add(result);
      if (isBarcode && cotoQuery == query) {
        final match = result.offers.where((offer) => offer.ean == query);
        if (match.isNotEmpty) cotoQuery = match.first.name;
      }
      publishProgress();
    }

    final rawCotoResult = await requestStore('Coto', cotoQuery);
    final cotoResult = isBarcode
        ? _StoreSearch(rawCotoResult.status, rawCotoResult.offers.where((offer) => offer.ean?.trim() == query).toList())
        : rawCotoResult;
    results.add(cotoResult);
    publishProgress();

    return _groupResults(query, results);
  }

  Future<_StoreSearch> _searchVtex(
    _Store store,
    String query,
    int limit,
  ) async {
    try {
      final decodedProducts = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // La consulta ya incluye los criterios elegidos por el usuario. Paginamos
      // hasta agotar coincidencias o alcanzar un límite de seguridad.
      // Respetamos el tamaño de página solicitado por el servicio.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          store.domain,
          '/api/catalog_system/pub/products/search',
          {
            'ft': query,
            '_from': '$offset',
            '_to': '${offset + limit - 1}',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'user-agent': 'ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }
        final decoded = jsonDecode(response.body);
        if (decoded is! List) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo devolvió un formato inesperado.',
            ),
            const [],
          );
        }
        final pageProducts = decoded.whereType<Map<String, dynamic>>().toList();
        if (pageProducts.isEmpty) break;
        decodedProducts.addAll(pageProducts);
        if (pageProducts.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawProduct in decodedProducts) {
        final items = rawProduct['items'] as List<dynamic>? ?? [];
        for (final rawItem in items.whereType<Map<String, dynamic>>()) {
          final sellers = rawItem['sellers'] as List<dynamic>? ?? [];
          final candidates = <Map<String, dynamic>>[];
          for (final rawSeller in sellers.whereType<Map<String, dynamic>>()) {
            final offer = rawSeller['commertialOffer'] ??
                rawSeller['commercialOffer'];
            if (offer is Map<String, dynamic>) {
              final quantity = offer['AvailableQuantity'] ??
                  offer['availableQuantity'];
              final explicitlyUnavailable = offer['IsAvailable'] == false ||
                  offer['isAvailable'] == false;
              final hasStock = quantity == null ||
                  (quantity is num && quantity > 0);
              if (!explicitlyUnavailable &&
                  hasStock &&
                  _number(offer['Price'] ?? offer['price']) != null) {
                candidates.add(offer);
              }
            }
          }
          if (candidates.isEmpty) continue;
          candidates.sort((a, b) =>
              (_number(a['Price'] ?? a['price']) ?? double.infinity)
                  .compareTo(
                _number(b['Price'] ?? b['price']) ?? double.infinity,
              ));
          final offer = candidates.first;
          final images = rawItem['images'] as List<dynamic>? ?? [];
          final image = images.isNotEmpty &&
                  images.first is Map<String, dynamic>
              ? (images.first as Map<String, dynamic>)['imageUrl']?.toString()
              : null;
          final link = rawProduct['link']?.toString();
          final productUrl = link == null
              ? null
              : Uri.parse('https://${store.domain}').resolve(link).toString();

          offers.add(StoreOffer(
            store: store.name,
            name: catalogDisplayName(
              rawItem['ean']?.toString(),
              rawProduct['productName']?.toString() ??
                  rawItem['name']?.toString() ?? 'Producto sin nombre',
            ),
            brand: rawProduct['brand']?.toString(),
            variant: rawItem['name']?.toString(),
            ean: rawItem['ean']?.toString(),
            price: _number(offer['Price'] ?? offer['price'])!,
            // Live catalog samples show ListPrice at a different scale (100x
            // Price) for Jumbo, Disco and Vea. Keep it hidden; do not guess.
            listPrice: _vtexListPrice(
              store.name, offer['ListPrice'] ?? offer['listPrice'],
            ),
            stock: (offer['AvailableQuantity'] ??
                    offer['availableQuantity']) is num
                ? ((offer['AvailableQuantity'] ??
                        offer['availableQuantity']) as num)
                    .toInt()
                : null,
            image: image,
            url: productUrl,
            priceType: 'online_default_channel',
            promotions: (offer['Teasers'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map((teaser) => {
                      'text': teaser['name']?.toString() ??
                          teaser['teaserName']?.toString() ??
                          'Promoción publicada por el supermercado',
                    })
                .toList(),
          ));
        }
      }
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: true,
          status: lastStatus,
        ),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: false,
          error: error.toString(),
        ),
        const [],
      );
    }
  }

  Future<_StoreSearch> _searchCoto(String query, int limit) async {
    try {
      final allRecords = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // Coto utiliza paginación Endeca (No + Nrpp). La búsqueda específica
      // permite ampliar la cobertura sin descargar catálogos genéricos.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          'www.cotodigital.com.ar',
          '/sitios/cdigi/categoria',
          {
            '_dyncharset': 'utf8',
            'Dy': '1',
            'No': '$offset',
            'Nrpp': '$limit',
            'Ntt': query,
            'idSucursal': '200',
            'format': 'json',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'referer': 'https://www.cotodigital.com.ar/',
            'user-agent': 'Mozilla/5.0 ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: 'Coto',
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }

        final decoded = jsonDecode(response.body) as Map<String, dynamic>;
        final contents = decoded['contents'] as List<dynamic>? ?? [];
        final main = contents.isNotEmpty && contents.first is Map<String, dynamic>
            ? (contents.first as Map<String, dynamic>)['Main'] as List<dynamic>? ?? []
            : [];
        final pageRecords = main.length > 2 && main[2] is Map<String, dynamic>
            ? ((main[2] as Map<String, dynamic>)['contents'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .expand((item) => (item['records'] as List<dynamic>? ?? []))
                .whereType<Map<String, dynamic>>()
                .toList()
            : <Map<String, dynamic>>[];

        if (pageRecords.isEmpty) break;
        allRecords.addAll(pageRecords);
        if (pageRecords.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawRecord in allRecords) {
        final recordRows = rawRecord['records'] as List<dynamic>? ?? [];
        if (recordRows.isEmpty || recordRows.first is! Map<String, dynamic>) {
          continue;
        }
        final record = recordRows.first as Map<String, dynamic>;
        final attributes =
            record['attributes'] as Map<String, dynamic>? ?? {};
        String? value(String key) {
          final values = attributes[key] as List<dynamic>? ?? [];
          return values.isEmpty ? null : values.first?.toString();
        }

        final price = _parseLocalizedPrice(value('sku.activePrice'));
        if (price == null) continue;
        final state = record['detailsAction'] is Map<String, dynamic>
            ? (record['detailsAction'] as Map<String, dynamic>)['recordState']
                ?.toString()
            : null;
        final productUrl = state == null
            ? null
            : 'https://www.cotodigital.com.ar/sitios/cdigi/productos${state.split('?').first}';
        final promotions = <Map<String, dynamic>>[];
        try {
          final rawPromotions = value('product.dtoDescuentos');
          if (rawPromotions != null) {
            final decodedPromotions = jsonDecode(rawPromotions) as List<dynamic>;
            for (final promotion in decodedPromotions.whereType<Map<String, dynamic>>()) {
              promotions.add({
                'text': promotion['textoDescuento'],
                'price': _parseLocalizedPrice(
                  promotion['precioDescuento']?.toString().replaceAll('c/u', ''),
                ),
                'restriction': (promotion['imagenDescuento']?.toString() ?? '')
                        .contains('comunidad')
                    ? 'Exclusivo Comunidad Coto'
                    : null,
              });
            }
          }
        } catch (_) {
          // Keep the regular price when promotional metadata is malformed.
        }

        offers.add(StoreOffer(
          store: 'Coto',
          name: value('sku.displayName') ?? 'Producto sin nombre',
          brand: value('product.brand') ?? value('product.brandName'),
          ean: value('product.eanPrincipal'),
          price: price,
          listPrice: _parseLocalizedPrice(value('sku.listPrice')),
          image: value('product.largeImage.url'),
          url: productUrl,
          priceType: 'online_branch_200',
          branchLabel: 'Sucursal de referencia 200',
          promotions: promotions,
        ));
      }

      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: true, status: lastStatus),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: false, error: error.toString()),
        const [],
      );
    }
  }

  CatalogSearchResult _groupResults(
    String query,
    List<_StoreSearch> results,
  ) {
    final grouped = <String, List<StoreOffer>>{};
    for (final offer in results.expand((result) => result.offers)) {
      final key = offer.ean != null && offer.ean!.isNotEmpty
          ? 'ean:${offer.ean}'
          : 'unique:${offer.store}:${offer.name}';
      grouped.putIfAbsent(key, () => []).add(offer);
    }

    final products = grouped.values.map((offers) {
      // Keep at most one current offer per supermarket for an exact EAN.
      final byStore = <String, StoreOffer>{};
      for (final offer in offers) {
        final previous = byStore[offer.store];
        if (previous == null || offer.price < previous.price) {
          byStore[offer.store] = offer;
        }
      }
      final uniqueOffers = byStore.values.toList()
        ..sort((a, b) => a.price.compareTo(b.price));
      final first = uniqueOffers.first;
      return CatalogProduct(
        name: first.name,
        ean: first.ean,
        brand: first.brand,
        comparableByEan: first.ean != null && first.ean!.isNotEmpty,
        offers: uniqueOffers,
      );
    }).toList()
      ..sort((a, b) => a.offers.first.price.compareTo(b.offers.first.price));

    return CatalogSearchResult(
      query: query,
      generatedAt: DateTime.now(),
      products: products,
      stores: results.map((result) => result.status).toList(),
    );
  }

  void close() => _client.close();
}

String catalogDisplayName(String? ean, String sourceName) {
  if (ean == '7790742335401' &&
      sourceName.toLowerCase().contains('descremada')) {
    return sourceName.replaceAll(RegExp(r'\b21\s*lt\b', caseSensitive: false), '1 lt');
  }
  return sourceName;
}

String _normalizeSearchText(String value) {
  return value
      .toLowerCase()
      .replaceAll('á', 'a')
      .replaceAll('é', 'e')
      .replaceAll('í', 'i')
      .replaceAll('ó', 'o')
      .replaceAll('ú', 'u')
      .replaceAll('ü', 'u')
      .replaceAll(RegExp(r'[^a-z0-9ñ]+'), ' ')
      .trim();
}

bool _matchesSearchQuery(String productName, String query) {
  const ignoredTerms = {
    'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los',
    'para', 'por', 'un', 'una', 'unos', 'unas', 'y',
    'g', 'gr', 'gramo', 'gramos', 'kg', 'kilo', 'kilos', 'ml', 'cc',
    'l', 'lt', 'lts', 'litro', 'litros', 'unidad', 'unidades',
  };
  final normalizedName = _normalizeSearchText(productName);
  final terms = _normalizeSearchText(query)
      .split(' ')
      .where((term) => term.isNotEmpty && !ignoredTerms.contains(term))
      .toList();
  if (normalizedName.isEmpty || terms.isEmpty) return false;
  final productTerms = normalizedName.split(' ');
  final isSoftDrinkCategory = terms.length == 1 &&
      terms.first == 'gaseosa' &&
      ProductFacets.isCategoryProduct('Gaseosas', productName);
  if (!terms.every(productTerms.contains) && !isSoftDrinkCategory) return false;
  if (terms.length == 1 &&
      ['leche', 'cafe', 'manteca'].contains(terms.first)) {
    final category = terms.first == 'cafe'
        ? 'Café'
        : terms.first == 'leche'
            ? 'Leche'
            : 'Manteca';
    if (!ProductFacets.isCategoryProduct(category, productName)) return false;
  }
  if (terms.length == 1 &&
      terms.first == 'leche' &&
      productTerms.length >= 2 &&
      productTerms[0] == 'dulce' &&
      productTerms[1] == 'de') {
    return false;
  }
  return true;
}

double? _vtexListPrice(String storeName, dynamic value) {
  if (const {'Jumbo', 'Disco', 'Vea'}.contains(storeName)) return null;
  return _number(value);
}

double? _number(dynamic value) {
  if (value is num) return value.toDouble() > 0 ? value.toDouble() : null;
  return _parseLocalizedPrice(value?.toString());
}

double? _parseLocalizedPrice(String? value) {
  if (value == null) return null;
  var raw = value.trim().replaceAll(RegExp(r'[^0-9,.-]'), '');
  if (raw.contains(',') && raw.contains('.')) {
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      raw = raw.replaceAll('.', '').replaceFirst(',', '.');
    } else {
      raw = raw.replaceAll(',', '');
    }
  } else if (raw.contains(',')) {
    if (RegExp(r'^\d{1,3}(,\d{3})+$').hasMatch(raw)) {
      raw = raw.replaceAll(',', '');
    } else {
      raw = raw.replaceFirst(',', '.');
    }
  } else if (RegExp(r'^\d{1,3}(\.\d{3})+$').hasMatch(raw)) {
    raw = raw.replaceAll('.', '');
  }
  final parsed = double.tryParse(raw);
  return parsed != null && parsed > 0 ? parsed : null;
}
), '');

  final http.Client _client;
  final String _apiBase;

  Future<CatalogSearchResult> search(
    String rawQuery, {
    int limit = 20,
    String? catalogQuery,
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    limit = limit.clamp(1, 50).toInt();
    final query = rawQuery.trim();
    final sourceQuery = (catalogQuery ?? query).trim();
    if (query.length < 2 || sourceQuery.length < 2) {
      throw Exception('Escribí al menos dos caracteres para buscar.');
    }

    if (_workerApiBase.trim().isNotEmpty) {
      // Use the server-side catalog proxy on Android and Web. Retailer APIs
      // can reject direct mobile requests even when they work server-side.
      final workerResult = await _searchThroughWorker(sourceQuery, limit, onProgress: onProgress);
      if (RegExp(r'^\d{8,14}$').hasMatch(sourceQuery)) {
        return CatalogSearchResult(
          query: query,
          generatedAt: workerResult.generatedAt,
          products: workerResult.products.where((product) => product.ean?.trim() == sourceQuery).toList(),
          stores: workerResult.stores,
        );
      }
      final filteredProducts = workerResult.products
          .where((product) => _matchesSearchQuery(
            [
              product.name,
              product.brand ?? '',
              ...product.offers.expand((offer) => [
                offer.name,
                offer.brand ?? '',
                offer.variant ?? '',
              ]),
            ].join(' '),
            sourceQuery,
          ))
          .toList();
      return CatalogSearchResult(
        query: query,
        generatedAt: workerResult.generatedAt,
        products: filteredProducts,
        stores: workerResult.stores,
      );
    }
    if (kIsWeb) {
      throw Exception(
        'La búsqueda web necesita configurar COMPARADOR_API_BASE_URL.',
      );
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(sourceQuery);
    final vtexFuture = Future.wait(
      _vtexStores.map((store) => _searchVtex(store, sourceQuery, limit)),
    );
    final cotoFuture = isBarcode ? null : _searchCoto(sourceQuery, limit);
    final vtexResults = await vtexFuture;

    var cotoQuery = sourceQuery;
    if (isBarcode) {
      for (final result in vtexResults) {
        final match = result.offers.where((offer) => offer.ean == sourceQuery);
        if (match.isNotEmpty) {
          cotoQuery = match.first.name;
          break;
        }
      }
    }

    final cotoResult = isBarcode
        ? await _searchCoto(cotoQuery, limit)
        : await cotoFuture!;
    final results = [...vtexResults, cotoResult];
    final filteredResults = isBarcode
        ? results.map((result) => _StoreSearch(
            result.status,
            result.offers.where((offer) => offer.ean?.trim() == sourceQuery).toList(),
          )).toList()
        : results
            .map((result) => _StoreSearch(
                  result.status,
                  result.offers
                      .where((offer) => _matchesSearchQuery(
                        [offer.name, offer.brand ?? '', offer.variant ?? ''].join(' '),
                        sourceQuery,
                      ))
                      .toList(),
                ))
            .toList();
    return _groupResults(query, filteredResults);
  }

  Future<CatalogSearchResult> _searchThroughWorker(
    String query,
    int limit, {
    void Function(CatalogSearchResult result)? onProgress,
  }) async {
    final base = _workerApiBase.trim().replaceFirst(RegExp(r'/+$'), '');
    if (base.isEmpty) {
      throw Exception('Falta configurar el servicio de catálogos.');
    }

    final isBarcode = RegExp(r'^\d{8,14}$').hasMatch(query);
    final results = <_StoreSearch>[];
    var cotoQuery = query;

    Future<_StoreSearch> requestStore(String storeName, String storeQuery) async {
      StoreStatus? lastStatus;
      for (var attempt = 0; attempt < 3; attempt++) {
        try {
          final uri = Uri.parse('$base/search').replace(
            queryParameters: {
              'q': storeQuery,
              'store': storeName,
              'limit': '$limit',
              if (isBarcode) 'ean': query,
            },
          );
          final response = await _client.get(uri).timeout(
            const Duration(seconds: 25),
          );
          if (response.statusCode < 200 || response.statusCode >= 300) {
            lastStatus = StoreStatus(
              store: storeName,
              ok: false,
              status: response.statusCode,
              error: 'El servicio respondió HTTP ${response.statusCode}.',
            );
          } else {
            final decoded = jsonDecode(response.body) as Map<String, dynamic>;
            final statuses = (decoded['stores'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map(StoreStatus.fromJson)
                .toList();
            lastStatus = statuses.isEmpty
                ? StoreStatus(
                    store: storeName,
                    ok: false,
                    error: 'El servicio no informó el estado del supermercado.',
                  )
                : statuses.first;
            if (lastStatus.ok) {
              final products = (decoded['products'] as List<dynamic>? ?? [])
                  .whereType<Map<String, dynamic>>()
                  .map(CatalogProduct.fromJson)
                  .toList();
              final offers = products.expand((product) => product.offers).toList();
              return _StoreSearch(lastStatus, offers);
            }
          }
        } catch (error) {
          lastStatus = StoreStatus(
            store: storeName,
            ok: false,
            error: error.toString().replaceFirst('Exception: ', ''),
          );
        }
        // A malformed/blocked request (4xx other than throttling or
        // timeout) will not improve by sending it again. Retry only network
        // failures and transient upstream statuses.
        final statusCode = lastStatus.status;
        final retryableStatus = statusCode == null ||
            statusCode == 408 ||
            statusCode == 425 ||
            statusCode == 429 ||
            statusCode >= 500;
        if (!retryableStatus || attempt == 2) break;
        await Future<void>.delayed(
          Duration(milliseconds: attempt == 0 ? 400 : 900),
        );
      }
      return _StoreSearch(
        lastStatus ?? StoreStatus(
          store: storeName,
          ok: false,
          error: 'No hubo respuesta del supermercado.',
        ),
        const [],
      );
    }

    void publishProgress() {
      if (onProgress != null) {
        onProgress(_groupResults(query, List<_StoreSearch>.unmodifiable(results)));
      }
    }

    // Each request is a separate Worker invocation, so its ten-page search
    // cannot consume another supermarket's Cloudflare subrequest allowance.
    for (final store in _vtexStores) {
      final rawResult = await requestStore(store.name, query);
      final result = isBarcode
          ? _StoreSearch(rawResult.status, rawResult.offers.where((offer) => offer.ean?.trim() == query).toList())
          : rawResult;
      results.add(result);
      if (isBarcode && cotoQuery == query) {
        final match = result.offers.where((offer) => offer.ean == query);
        if (match.isNotEmpty) cotoQuery = match.first.name;
      }
      publishProgress();
    }

    final rawCotoResult = await requestStore('Coto', cotoQuery);
    final cotoResult = isBarcode
        ? _StoreSearch(rawCotoResult.status, rawCotoResult.offers.where((offer) => offer.ean?.trim() == query).toList())
        : rawCotoResult;
    results.add(cotoResult);
    publishProgress();

    return _groupResults(query, results);
  }

  Future<_StoreSearch> _searchVtex(
    _Store store,
    String query,
    int limit,
  ) async {
    try {
      final decodedProducts = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // La consulta ya incluye los criterios elegidos por el usuario. Paginamos
      // hasta agotar coincidencias o alcanzar un límite de seguridad.
      // Respetamos el tamaño de página solicitado por el servicio.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          store.domain,
          '/api/catalog_system/pub/products/search',
          {
            'ft': query,
            '_from': '$offset',
            '_to': '${offset + limit - 1}',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'user-agent': 'ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }
        final decoded = jsonDecode(response.body);
        if (decoded is! List) {
          return _StoreSearch(
            StoreStatus(
              store: store.name,
              ok: false,
              status: response.statusCode,
              error: 'El catálogo devolvió un formato inesperado.',
            ),
            const [],
          );
        }
        final pageProducts = decoded.whereType<Map<String, dynamic>>().toList();
        if (pageProducts.isEmpty) break;
        decodedProducts.addAll(pageProducts);
        if (pageProducts.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawProduct in decodedProducts) {
        final items = rawProduct['items'] as List<dynamic>? ?? [];
        for (final rawItem in items.whereType<Map<String, dynamic>>()) {
          final sellers = rawItem['sellers'] as List<dynamic>? ?? [];
          final candidates = <Map<String, dynamic>>[];
          for (final rawSeller in sellers.whereType<Map<String, dynamic>>()) {
            final offer = rawSeller['commertialOffer'] ??
                rawSeller['commercialOffer'];
            if (offer is Map<String, dynamic>) {
              final quantity = offer['AvailableQuantity'] ??
                  offer['availableQuantity'];
              final explicitlyUnavailable = offer['IsAvailable'] == false ||
                  offer['isAvailable'] == false;
              final hasStock = quantity == null ||
                  (quantity is num && quantity > 0);
              if (!explicitlyUnavailable &&
                  hasStock &&
                  _number(offer['Price'] ?? offer['price']) != null) {
                candidates.add(offer);
              }
            }
          }
          if (candidates.isEmpty) continue;
          candidates.sort((a, b) =>
              (_number(a['Price'] ?? a['price']) ?? double.infinity)
                  .compareTo(
                _number(b['Price'] ?? b['price']) ?? double.infinity,
              ));
          final offer = candidates.first;
          final images = rawItem['images'] as List<dynamic>? ?? [];
          final image = images.isNotEmpty &&
                  images.first is Map<String, dynamic>
              ? (images.first as Map<String, dynamic>)['imageUrl']?.toString()
              : null;
          final link = rawProduct['link']?.toString();
          final productUrl = link == null
              ? null
              : Uri.parse('https://${store.domain}').resolve(link).toString();

          offers.add(StoreOffer(
            store: store.name,
            name: catalogDisplayName(
              rawItem['ean']?.toString(),
              rawProduct['productName']?.toString() ??
                  rawItem['name']?.toString() ?? 'Producto sin nombre',
            ),
            brand: rawProduct['brand']?.toString(),
            variant: rawItem['name']?.toString(),
            ean: rawItem['ean']?.toString(),
            price: _number(offer['Price'] ?? offer['price'])!,
            // Live catalog samples show ListPrice at a different scale (100x
            // Price) for Jumbo, Disco and Vea. Keep it hidden; do not guess.
            listPrice: _vtexListPrice(
              store.name, offer['ListPrice'] ?? offer['listPrice'],
            ),
            stock: (offer['AvailableQuantity'] ??
                    offer['availableQuantity']) is num
                ? ((offer['AvailableQuantity'] ??
                        offer['availableQuantity']) as num)
                    .toInt()
                : null,
            image: image,
            url: productUrl,
            priceType: 'online_default_channel',
            promotions: (offer['Teasers'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .map((teaser) => {
                      'text': teaser['name']?.toString() ??
                          teaser['teaserName']?.toString() ??
                          'Promoción publicada por el supermercado',
                    })
                .toList(),
          ));
        }
      }
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: true,
          status: lastStatus,
        ),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(
          store: store.name,
          ok: false,
          error: error.toString(),
        ),
        const [],
      );
    }
  }

  Future<_StoreSearch> _searchCoto(String query, int limit) async {
    try {
      final allRecords = <Map<String, dynamic>>[];
      var lastStatus = 200;

      // Coto utiliza paginación Endeca (No + Nrpp). La búsqueda específica
      // permite ampliar la cobertura sin descargar catálogos genéricos.
      for (var offset = 0, page = 0; page < 10; offset += limit, page++) {
        final uri = Uri.https(
          'www.cotodigital.com.ar',
          '/sitios/cdigi/categoria',
          {
            '_dyncharset': 'utf8',
            'Dy': '1',
            'No': '$offset',
            'Nrpp': '$limit',
            'Ntt': query,
            'idSucursal': '200',
            'format': 'json',
          },
        );
        final response = await _client.get(
          uri,
          headers: {
            'accept': 'application/json',
            'referer': 'https://www.cotodigital.com.ar/',
            'user-agent': 'Mozilla/5.0 ComparadorInteligente/0.1',
          },
        );
        lastStatus = response.statusCode;
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return _StoreSearch(
            StoreStatus(
              store: 'Coto',
              ok: false,
              status: response.statusCode,
              error: 'El catálogo no respondió correctamente.',
            ),
            const [],
          );
        }

        final decoded = jsonDecode(response.body) as Map<String, dynamic>;
        final contents = decoded['contents'] as List<dynamic>? ?? [];
        final main = contents.isNotEmpty && contents.first is Map<String, dynamic>
            ? (contents.first as Map<String, dynamic>)['Main'] as List<dynamic>? ?? []
            : [];
        final pageRecords = main.length > 2 && main[2] is Map<String, dynamic>
            ? ((main[2] as Map<String, dynamic>)['contents'] as List<dynamic>? ?? [])
                .whereType<Map<String, dynamic>>()
                .expand((item) => (item['records'] as List<dynamic>? ?? []))
                .whereType<Map<String, dynamic>>()
                .toList()
            : <Map<String, dynamic>>[];

        if (pageRecords.isEmpty) break;
        allRecords.addAll(pageRecords);
        if (pageRecords.length < limit) break;
      }

      final offers = <StoreOffer>[];
      for (final rawRecord in allRecords) {
        final recordRows = rawRecord['records'] as List<dynamic>? ?? [];
        if (recordRows.isEmpty || recordRows.first is! Map<String, dynamic>) {
          continue;
        }
        final record = recordRows.first as Map<String, dynamic>;
        final attributes =
            record['attributes'] as Map<String, dynamic>? ?? {};
        String? value(String key) {
          final values = attributes[key] as List<dynamic>? ?? [];
          return values.isEmpty ? null : values.first?.toString();
        }

        final price = _parseLocalizedPrice(value('sku.activePrice'));
        if (price == null) continue;
        final state = record['detailsAction'] is Map<String, dynamic>
            ? (record['detailsAction'] as Map<String, dynamic>)['recordState']
                ?.toString()
            : null;
        final productUrl = state == null
            ? null
            : 'https://www.cotodigital.com.ar/sitios/cdigi/productos${state.split('?').first}';
        final promotions = <Map<String, dynamic>>[];
        try {
          final rawPromotions = value('product.dtoDescuentos');
          if (rawPromotions != null) {
            final decodedPromotions = jsonDecode(rawPromotions) as List<dynamic>;
            for (final promotion in decodedPromotions.whereType<Map<String, dynamic>>()) {
              promotions.add({
                'text': promotion['textoDescuento'],
                'price': _parseLocalizedPrice(
                  promotion['precioDescuento']?.toString().replaceAll('c/u', ''),
                ),
                'restriction': (promotion['imagenDescuento']?.toString() ?? '')
                        .contains('comunidad')
                    ? 'Exclusivo Comunidad Coto'
                    : null,
              });
            }
          }
        } catch (_) {
          // Keep the regular price when promotional metadata is malformed.
        }

        offers.add(StoreOffer(
          store: 'Coto',
          name: value('sku.displayName') ?? 'Producto sin nombre',
          brand: value('product.brand') ?? value('product.brandName'),
          ean: value('product.eanPrincipal'),
          price: price,
          listPrice: _parseLocalizedPrice(value('sku.listPrice')),
          image: value('product.largeImage.url'),
          url: productUrl,
          priceType: 'online_branch_200',
          branchLabel: 'Sucursal de referencia 200',
          promotions: promotions,
        ));
      }

      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: true, status: lastStatus),
        offers,
      );
    } catch (error) {
      return _StoreSearch(
        StoreStatus(store: 'Coto', ok: false, error: error.toString()),
        const [],
      );
    }
  }

  CatalogSearchResult _groupResults(
    String query,
    List<_StoreSearch> results,
  ) {
    final grouped = <String, List<StoreOffer>>{};
    for (final offer in results.expand((result) => result.offers)) {
      final key = offer.ean != null && offer.ean!.isNotEmpty
          ? 'ean:${offer.ean}'
          : 'unique:${offer.store}:${offer.name}';
      grouped.putIfAbsent(key, () => []).add(offer);
    }

    final products = grouped.values.map((offers) {
      // Keep at most one current offer per supermarket for an exact EAN.
      final byStore = <String, StoreOffer>{};
      for (final offer in offers) {
        final previous = byStore[offer.store];
        if (previous == null || offer.price < previous.price) {
          byStore[offer.store] = offer;
        }
      }
      final uniqueOffers = byStore.values.toList()
        ..sort((a, b) => a.price.compareTo(b.price));
      final first = uniqueOffers.first;
      return CatalogProduct(
        name: first.name,
        ean: first.ean,
        brand: first.brand,
        comparableByEan: first.ean != null && first.ean!.isNotEmpty,
        offers: uniqueOffers,
      );
    }).toList()
      ..sort((a, b) => a.offers.first.price.compareTo(b.offers.first.price));

    return CatalogSearchResult(
      query: query,
      generatedAt: DateTime.now(),
      products: products,
      stores: results.map((result) => result.status).toList(),
    );
  }

  void close() => _client.close();
}

String catalogDisplayName(String? ean, String sourceName) {
  if (ean == '7790742335401' &&
      sourceName.toLowerCase().contains('descremada')) {
    return sourceName.replaceAll(RegExp(r'\b21\s*lt\b', caseSensitive: false), '1 lt');
  }
  return sourceName;
}

String _normalizeSearchText(String value) {
  return value
      .toLowerCase()
      .replaceAll('á', 'a')
      .replaceAll('é', 'e')
      .replaceAll('í', 'i')
      .replaceAll('ó', 'o')
      .replaceAll('ú', 'u')
      .replaceAll('ü', 'u')
      .replaceAll(RegExp(r'[^a-z0-9ñ]+'), ' ')
      .trim();
}

bool _matchesSearchQuery(String productName, String query) {
  const ignoredTerms = {
    'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los',
    'para', 'por', 'un', 'una', 'unos', 'unas', 'y',
    'g', 'gr', 'gramo', 'gramos', 'kg', 'kilo', 'kilos', 'ml', 'cc',
    'l', 'lt', 'lts', 'litro', 'litros', 'unidad', 'unidades',
  };
  final normalizedName = _normalizeSearchText(productName);
  final terms = _normalizeSearchText(query)
      .split(' ')
      .where((term) => term.isNotEmpty && !ignoredTerms.contains(term))
      .toList();
  if (normalizedName.isEmpty || terms.isEmpty) return false;
  final productTerms = normalizedName.split(' ');
  final isSoftDrinkCategory = terms.length == 1 &&
      terms.first == 'gaseosa' &&
      ProductFacets.isCategoryProduct('Gaseosas', productName);
  if (!terms.every(productTerms.contains) && !isSoftDrinkCategory) return false;
  if (terms.length == 1 &&
      ['leche', 'cafe', 'manteca'].contains(terms.first)) {
    final category = terms.first == 'cafe'
        ? 'Café'
        : terms.first == 'leche'
            ? 'Leche'
            : 'Manteca';
    if (!ProductFacets.isCategoryProduct(category, productName)) return false;
  }
  if (terms.length == 1 &&
      terms.first == 'leche' &&
      productTerms.length >= 2 &&
      productTerms[0] == 'dulce' &&
      productTerms[1] == 'de') {
    return false;
  }
  return true;
}

double? _vtexListPrice(String storeName, dynamic value) {
  if (const {'Jumbo', 'Disco', 'Vea'}.contains(storeName)) return null;
  return _number(value);
}

double? _number(dynamic value) {
  if (value is num) return value.toDouble() > 0 ? value.toDouble() : null;
  return _parseLocalizedPrice(value?.toString());
}

double? _parseLocalizedPrice(String? value) {
  if (value == null) return null;
  var raw = value.trim().replaceAll(RegExp(r'[^0-9,.-]'), '');
  if (raw.contains(',') && raw.contains('.')) {
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      raw = raw.replaceAll('.', '').replaceFirst(',', '.');
    } else {
      raw = raw.replaceAll(',', '');
    }
  } else if (raw.contains(',')) {
    if (RegExp(r'^\d{1,3}(,\d{3})+$').hasMatch(raw)) {
      raw = raw.replaceAll(',', '');
    } else {
      raw = raw.replaceFirst(',', '.');
    }
  } else if (RegExp(r'^\d{1,3}(\.\d{3})+$').hasMatch(raw)) {
    raw = raw.replaceAll('.', '');
  }
  final parsed = double.tryParse(raw);
  return parsed != null && parsed > 0 ? parsed : null;
}

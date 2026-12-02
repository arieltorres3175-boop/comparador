import 'dart:convert';

import 'package:http/http.dart' as http;

import 'pricing_models.dart';

const _promotionApiBase = String.fromEnvironment(
  'COMPARADOR_API_BASE_URL',
  defaultValue: 'https://comparador-api.arieltorres3175.workers.dev',
);

class PromotionCatalog {
  const PromotionCatalog({
    required this.zone,
    required this.generatedAt,
    required this.shelfPromotions,
    required this.financialPromotions,
    required this.rejectedRecords,
    this.note,
  });

  final String zone;
  final DateTime generatedAt;
  final List<ShelfPromotion> shelfPromotions;
  final List<FinancialPromotion> financialPromotions;
  final int rejectedRecords;
  final String? note;

  factory PromotionCatalog.fromApi(Map<String, dynamic> json, {DateTime? asOf}) {
    final zone = json['zone'];
    final generatedAt = DateTime.tryParse(json['generated_at']?.toString() ?? '');
    final raw = json['promotions'];
    if (zone is! String || zone.trim().isEmpty ||
        generatedAt == null || raw is! List) {
      throw const FormatException('La respuesta de promociones está incompleta.');
    }

    final shelf = <ShelfPromotion>[];
    final financial = <FinancialPromotion>[];
    var rejected = 0;
    final referenceDate = asOf ?? DateTime.now();
    final today = DateTime(referenceDate.year, referenceDate.month, referenceDate.day);
    for (final item in raw) {
      if (item is! Map) {
        rejected++;
        continue;
      }
      final row = Map<String, dynamic>.from(item);
      // A promotion whose printed end date is before today is silently omitted.
      // Keep future promotions: the weekly planner may recommend their start date.
      final rawEnd = row['valid_through'];
      final endDate = _parseCatalogDate(rawEnd);
      if (endDate != null && DateTime(endDate.year, endDate.month, endDate.day).isBefore(today)) {
        continue;
      }
      try {
        if (!_hasVerifiedEvidence(row)) {
          throw const FormatException('Promoción sin verificación o evidencia HTTPS.');
        }
        final kind = row['kind'];
        if (kind == 'shelf') {
          shelf.addAll(_parseShelf(row));
        } else if (kind == 'financial') {
          financial.add(_parseFinancial(row));
        } else {
          throw const FormatException('Tipo de promoción desconocido.');
        }
      } on FormatException {
        rejected++;
      } on ArgumentError {
        rejected++;
      }
    }

    return PromotionCatalog(
      zone: zone,
      generatedAt: generatedAt,
      shelfPromotions: List.unmodifiable(shelf),
      financialPromotions: List.unmodifiable(financial),
      rejectedRecords: rejected,
      note: json['note']?.toString(),
    );
  }

  static bool _hasVerifiedEvidence(Map<String, dynamic> row) {
    final uri = Uri.tryParse(row['source_url']?.toString() ?? '');
    return row['status'] == 'verified' &&
        row['verified_at'] is String &&
        DateTime.tryParse(row['verified_at'] as String) != null &&
        uri != null && uri.scheme == 'https' && uri.host.isNotEmpty;
  }

  static List<ShelfPromotion> _parseShelf(Map<String, dynamic> row) {
    final from = _requiredDate(row, 'valid_from');
    final through = _requiredDate(row, 'valid_through');
    if (from.isAfter(through)) throw const FormatException('Vigencia invertida.');
    final storeIds = _stringSet(row['store_ids']);
    final eans = _stringSet(row['eans']);
    if (storeIds.isEmpty || eans.isEmpty) {
      throw const FormatException('Promoción de góndola sin supermercados o EAN exactos.');
    }
    final mechanic = row['mechanic'];
    final ShelfPromotionType type;
    var requiredQuantity = 1;
    switch (mechanic) {
      case 'two_for_one':
        type = ShelfPromotionType.twoForOne;
        requiredQuantity = 2;
        break;
      case 'three_for_two':
        type = ShelfPromotionType.threeForTwo;
        requiredQuantity = 3;
        break;
      case 'second_unit_percentage':
        type = ShelfPromotionType.secondUnitPercentage;
        requiredQuantity = 2;
        break;
      case 'direct_percentage':
        type = ShelfPromotionType.directPercentage;
        break;
      case 'direct_fixed_amount':
        type = ShelfPromotionType.directFixedAmount;
        break;
      default:
        throw const FormatException('Mecánica de góndola no compatible.');
    }
    final value = _requiredNumber(row, 'value');
    if (type != ShelfPromotionType.twoForOne &&
        type != ShelfPromotionType.threeForTwo && value <= 0) {
      throw const FormatException('Valor de descuento inválido.');
    }
    if ((type == ShelfPromotionType.secondUnitPercentage ||
        type == ShelfPromotionType.directPercentage) && value > 100) {
      throw const FormatException('Porcentaje fuera de rango.');
    }
    final channel = _parseChannel(row['channel']);
    final verifiedAt = DateTime.parse(row['verified_at'] as String);
    return storeIds.map((storeId) => ShelfPromotion(
      id: _requiredString(row, 'id'),
      storeId: storeId,
      eans: eans,
      type: type,
      value: value,
      requiredQuantity: requiredQuantity,
      maxDiscountedUnits: _optionalPositiveInt(row['max_discounted_units']),
      validFrom: from,
      validThrough: through,
      validWeekdays: _weekdaySet(row['weekdays']),
      channel: channel,
      branchIds: _stringSet(row['branch_ids']),
      requiredMembershipId: _optionalString(row['membership_id']),
      minimumPurchaseAmount: _minimumCents(row, 'minimum_purchase_cents'),
      verified: true,
      sourceUrl: row['source_url'] as String,
      verifiedAt: verifiedAt,
    )).toList();
  }

  static FinancialPromotion _parseFinancial(Map<String, dynamic> row) {
    final from = _requiredDate(row, 'valid_from');
    final through = _requiredDate(row, 'valid_through');
    if (from.isAfter(through)) throw const FormatException('Vigencia invertida.');
    final storeIds = _stringSet(row['store_ids']);
    final paymentIds = _stringSet(row['payment_method_ids']);
    final value = _requiredNumber(row, 'value');
    final cap = _optionalCents(row['cap_cents']);
    final capPeriod = _optionalString(row['cap_period_key']);
    final benefitType = switch (row['benefit_type']) {
      'instant_discount' => FinancialBenefitType.instantDiscount,
      'reimbursement' => FinancialBenefitType.reimbursement,
      _ => null,
    };
    final afterShelf = row['eligible_after_shelf_promotions'];
    if (row['mechanic'] != 'percentage' || storeIds.isEmpty || paymentIds.isEmpty || value <= 0 || value > 100 ||
        cap == null || capPeriod == null || benefitType == null ||
        afterShelf is! bool) {
      throw const FormatException('Beneficio financiero sin condiciones completas verificables.');
    }
    return FinancialPromotion(
      id: _requiredString(row, 'id'),
      name: _optionalString(row['name']) ??
          '${_requiredString(row, 'retailer')} · beneficio financiero',
      storeIds: storeIds,
      paymentMethodIds: paymentIds,
      percentage: value,
      capAmount: cap,
      validFrom: from,
      validThrough: through,
      minimumEligibleSpend: _minimumCents(row, 'minimum_purchase_cents'),
      validWeekdays: _weekdaySet(row['weekdays']),
      eligibleEans: _stringSet(row['eans']),
      excludedEans: _stringSet(row['excluded_eans']),
      benefitType: benefitType,
      capPeriodKey: capPeriod,
      requiresMembershipId: _optionalString(row['membership_id']),
      eligibleAfterShelfPromotions: afterShelf,
      channel: _parseChannel(row['channel']),
      branchIds: _stringSet(row['branch_ids']),
      verified: true,
      sourceUrl: row['source_url'] as String,
      verifiedAt: DateTime.parse(row['verified_at'] as String),
    );
  }

  static DateTime _requiredDate(Map<String, dynamic> row, String key) {
    final parsed = _parseCatalogDate(row[key]);
    if (parsed == null) throw FormatException('Fecha $key inválida.');
    return parsed;
  }

  /// Accepts the normalized ISO date and the common Argentine catalogue
  /// formats dd/MM/yyyy and dd-MM-yyyy without guessing missing years.
  static DateTime? _parseCatalogDate(dynamic value) {
    if (value is! String || value.trim().isEmpty) return null;
    final raw = value.trim();
    final iso = DateTime.tryParse(raw);
    if (iso != null) return iso;
    final parts = raw.replaceAll('-', '/').split('/');
    if (parts.length != 3) return null;
    final day = int.tryParse(parts[0]);
    final month = int.tryParse(parts[1]);
    final year = int.tryParse(parts[2]);
    if (day == null || month == null || year == null || parts[2].length != 4) return null;
    final parsed = DateTime(year, month, day);
    if (parsed.year != year || parsed.month != month || parsed.day != day) return null;
    return parsed;
  }
  static String _requiredString(Map<String, dynamic> row, String key) {
    final value = row[key];
    if (value is! String || value.trim().isEmpty) {
      throw FormatException('Campo $key obligatorio.');
    }
    return value.trim();
  }

  static String? _optionalString(dynamic value) {
    if (value is! String || value.trim().isEmpty) return null;
    return value.trim();
  }

  static double _requiredNumber(Map<String, dynamic> row, String key) {
    final value = row[key];
    if (value is! num || !value.isFinite) {
      throw FormatException('Campo numérico $key inválido.');
    }
    return value.toDouble();
  }

  static int? _optionalPositiveInt(dynamic value) {
    if (value == null) return null;
    if (value is! num || !value.isFinite || value < 1 || value != value.toInt()) {
      throw const FormatException('Cantidad máxima de unidades inválida.');
    }
    return value.toInt();
  }

  static double? _optionalCents(dynamic value) {
    if (value == null) return null;
    if (value is! num || !value.isFinite || value < 0) return null;
    return value.toDouble() / 100;
  }

  static double _minimumCents(Map<String, dynamic> row, String key) {
    if (row[key] == null) return 0;
    final parsed = _optionalCents(row[key]);
    if (parsed == null) throw FormatException('Campo $key inválido.');
    return parsed;
  }

  static Set<String> _stringSet(dynamic value) {
    if (value is! List) return <String>{};
    return value.whereType<String>()
        .map((item) => item.trim())
        .where((item) => item.isNotEmpty)
        .toSet();
  }

  static Set<int> _weekdaySet(dynamic value) {
    if (value is! List) return <int>{};
    final days = value.whereType<num>().map((item) => item.toInt()).toSet();
    if (days.any((day) => day < 1 || day > 7)) {
      throw const FormatException('Días de vigencia inválidos.');
    }
    return days;
  }

  static PromotionChannel _parseChannel(dynamic value) {
    return switch (value) {
      'online' => PromotionChannel.online,
      'in_store' => PromotionChannel.inStore,
      'either' => PromotionChannel.either,
      _ => throw const FormatException('Canal de venta desconocido.'),
    };
  }
}


class PromotionOption {
  const PromotionOption({required this.id, required this.label});
  final String id;
  final String label;

  factory PromotionOption.fromJson(dynamic value) {
    if (value is! Map) throw const FormatException('Opción de promoción inválida.');
    final id = value['id'];
    final label = value['label'];
    if (id is! String || id.trim().isEmpty ||
        label is! String || label.trim().isEmpty) {
      throw const FormatException('Opción sin identificador o nombre.');
    }
    return PromotionOption(id: id.trim(), label: label.trim());
  }
}

class PromotionOptions {
  const PromotionOptions({
    required this.generatedAt,
    required this.zones,
    required this.paymentMethods,
    this.note,
  });

  final DateTime generatedAt;
  final List<PromotionOption> zones;
  final List<PromotionOption> paymentMethods;
  final String? note;

  factory PromotionOptions.fromApi(Map<String, dynamic> json) {
    final generatedAt = DateTime.tryParse(json['generated_at']?.toString() ?? '');
    final rawZones = json['zones'];
    final rawMethods = json['payment_methods'];
    if (generatedAt == null || rawZones is! List || rawMethods is! List) {
      throw const FormatException('La respuesta de opciones está incompleta.');
    }
    return PromotionOptions(
      generatedAt: generatedAt,
      zones: List.unmodifiable(rawZones.map(PromotionOption.fromJson)),
      paymentMethods: List.unmodifiable(rawMethods.map(PromotionOption.fromJson)),
      note: json['note']?.toString(),
    );
  }
}

class PromotionApiService {
  PromotionApiService({
    http.Client? client,
    this.baseUrl = _promotionApiBase,
  }) : _client = client ?? http.Client();

  final http.Client _client;
  final String baseUrl;

  Future<PromotionOptions> fetchOptions() async {
    final uri = Uri.parse(baseUrl).replace(path: '/opciones-promociones');
    final response = await _client.get(uri).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      throw PromotionApiException(response.statusCode, _readError(response.body));
    }
    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('El servidor devolvió opciones en un formato inesperado.');
    }
    return PromotionOptions.fromApi(decoded);
  }

  Future<PromotionCatalog> fetchForZone(String zone) async {
    final normalized = zone.trim().toLowerCase();
    if (!RegExp(r'^[a-z0-9_-]{1,80}$').hasMatch(normalized)) {
      throw ArgumentError.value(zone, 'zone', 'Identificador de zona inválido.');
    }
    final uri = Uri.parse(baseUrl).replace(
      path: '/promociones',
      queryParameters: {'zona': normalized},
    );
    final response = await _client.get(uri).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      throw PromotionApiException(
        response.statusCode,
        _readError(response.body),
      );
    }
    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('El servidor devolvió un formato inesperado.');
    }
    return PromotionCatalog.fromApi(decoded);
  }

  String _readError(String body) {
    try {
      final decoded = jsonDecode(body);
      if (decoded is Map && decoded['error'] is String) {
        return decoded['error'] as String;
      }
    } catch (_) {}
    return 'No se pudieron consultar las promociones.';
  }

  void close() => _client.close();
}

class PromotionApiException implements Exception {
  const PromotionApiException(this.statusCode, this.message);
  final int statusCode;
  final String message;

  @override
  String toString() => 'PromotionApiException($statusCode): $message';
}
).firstMatch(raw);
    if (match == null) return null;
    final day = int.parse(match.group(1)!);
    final month = int.parse(match.group(2)!);
    final year = int.parse(match.group(3)!);
    final parsed = DateTime(year, month, day);
    if (parsed.year != year || parsed.month != month || parsed.day != day) return null;
    return parsed;
  }

  static String _requiredString(Map<String, dynamic> row, String key) {
    final value = row[key];
    if (value is! String || value.trim().isEmpty) {
      throw FormatException('Campo $key obligatorio.');
    }
    return value.trim();
  }

  static String? _optionalString(dynamic value) {
    if (value is! String || value.trim().isEmpty) return null;
    return value.trim();
  }

  static double _requiredNumber(Map<String, dynamic> row, String key) {
    final value = row[key];
    if (value is! num || !value.isFinite) {
      throw FormatException('Campo numérico $key inválido.');
    }
    return value.toDouble();
  }

  static int? _optionalPositiveInt(dynamic value) {
    if (value == null) return null;
    if (value is! num || !value.isFinite || value < 1 || value != value.toInt()) {
      throw const FormatException('Cantidad máxima de unidades inválida.');
    }
    return value.toInt();
  }

  static double? _optionalCents(dynamic value) {
    if (value == null) return null;
    if (value is! num || !value.isFinite || value < 0) return null;
    return value.toDouble() / 100;
  }

  static double _minimumCents(Map<String, dynamic> row, String key) {
    if (row[key] == null) return 0;
    final parsed = _optionalCents(row[key]);
    if (parsed == null) throw FormatException('Campo $key inválido.');
    return parsed;
  }

  static Set<String> _stringSet(dynamic value) {
    if (value is! List) return <String>{};
    return value.whereType<String>()
        .map((item) => item.trim())
        .where((item) => item.isNotEmpty)
        .toSet();
  }

  static Set<int> _weekdaySet(dynamic value) {
    if (value is! List) return <int>{};
    final days = value.whereType<num>().map((item) => item.toInt()).toSet();
    if (days.any((day) => day < 1 || day > 7)) {
      throw const FormatException('Días de vigencia inválidos.');
    }
    return days;
  }

  static PromotionChannel _parseChannel(dynamic value) {
    return switch (value) {
      'online' => PromotionChannel.online,
      'in_store' => PromotionChannel.inStore,
      'either' => PromotionChannel.either,
      _ => throw const FormatException('Canal de venta desconocido.'),
    };
  }
}


class PromotionOption {
  const PromotionOption({required this.id, required this.label});
  final String id;
  final String label;

  factory PromotionOption.fromJson(dynamic value) {
    if (value is! Map) throw const FormatException('Opción de promoción inválida.');
    final id = value['id'];
    final label = value['label'];
    if (id is! String || id.trim().isEmpty ||
        label is! String || label.trim().isEmpty) {
      throw const FormatException('Opción sin identificador o nombre.');
    }
    return PromotionOption(id: id.trim(), label: label.trim());
  }
}

class PromotionOptions {
  const PromotionOptions({
    required this.generatedAt,
    required this.zones,
    required this.paymentMethods,
    this.note,
  });

  final DateTime generatedAt;
  final List<PromotionOption> zones;
  final List<PromotionOption> paymentMethods;
  final String? note;

  factory PromotionOptions.fromApi(Map<String, dynamic> json) {
    final generatedAt = DateTime.tryParse(json['generated_at']?.toString() ?? '');
    final rawZones = json['zones'];
    final rawMethods = json['payment_methods'];
    if (generatedAt == null || rawZones is! List || rawMethods is! List) {
      throw const FormatException('La respuesta de opciones está incompleta.');
    }
    return PromotionOptions(
      generatedAt: generatedAt,
      zones: List.unmodifiable(rawZones.map(PromotionOption.fromJson)),
      paymentMethods: List.unmodifiable(rawMethods.map(PromotionOption.fromJson)),
      note: json['note']?.toString(),
    );
  }
}

class PromotionApiService {
  PromotionApiService({
    http.Client? client,
    this.baseUrl = _promotionApiBase,
  }) : _client = client ?? http.Client();

  final http.Client _client;
  final String baseUrl;

  Future<PromotionOptions> fetchOptions() async {
    final uri = Uri.parse(baseUrl).replace(path: '/opciones-promociones');
    final response = await _client.get(uri).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      throw PromotionApiException(response.statusCode, _readError(response.body));
    }
    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('El servidor devolvió opciones en un formato inesperado.');
    }
    return PromotionOptions.fromApi(decoded);
  }

  Future<PromotionCatalog> fetchForZone(String zone) async {
    final normalized = zone.trim().toLowerCase();
    if (!RegExp(r'^[a-z0-9_-]{1,80}$').hasMatch(normalized)) {
      throw ArgumentError.value(zone, 'zone', 'Identificador de zona inválido.');
    }
    final uri = Uri.parse(baseUrl).replace(
      path: '/promociones',
      queryParameters: {'zona': normalized},
    );
    final response = await _client.get(uri).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      throw PromotionApiException(
        response.statusCode,
        _readError(response.body),
      );
    }
    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('El servidor devolvió un formato inesperado.');
    }
    return PromotionCatalog.fromApi(decoded);
  }

  String _readError(String body) {
    try {
      final decoded = jsonDecode(body);
      if (decoded is Map && decoded['error'] is String) {
        return decoded['error'] as String;
      }
    } catch (_) {}
    return 'No se pudieron consultar las promociones.';
  }

  void close() => _client.close();
}

class PromotionApiException implements Exception {
  const PromotionApiException(this.statusCode, this.message);
  final int statusCode;
  final String message;

  @override
  String toString() => 'PromotionApiException($statusCode): $message';
}

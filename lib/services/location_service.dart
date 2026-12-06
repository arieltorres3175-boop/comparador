import 'package:flutter/foundation.dart';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';

class DetectedLocation {
  const DetectedLocation({
    required this.locality,
    required this.province,
    required this.country,
    required this.latitude,
    required this.longitude,
  });

  final String locality;
  final String province;
  final String country;
  final double latitude;
  final double longitude;

  String get displayName {
    final parts = <String>[
      locality,
      if (province.isNotEmpty && province.toLowerCase() != locality.toLowerCase())
        province,
    ];
    return parts.join(', ');
  }
}

class LocationService {
  Future<DetectedLocation> resolveLocality({
    required String locality,
    String province = '',
  }) async {
    final query = [locality.trim(), province.trim(), 'Argentina']
        .where((part) => part.isNotEmpty).join(', ');
    if (locality.trim().isEmpty) {
      throw const LocationServiceException('Ingresá una localidad para buscar sucursales cercanas.');
    }
    try {
      final locations = await locationFromAddress(query);
      if (locations.isEmpty) {
        throw const LocationServiceException('No pudimos ubicar esa localidad. Revisá el nombre y la provincia.');
      }
      final match = locations.first;
      return DetectedLocation(
        locality: locality.trim(),
        province: province.trim(),
        country: 'Argentina',
        latitude: match.latitude,
        longitude: match.longitude,
      );
    } on LocationServiceException {
      rethrow;
    } catch (_) {
      throw const LocationServiceException('No pudimos ubicar esa localidad. Revisá el nombre y la provincia.');
    }
  }

  Future<DetectedLocation> determineLocation() async {
    if (kIsWeb) {
      throw const LocationServiceException(
        'La detección GPS con traducción a localidad está disponible en Android por ahora. En la versión web podés ingresar la localidad manualmente.',
      );
    }
    final serviceEnabled = await Geolocator.isLocationServiceEnabled();
    if (!serviceEnabled) {
      throw const LocationServiceException(
        'La ubicación del teléfono está apagada. Activá el GPS o ingresá tu localidad manualmente.',
      );
    }

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied) {
      throw const LocationServiceException(
        'No se concedió el permiso de ubicación. Podés ingresar tu localidad manualmente.',
      );
    }
    if (permission == LocationPermission.deniedForever) {
      throw const LocationServiceException(
        'El permiso de ubicación está bloqueado. Habilitalo desde los ajustes de Android o ingresá tu localidad manualmente.',
      );
    }

    final position = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.medium,
        timeLimit: Duration(seconds: 20),
      ),
    );

    final placemarks = await placemarkFromCoordinates(
      position.latitude,
      position.longitude,
    );
    if (placemarks.isEmpty) {
      throw const LocationServiceException(
        'No pudimos traducir las coordenadas a una localidad. Podés ingresarla manualmente.',
      );
    }

    final place = placemarks.first;
    final locality = _firstNonEmpty([
      place.subLocality,
      place.locality,
      place.subAdministrativeArea,
      place.administrativeArea,
    ]);
    final province = _firstNonEmpty([
      place.administrativeArea,
      place.subAdministrativeArea,
    ]);
    final country = place.country?.trim() ?? '';
    if (country.toLowerCase() != 'argentina') {
      throw const LocationServiceException(
        'La ubicación detectada no corresponde a Argentina. Podés ingresar manualmente una localidad argentina.',
      );
    }

    if (locality.isEmpty) {
      throw const LocationServiceException(
        'El servicio de mapas no devolvió una localidad reconocible. Podés ingresarla manualmente.',
      );
    }

    return DetectedLocation(
      locality: locality,
      province: province,
      country: country,
      latitude: position.latitude,
      longitude: position.longitude,
    );
  }

  String _firstNonEmpty(List<String?> values) {
    for (final value in values) {
      final normalized = value?.trim() ?? '';
      if (normalized.isNotEmpty) return normalized;
    }
    return '';
  }
}

class LocationServiceException implements Exception {
  const LocationServiceException(this.message);

  final String message;

  @override
  String toString() => message;
}

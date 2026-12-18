import 'dart:convert';
import 'package:latlong2/latlong.dart';

class FarmModel {
  final String farmId;
  final String ownerId;
  final String farmName;
  final String region;
  final double centerLat;
  final double centerLon;
  final double areaDunums;
  final String cropType;
  final String soilType;
  final String irrigationType;
  final List<LatLng> boundaryPoints;
  final bool isLocked;
  final String? coverPhotoBase64;

  const FarmModel({
    required this.farmId,
    required this.ownerId,
    required this.farmName,
    required this.region,
    required this.centerLat,
    required this.centerLon,
    required this.areaDunums,
    required this.cropType,
    required this.soilType,
    required this.irrigationType,
    this.boundaryPoints = const [],
    this.isLocked = false,
    this.coverPhotoBase64,
  });

  FarmModel copyWith({String? coverPhotoBase64}) {
    return FarmModel(
      farmId: farmId,
      ownerId: ownerId,
      farmName: farmName,
      region: region,
      centerLat: centerLat,
      centerLon: centerLon,
      areaDunums: areaDunums,
      cropType: cropType,
      soilType: soilType,
      irrigationType: irrigationType,
      boundaryPoints: boundaryPoints,
      isLocked: isLocked,
      coverPhotoBase64: coverPhotoBase64 ?? this.coverPhotoBase64,
    );
  }

  factory FarmModel.fromJson(Map<String, dynamic> json) {
    final pts = <LatLng>[];
    final rawGeo = json['boundary_geojson'];
    if (rawGeo != null) {
      try {
        final decoded = rawGeo is String ? jsonDecode(rawGeo) : rawGeo;
        if (decoded is Map<String, dynamic> && decoded['coordinates'] is List) {
          final ring = (decoded['coordinates'] as List).first;
          if (ring is List) {
            for (final pair in ring) {
              if (pair is List && pair.length >= 2) {
                pts.add(LatLng((pair[1] as num).toDouble(), (pair[0] as num).toDouble()));
              }
            }
          }
        }
      } catch (_) {}
    }

    return FarmModel(
      farmId: (json['farm_id'] ?? '').toString(),
      ownerId: (json['owner_id'] ?? '').toString(),
      farmName: (json['farm_name'] ?? 'Farm').toString(),
      region: (json['region'] ?? 'Deir_Alla').toString(),
      centerLat: (json['center_lat'] as num?)?.toDouble() ?? 32.19,
      centerLon: (json['center_lon'] as num?)?.toDouble() ?? 35.60,
      areaDunums: (json['area_dunums'] as num?)?.toDouble() ?? 10.0,
      cropType: (json['crop_type'] ?? 'Tomato').toString(),
      soilType: (json['soil_type'] ?? 'Sandy_Loam').toString(),
      irrigationType: (json['irrigation_type'] ?? 'Drip').toString(),
      boundaryPoints: pts,
      isLocked: json['is_locked'] == true,
      coverPhotoBase64: json['cover_photo_b64']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'farm_id': farmId,
        'owner_id': ownerId,
        'farm_name': farmName,
        'region': region,
        'center_lat': centerLat,
        'center_lon': centerLon,
        'area_dunums': areaDunums,
        'crop_type': cropType,
        'soil_type': soilType,
        'irrigation_type': irrigationType,
        'is_locked': isLocked,
        if (coverPhotoBase64 != null) 'cover_photo_b64': coverPhotoBase64,
        'boundary_geojson': boundaryPoints.isNotEmpty
            ? jsonEncode({
                'type': 'Polygon',
                'coordinates': [
                  [
                    ...boundaryPoints.map((p) => [p.longitude, p.latitude]),
                    [boundaryPoints.first.longitude, boundaryPoints.first.latitude],
                  ]
                ],
              })
            : null,
      };
}

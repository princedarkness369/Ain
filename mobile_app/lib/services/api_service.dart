import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import '../models/user_model.dart';
import '../models/farm_model.dart';
import '../models/telemetry_model.dart';
import '../models/diagnosis_model.dart';

class ApiConflictException implements Exception {
  final String message;
  final int statusCode;
  final String? conflictingFarmName;

  ApiConflictException(this.message, this.statusCode, {this.conflictingFarmName});

  @override
  String toString() => message;
}

class ApiService {
  static const String envBaseUrl =
      String.fromEnvironment('API_BASE_URL', defaultValue: 'https://jordans-eye.fly.dev');

  String baseUrl;
  String? authToken;

  ApiService({String? baseUrl, this.authToken}) : baseUrl = baseUrl ?? envBaseUrl;

  Map<String, String> _headers({bool jsonBody = true}) {
    final h = <String, String>{};
    if (jsonBody) h['Content-Type'] = 'application/json';
    if (authToken != null && authToken!.isNotEmpty) {
      h['Authorization'] = 'Bearer $authToken';
    }
    return h;
  }

  Uri _uri(String path, [Map<String, String>? query]) {
    final cleanBase = baseUrl.replaceAll(RegExp(r'/+$'), '');
    final uri = Uri.parse('$cleanBase$path');
    return query != null && query.isNotEmpty ? uri.replace(queryParameters: query) : uri;
  }

  Map<String, dynamic> _decodeJsonMap(http.Response resp) {
    final text = utf8.decode(resp.bodyBytes);
    if (text.trim().isEmpty) return <String, dynamic>{};
    try {
      final decoded = jsonDecode(text);
      if (decoded is Map<String, dynamic>) return decoded;
      return <String, dynamic>{'detail': text};
    } catch (_) {
      return <String, dynamic>{'detail': text};
    }
  }

  Future<UserModel> login(String identifier, String password) async {
    final cleanIdentifier = identifier.trim();
    if (cleanIdentifier.isEmpty || password.isEmpty) {
      throw Exception('Username or email and password are required');
    }
    final resp = await http.post(
      _uri('/api/auth/login'),
      headers: _headers(),
      body: jsonEncode({'identifier': cleanIdentifier, 'password': password}),
    ).timeout(const Duration(seconds: 20));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Login failed (${resp.statusCode})');
    }
    return UserModel.fromJson(body);
  }

  Future<UserModel> register({
    required String fullName,
    required String password,
    required String role,
    String? phone,
    String? email,
    String? assignedRegion,
    String? companyName,
  }) async {
    final resp = await http.post(
      _uri('/api/auth/register'),
      headers: _headers(),
      body: jsonEncode({
        'full_name': fullName,
        'password': password,
        'role': role,
        if (phone != null && phone.isNotEmpty) 'phone_number': phone,
        if (email != null && email.isNotEmpty) 'email': email,
        if (assignedRegion != null) 'assigned_region': assignedRegion,
        if (companyName != null && companyName.isNotEmpty) 'company_name': companyName,
      }),
    ).timeout(const Duration(seconds: 20));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Registration failed (${resp.statusCode})');
    }
    return UserModel.fromJson(body);
  }

  Future<List<FarmModel>> fetchFarms({String? userId}) async {
    final q = <String, String>{};
    if (userId != null && userId.isNotEmpty) q['user_id'] = userId;
    final resp = await http.get(_uri('/api/farms', q), headers: _headers())
        .timeout(const Duration(seconds: 20));
    final body = jsonDecode(utf8.decode(resp.bodyBytes));
    if (resp.statusCode >= 400) {
      throw Exception('Failed to load farms (${resp.statusCode})');
    }
    final List<dynamic> items = body is List
        ? body
        : (body is Map<String, dynamic> ? (body['farms'] ?? body['data'] ?? []) as List<dynamic> : []);
    return items.map((e) => FarmModel.fromJson(e as Map<String, dynamic>)).toList();
  }

  Future<List<Map<String, dynamic>>> fetchPublicFarmBoundaries() async {
    final resp = await http
        .get(_uri('/api/farms/public-names', {'include_zones': 'true'}), headers: _headers())
        .timeout(const Duration(seconds: 20));
    if (resp.statusCode >= 400) {
      throw Exception('Failed to load farm boundaries (${resp.statusCode})');
    }
    final body = jsonDecode(utf8.decode(resp.bodyBytes));
    if (body is List) {
      return body.whereType<Map<String, dynamic>>().toList();
    }
    return const [];
  }

  Future<void> checkFarmOverlap({
    required List<LatLng> corners,
    String? excludeFarmId,
  }) async {
    final resp = await http
        .post(
          _uri('/api/farms/check-overlap'),
          headers: _headers(),
          body: jsonEncode({
            'boundary_coords': corners.map((p) => [p.latitude, p.longitude]).toList(),
            if (excludeFarmId != null && excludeFarmId.isNotEmpty) 'exclude_farm_id': excludeFarmId,
          }),
        )
        .timeout(const Duration(seconds: 15));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode == 409 || resp.statusCode == 400) {
      throw ApiConflictException(
        (body['detail'] ?? 'Boundary overlap detected (${resp.statusCode})').toString(),
        resp.statusCode,
        conflictingFarmName: body['conflicting_farm_name']?.toString(),
      );
    }
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Overlap check failed (${resp.statusCode})');
    }
  }

  Future<FarmModel> createFarm({
    required String ownerId,
    required String farmName,
    required String region,
    required String cropType,
    required String soilType,
    required String irrigationType,
    required List<LatLng> corners,
  }) async {
    final avgLat = corners.map((c) => c.latitude).reduce((a, b) => a + b) / corners.length;
    final avgLon = corners.map((c) => c.longitude).reduce((a, b) => a + b) / corners.length;
    final resp = await http.post(
      _uri('/api/farms'),
      headers: _headers(),
      body: jsonEncode({
        'owner_id': ownerId,
        'farm_name': farmName,
        'region': region,
        'crop_type': cropType,
        'soil_type': soilType,
        'irrigation_type': irrigationType,
        'center_lat': avgLat,
        'center_lon': avgLon,
        'boundary_coords': corners.map((p) => [p.latitude, p.longitude]).toList(),
        'is_locked': true,
      }),
    ).timeout(const Duration(seconds: 25));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode == 409 || resp.statusCode == 400) {
      throw ApiConflictException(
        (body['detail'] ?? 'Create farm failed (${resp.statusCode})').toString(),
        resp.statusCode,
        conflictingFarmName: body['conflicting_farm_name']?.toString(),
      );
    }
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Create farm failed (${resp.statusCode})');
    }
    final farmObj = body['farm'] is Map<String, dynamic> ? body['farm'] as Map<String, dynamic> : body;
    return FarmModel.fromJson(farmObj);
  }

  Future<FarmModel> updateFarmAllowedFields({
    required String farmId,
    required String cropType,
    required String soilType,
    required String irrigationType,
    List<LatLng>? corners,
  }) async {
    final payload = <String, dynamic>{
      'crop_type': cropType,
      'soil_type': soilType,
      'irrigation_type': irrigationType,
    };
    if (corners != null && corners.length >= 3) {
      payload['boundary_coords'] = corners.map((p) => [p.latitude, p.longitude]).toList();
    }
    final resp = await http.put(
      _uri('/api/farms/$farmId'),
      headers: _headers(),
      body: jsonEncode(payload),
    ).timeout(const Duration(seconds: 25));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode == 409 || resp.statusCode == 400) {
      throw ApiConflictException(
        (body['detail'] ?? 'Update farm failed (${resp.statusCode})').toString(),
        resp.statusCode,
        conflictingFarmName: body['conflicting_farm_name']?.toString(),
      );
    }
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Update farm failed (${resp.statusCode})');
    }
    final farmObj = body['farm'] is Map<String, dynamic> ? body['farm'] as Map<String, dynamic> : body;
    return FarmModel.fromJson(farmObj);
  }

  Future<void> deleteFarm(String farmId) async {
    final resp = await http.delete(_uri('/api/farms/$farmId'), headers: _headers())
        .timeout(const Duration(seconds: 20));
    if (resp.statusCode >= 400) {
      throw Exception('Delete farm failed (${resp.statusCode})');
    }
  }

  Future<List<TelemetryModel>> fetchFarmTelemetry(String farmId, {String? role}) async {
    final q = <String, String>{};
    if (role != null && role.isNotEmpty) q['role'] = role;
    final resp = await http.get(_uri('/api/farms/$farmId/telemetry', q), headers: _headers())
        .timeout(const Duration(seconds: 60));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Telemetry unavailable');
    }
    final list = (body['telemetry'] ?? []) as List<dynamic>;
    return list.map((e) => TelemetryModel.fromJson(e as Map<String, dynamic>)).toList();
  }

  Future<Map<String, dynamic>> fetchPixelGrid({
    String? farmId,
    List<LatLng>? corners,
    double? centerLat,
    double? centerLon,
    String? region,
    String? cropType,
    String? irrigationType,
    String? role,
    String? horizonKey,
  }) async {
    final q = <String, String>{};
    if (role != null && role.isNotEmpty) q['role'] = role;
    final payload = <String, dynamic>{
      if (farmId != null && farmId.isNotEmpty) 'farm_id': farmId,
      if (corners != null && corners.length >= 3)
        'boundary_coords': corners.map((p) => [p.latitude, p.longitude]).toList(),
      if (centerLat != null) 'lat': centerLat,
      if (centerLon != null) 'lon': centerLon,
      if (region != null) 'region': region,
      if (cropType != null) 'crop_type': cropType,
      if (irrigationType != null) 'irrigation_type': irrigationType,
      if (role != null) 'role': role,
      if (horizonKey != null && horizonKey.isNotEmpty) 'horizon_key': horizonKey,
    };
    final resp = await http
        .post(_uri('/api/satellite/pixel-grid', q), headers: _headers(), body: jsonEncode(payload))
        .timeout(const Duration(seconds: 60));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode == 400 || resp.statusCode == 409) {
      throw ApiConflictException((body['detail'] ?? 'Invalid coordinates').toString(), resp.statusCode);
    }
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Pixel grid unavailable (${resp.statusCode})');
    }
    return body;
  }

  Future<DiagnosisModel> diagnoseLeaf({
    required File imageFile,
    required String farmId,
    required String cropType,
    double? soilMoisturePct,
    String? userId,
  }) async {
    final req = http.MultipartRequest('POST', _uri('/api/diagnose'));
    if (authToken != null && authToken!.isNotEmpty) {
      req.headers['Authorization'] = 'Bearer $authToken';
    }
    req.fields['farm_id'] = farmId;
    req.fields['crop_type'] = cropType;
    if (soilMoisturePct != null) {
      req.fields['soil_moisture_pct'] = soilMoisturePct.toString();
    }
    if (userId != null && userId.isNotEmpty) {
      req.fields['user_id'] = userId;
    }
    req.files.add(await http.MultipartFile.fromPath('file', imageFile.path));
    final streamed = await req.send().timeout(const Duration(seconds: 45));
    final resp = await http.Response.fromStream(streamed);
    final body = jsonDecode(utf8.decode(resp.bodyBytes)) as Map<String, dynamic>;
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Diagnosis failed (${resp.statusCode})');
    }
    return DiagnosisModel.fromJson(body);
  }

  Future<Map<String, dynamic>> analyzeLocation({
    required double lat,
    required double lon,
    String? farmId,
    String? region,
    String? role,
  }) async {
    final q = <String, String>{};
    if (role != null && role.isNotEmpty) q['role'] = role;
    final resp = await http.post(
      _uri('/api/satellite/analyze-location', q),
      headers: _headers(),
      body: jsonEncode({
        'lat': lat,
        'lon': lon,
        if (farmId != null && farmId.isNotEmpty) 'farm_id': farmId,
        if (region != null && region.isNotEmpty) 'region': region,
      }),
    ).timeout(const Duration(seconds: 90));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode == 400 || resp.statusCode == 409) {
      throw ApiConflictException((body['detail'] ?? 'Location rejected').toString(), resp.statusCode);
    }
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Satellite analysis unavailable (${resp.statusCode})');
    }
    return body;
  }

  Future<Map<String, dynamic>> updateProfile({
    String? userId,
    String? fullName,
    String? phoneNumber,
    String? email,
    String? assignedRegion,
    String? profilePhotoBase64,
    String? farmId,
    String? coverPhotoBase64,
  }) async {
    final resp = await http.patch(
      _uri('/api/auth/profile'),
      headers: _headers(),
      body: jsonEncode({
        if (userId != null && userId.isNotEmpty) 'user_id': userId,
        if (fullName != null && fullName.isNotEmpty) 'full_name': fullName,
        if (phoneNumber != null) 'phone_number': phoneNumber,
        if (email != null) 'email': email,
        if (assignedRegion != null) 'assigned_region': assignedRegion,
        if (profilePhotoBase64 != null) 'profile_photo_b64': profilePhotoBase64,
        if (farmId != null && farmId.isNotEmpty) 'farm_id': farmId,
        if (coverPhotoBase64 != null) 'cover_photo_b64': coverPhotoBase64,
      }),
    ).timeout(const Duration(seconds: 25));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'Profile update failed (${resp.statusCode})');
    }
    return body;
  }

  Future<Map<String, dynamic>> askAdvisor({
    required String message,
    String? farmId,
    String? region,
    String? basinName,
    String? cropType,
    String? soilType,
    String? irrigationType,
    double? soilMoisturePct,
    String? lang,
    String? userId,
    String? role,
  }) async {
    final resp = await http.post(
      _uri('/api/chat'),
      headers: _headers(),
      body: jsonEncode({
        'query': message,
        if (farmId != null) 'farm_id': farmId,
        if (region != null) 'region': region,
        if (basinName != null) 'basin_name': basinName,
        if (cropType != null) 'crop_type': cropType,
        if (soilType != null) 'soil_type': soilType,
        if (irrigationType != null) 'irrigation_type': irrigationType,
        if (soilMoisturePct != null) 'soil_moisture_pct': soilMoisturePct,
        if (lang != null) 'lang': lang,
        if (userId != null) 'user_id': userId,
        if (role != null) 'role': role,
      }),
    ).timeout(const Duration(seconds: 45));
    final body = _decodeJsonMap(resp);
    if (resp.statusCode >= 400) {
      throw Exception(body['detail'] ?? 'AI advisor unavailable');
    }
    return body;
  }

  Future<Uint8List> fetchFarmPdfReport({
    required String farmId,
    required String role,
    String lang = 'ar',
    String? startDate,
    String? endDate,
  }) async {
    final query = <String, String>{'role': role, 'lang': lang};
    if (startDate != null && startDate.isNotEmpty) query['start_date'] = startDate;
    if (endDate != null && endDate.isNotEmpty) query['end_date'] = endDate;
    final resp = await http.get(
      _uri('/api/farms/$farmId/report.pdf', query),
      headers: _headers(jsonBody: false),
    ).timeout(const Duration(seconds: 40));
    if (resp.statusCode >= 400) {
      throw Exception('PDF generation failed (${resp.statusCode})');
    }
    return resp.bodyBytes;
  }
}

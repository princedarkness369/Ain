import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'package:material_ui/material_ui.dart';
import 'package:latlong2/latlong.dart';
import '../core/l10n.dart';
import '../models/user_model.dart';
import '../models/farm_model.dart';
import '../models/telemetry_model.dart';
import '../models/diagnosis_model.dart';
import '../services/api_service.dart';
import '../services/storage_service.dart';
import '../services/notification_service.dart';
import '../services/pdf_service.dart';

class AppProvider extends ChangeNotifier {
  final StorageService _storage = StorageService();
  late ApiService _api;

  UserModel? user;
  String serverUrl = StorageService.defaultServerUrl;
  String lang = 'ar';
  bool isDarkMode = false;
  bool initialized = false;
  bool isLoading = false;
  bool isScanning = false;
  bool isOfflineTelemetry = false;
  String? errorMessage;

  List<FarmModel> farms = [];
  List<Map<String, dynamic>> allFarmBoundaries = [];
  FarmModel? activeFarm;
  List<TelemetryModel> telemetryHistory = [];
  List<Map<String, dynamic>> gridCells = [];
  Map<String, dynamic>? gridVigorSummary;
  Map<String, dynamic>? gridInterpretation;
  List<Map<String, dynamic>> forecastHorizons = [];
  String activeHorizonKey = '';
  Map<String, dynamic>? microWeather;
  Map<String, dynamic>? rainForecast;
  Map<String, dynamic>? safeSprayWindow;

  AppProvider() {
    _api = ApiService(baseUrl: serverUrl);
    _bootstrap();
  }

  String tr(String key) => AppL10n.t(lang, key);
  bool get isRtl => lang == 'ar';
  TelemetryModel? get latestTelemetry => telemetryHistory.isNotEmpty ? telemetryHistory.first : null;

  Future<void> _bootstrap() async {
    serverUrl = await _storage.getServerUrl();
    lang = await _storage.getLang();
    isDarkMode = await _storage.getDarkMode();
    user = await _storage.getUser();
    _api = ApiService(baseUrl: serverUrl, authToken: user?.token);

    await NotificationService.instance.init();

    if (user != null) {
      farms = await _storage.getCachedFarms();
      final savedFarmId = await _storage.getActiveFarmId();
      if (farms.isNotEmpty) {
        activeFarm = farms.firstWhere(
          (f) => f.farmId == savedFarmId,
          orElse: () => farms.first,
        );
        telemetryHistory = await _storage.getCachedTelemetry(activeFarm!.farmId);
        isOfflineTelemetry = telemetryHistory.isNotEmpty;
      }
      refreshFarms();
      refreshAllFarmBoundaries();
    }

    initialized = true;
    notifyListeners();
  }

  Future<void> setServerUrl(String url) async {
    serverUrl = url.trim().replaceAll(RegExp(r'/+$'), '');
    _api.baseUrl = serverUrl;
    await _storage.setServerUrl(serverUrl);
    notifyListeners();
  }

  Future<void> resetServerUrl() async {
    await _storage.resetServerUrl();
    serverUrl = StorageService.defaultServerUrl;
    _api.baseUrl = serverUrl;
    notifyListeners();
  }

  Future<void> toggleLanguage() async {
    lang = lang == 'ar' ? 'en' : 'ar';
    await _storage.setLang(lang);
    notifyListeners();
  }

  Future<void> toggleDarkMode() async {
    isDarkMode = !isDarkMode;
    await _storage.setDarkMode(isDarkMode);
    notifyListeners();
  }

  void clearError() {
    if (errorMessage != null) {
      errorMessage = null;
      notifyListeners();
    }
  }

  Future<bool> login(String identifier, String password) async {
    isLoading = true;
    errorMessage = null;
    notifyListeners();
    try {
      final loggedIn = await _api.login(identifier, password);
      user = loggedIn;
      _api.authToken = loggedIn.token;
      await _storage.saveUser(loggedIn);
      await refreshFarms();
      return true;
    } catch (e) {
      errorMessage = e.toString().replaceFirst('Exception: ', '');
      return false;
    } finally {
      isLoading = false;
      notifyListeners();
    }
  }

  Future<bool> register({
    required String fullName,
    required String password,
    required String role,
    String? phone,
    String? email,
    String? assignedRegion,
    String? companyName,
  }) async {
    isLoading = true;
    errorMessage = null;
    notifyListeners();
    try {
      final created = await _api.register(
        fullName: fullName,
        password: password,
        role: role,
        phone: phone,
        email: email,
        assignedRegion: assignedRegion,
        companyName: companyName,
      );
      user = created;
      _api.authToken = created.token;
      await _storage.saveUser(created);
      await refreshFarms();
      return true;
    } catch (e) {
      errorMessage = e.toString().replaceFirst('Exception: ', '');
      return false;
    } finally {
      isLoading = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    user = null;
    _api.authToken = null;
    farms = [];
    activeFarm = null;
    telemetryHistory = [];
    await _storage.saveUser(null);
    await _storage.setActiveFarmId(null);
    notifyListeners();
  }

  Future<void> refreshFarms() async {
    if (user == null) return;
    try {
      final remoteFarms = await _api.fetchFarms(userId: user!.userId);
      farms = remoteFarms;
      await _storage.saveCachedFarms(farms);
      if (farms.isNotEmpty) {
        final targetId = activeFarm?.farmId ?? await _storage.getActiveFarmId();
        activeFarm = farms.firstWhere(
          (f) => f.farmId == targetId,
          orElse: () => farms.first,
        );
        await _storage.setActiveFarmId(activeFarm!.farmId);
        await refreshTelemetry();
      } else {
        activeFarm = null;
        telemetryHistory = [];
      }
      await refreshAllFarmBoundaries();
      notifyListeners();
    } catch (_) {
      // Retain offline cached farms cleanly
    }
  }

  Future<void> selectFarm(FarmModel farm) async {
    activeFarm = farm;
    await _storage.setActiveFarmId(farm.farmId);
    telemetryHistory = await _storage.getCachedTelemetry(farm.farmId);
    isOfflineTelemetry = telemetryHistory.isNotEmpty;
    gridCells = [];
    gridVigorSummary = null;
    gridInterpretation = null;
    forecastHorizons = [];
    activeHorizonKey = '';
    microWeather = null;
    rainForecast = null;
    safeSprayWindow = null;
    notifyListeners();
    await refreshTelemetry();
  }

  Future<void> refreshTelemetry() async {
    final farm = activeFarm;
    if (farm == null) return;
    final role = user?.role ?? 'farmer';
    try {
      final fresh = await _api.fetchFarmTelemetry(farm.farmId, role: role);
      if (fresh.isNotEmpty && activeFarm?.farmId == farm.farmId) {
        telemetryHistory = fresh;
        isOfflineTelemetry = false;
        await _storage.saveCachedTelemetry(farm.farmId, fresh);
        final latest = fresh.first;
        if (latest.isHighDroughtRisk || latest.recommendedWaterM3PerDunum > 0) {
          await NotificationService.instance.showDroughtAlert(
            farmName: farm.farmName,
            droughtClass: latest.droughtRiskClass,
            recommendedWaterM3: latest.recommendedWaterM3PerDunum,
          );
        }
        notifyListeners();
      }
    } catch (_) {
      final cached = await _storage.getCachedTelemetry(farm.farmId);
      if (cached.isNotEmpty && activeFarm?.farmId == farm.farmId) {
        telemetryHistory = cached;
        isOfflineTelemetry = true;
        notifyListeners();
      }
    }

    // Always auto-fetch live satellite analysis + 10m pixel grid on login and farm switch
    await Future.wait([
      scanActiveFarm(silent: true),
      refreshPixelGrid(),
    ]);
  }

  double? _tryDouble(dynamic val) {
    if (val is num) return val.toDouble();
    if (val == null) return null;
    return double.tryParse(val.toString());
  }

  TelemetryModel _telemetryFromAnalyzeResponse(Map<String, dynamic> res) {
    final fvars = (res['forecasted_variables'] is Map<String, dynamic>)
        ? res['forecasted_variables'] as Map<String, dynamic>
        : <String, dynamic>{};
    final ovars = (res['observed_variables'] is Map<String, dynamic>)
        ? res['observed_variables'] as Map<String, dynamic>
        : <String, dynamic>{};
    final smPctDirect = _tryDouble(res['soil_moisture_pct']);
    final rawSmFrac = _tryDouble(fvars['Soil_Moisture'] ?? ovars['Soil_Moisture']);
    final rawWater = res['daily_water_liters_per_m2'] ?? res['recommended_water_m3_per_dunum'];
    final rawTemp = ovars['Temperature'] ?? fvars['Temperature'] ?? res['temperature'];

    return TelemetryModel.fromJson({
      'date': (res['observed_at_local'] ?? res['observed_at_utc'] ?? DateTime.now().toIso8601String()).toString(),
      'vci': _tryDouble(fvars['VCI']) ?? _tryDouble(res['canopy_health_score']) ?? 60.0,
      'ndvi': _tryDouble(fvars['NDVI']) ?? 0.45,
      'ndwi': _tryDouble(fvars['NDWI']) ?? 0.0,
      if (smPctDirect != null) 'soil_moisture_pct': smPctDirect,
      if (smPctDirect == null && rawSmFrac != null) 'soil_moisture': rawSmFrac,
      'temperature': _tryDouble(rawTemp) ?? 24.0,
      'et0_fao': _tryDouble(res['evapotranspiration_et0']) ?? 4.0,
      'recommended_water_m3_per_dunum': _tryDouble(rawWater) ?? 0.0,
      'daily_water_liters_per_m2': _tryDouble(rawWater),
      'drought_risk_class': (res['predicted_drought_class'] ?? 'Normal_Condition').toString(),
      'drought_color_hex': res['drought_color_hex']?.toString(),
      'status_key': res['status_key']?.toString(),
      'canopy_health_tier': res['canopy_health_tier']?.toString(),
      'canopy_health_tier_ar': res['canopy_health_tier_ar']?.toString(),
      'canopy_health_explanation_ar': res['canopy_health_explanation_ar']?.toString(),
      'canopy_health_explanation_en': res['canopy_health_explanation_en']?.toString(),
      'root_moisture_explanation_ar': res['root_moisture_explanation_ar']?.toString(),
      'root_moisture_explanation_en': res['root_moisture_explanation_en']?.toString(),
      'daily_water_explanation_ar': res['daily_water_explanation_ar']?.toString(),
      'daily_water_explanation_en': res['daily_water_explanation_en']?.toString(),
      if (res['micro_weather'] is Map<String, dynamic>) 'micro_weather': res['micro_weather'],
      if (res['rain_forecast'] is Map<String, dynamic>) 'rain_forecast': res['rain_forecast'],
      if (res['safe_spray_window'] is Map<String, dynamic>) 'safe_spray_window': res['safe_spray_window'],
    });
  }

  void _syncWeatherPayload(Map<String, dynamic> res) {
    if (res['micro_weather'] is Map<String, dynamic>) {
      microWeather = res['micro_weather'] as Map<String, dynamic>;
    }
    if (res['rain_forecast'] is Map<String, dynamic>) {
      rainForecast = res['rain_forecast'] as Map<String, dynamic>;
    }
    if (res['safe_spray_window'] is Map<String, dynamic>) {
      safeSprayWindow = res['safe_spray_window'] as Map<String, dynamic>;
    }
    if (res['forecast_horizons'] is List) {
      forecastHorizons = (res['forecast_horizons'] as List)
          .whereType<Map<String, dynamic>>()
          .toList();
    }
    final hk = res['horizon_key']?.toString() ?? '';
    if (hk.isNotEmpty) {
      activeHorizonKey = hk;
    } else if (activeHorizonKey.isEmpty && forecastHorizons.isNotEmpty) {
      activeHorizonKey = forecastHorizons.first['key']?.toString() ?? '';
    }
  }

  Future<void> scanActiveFarm({bool silent = false}) async {
    final farm = activeFarm;
    if (farm == null) return;
    isScanning = true;
    notifyListeners();
    try {
      final res = await _api.analyzeLocation(
        lat: farm.centerLat,
        lon: farm.centerLon,
        farmId: farm.farmId,
        region: farm.region,
        role: user?.role ?? 'farmer',
      );
      final liveModel = _telemetryFromAnalyzeResponse(res);
      _syncWeatherPayload(res);
      telemetryHistory = [liveModel, ...telemetryHistory.where((t) => t.date != liveModel.date)].take(20).toList();
      isOfflineTelemetry = false;
      await _storage.saveCachedTelemetry(farm.farmId, telemetryHistory);
      if (!silent) {
        await refreshPixelGrid();
      }
    } catch (_) {
      // Keep cached telemetry if offline
    } finally {
      isScanning = false;
      notifyListeners();
    }
  }

  Future<void> updateProfile({
    String? fullName,
    String? phoneNumber,
    String? email,
    String? assignedRegion,
    String? profilePhotoBase64,
    String? coverPhotoBase64,
  }) async {
    final currentUser = user;
    if (currentUser == null) return;
    isLoading = true;
    errorMessage = null;
    notifyListeners();
    try {
      final res = await _api.updateProfile(
        userId: currentUser.userId,
        fullName: fullName,
        phoneNumber: phoneNumber,
        email: email,
        assignedRegion: assignedRegion,
        profilePhotoBase64: profilePhotoBase64,
        farmId: activeFarm?.farmId,
        coverPhotoBase64: coverPhotoBase64,
      );
      if (res['user'] is Map<String, dynamic>) {
        final merged = Map<String, dynamic>.from(res['user'] as Map<String, dynamic>);
        merged['token'] = currentUser.token;
        user = UserModel.fromJson(merged);
      } else {
        user = currentUser.copyWith(
          fullName: fullName,
          phoneNumber: phoneNumber,
          email: email,
          assignedRegion: assignedRegion,
          profilePhotoBase64: profilePhotoBase64,
        );
      }
      await _storage.saveUser(user);
      if (res['farm'] is Map<String, dynamic>) {
        final serverFarm = FarmModel.fromJson(res['farm'] as Map<String, dynamic>);
        activeFarm = serverFarm;
        farms = farms.map((f) => f.farmId == serverFarm.farmId ? serverFarm : f).toList();
        await _storage.saveCachedFarms(farms);
      } else if (coverPhotoBase64 != null && activeFarm != null) {
        final updatedFarm = activeFarm!.copyWith(coverPhotoBase64: coverPhotoBase64);
        activeFarm = updatedFarm;
        farms = farms.map((f) => f.farmId == updatedFarm.farmId ? updatedFarm : f).toList();
        await _storage.saveCachedFarms(farms);
      }
    } catch (e) {
      // Persist locally even if server temporarily unreachable while surfacing clear feedback if not network
      user = currentUser.copyWith(
        fullName: fullName,
        phoneNumber: phoneNumber,
        email: email,
        assignedRegion: assignedRegion,
        profilePhotoBase64: profilePhotoBase64,
      );
      await _storage.saveUser(user);
      if (coverPhotoBase64 != null && activeFarm != null) {
        final updatedFarm = activeFarm!.copyWith(coverPhotoBase64: coverPhotoBase64);
        activeFarm = updatedFarm;
        farms = farms.map((f) => f.farmId == updatedFarm.farmId ? updatedFarm : f).toList();
        await _storage.saveCachedFarms(farms);
      }
      errorMessage = e.toString().replaceFirst('Exception: ', '');
      rethrow;
    } finally {
      isLoading = false;
      notifyListeners();
    }
  }

  Future<void> setForecastHorizon(String horizonKey) async {
    activeHorizonKey = horizonKey;
    notifyListeners();
    await refreshPixelGrid(horizonKey: horizonKey);
  }

  Future<void> refreshPixelGrid({String? horizonKey}) async {
    final farm = activeFarm;
    if (farm == null) {
      gridCells = [];
      gridVigorSummary = null;
      gridInterpretation = null;
      return;
    }
    final targetHorizon = horizonKey ?? (activeHorizonKey.isNotEmpty ? activeHorizonKey : null);
    try {
      final res = await _api.fetchPixelGrid(
        farmId: farm.farmId,
        corners: farm.boundaryPoints.length >= 3 ? farm.boundaryPoints : null,
        centerLat: farm.centerLat,
        centerLon: farm.centerLon,
        region: farm.region,
        cropType: farm.cropType,
        irrigationType: farm.irrigationType,
        role: user?.role ?? 'farmer',
        horizonKey: targetHorizon,
      );
      _syncWeatherPayload(res);
      final rawCells = (res['cells'] ?? res['pixels']) as List<dynamic>? ?? [];
      gridCells = rawCells.whereType<Map<String, dynamic>>().toList();
      gridVigorSummary = res['vigor_summary'] is Map<String, dynamic>
          ? res['vigor_summary'] as Map<String, dynamic>
          : null;
      gridInterpretation = res['plain_language_interpretation'] is Map<String, dynamic>
          ? res['plain_language_interpretation'] as Map<String, dynamic>
          : null;
      notifyListeners();
    } catch (_) {
      // Retain existing gridCells on offline fallback
    }
  }

  Future<void> refreshAllFarmBoundaries() async {
    final Map<String, Map<String, dynamic>> byId = {};
    for (final f in farms) {
      if (f.boundaryPoints.length >= 3) {
        byId[f.farmId] = {
          'farm_id': f.farmId,
          'farm_name': f.farmName,
          'points': f.boundaryPoints,
        };
      }
    }
    try {
      final remote = await _api.fetchPublicFarmBoundaries();
      for (final item in remote) {
        final fid = (item['farm_id'] ?? '').toString();
        final fname = (item['farm_name'] ?? fid).toString();
        final rawGeo = item['boundary_geojson'];
        if (fid.isEmpty || rawGeo == null) continue;
        final pts = _parseGeoJsonPoints(rawGeo);
        if (pts.length >= 3) {
          byId[fid] = {
            'farm_id': fid,
            'farm_name': fname,
            'points': pts,
          };
        }
      }
    } catch (_) {}
    allFarmBoundaries = byId.values.toList();
    notifyListeners();
  }

  List<LatLng> _parseGeoJsonPoints(dynamic raw) {
    try {
      final decoded = raw is String ? jsonDecode(raw) : raw;
      if (decoded is Map && decoded['type'] == 'Polygon' && decoded['coordinates'] is List) {
        final rings = decoded['coordinates'] as List;
        if (rings.isNotEmpty && rings[0] is List) {
          final ring = rings[0] as List;
          final pts = <LatLng>[];
          for (final c in ring) {
            if (c is List && c.length >= 2) {
              pts.add(LatLng((c[1] as num).toDouble(), (c[0] as num).toDouble()));
            }
          }
          if (pts.length > 3 &&
              (pts.first.latitude - pts.last.latitude).abs() < 1e-9 &&
              (pts.first.longitude - pts.last.longitude).abs() < 1e-9) {
            pts.removeLast();
          }
          return pts;
        }
      }
    } catch (_) {}
    return const [];
  }

  bool _pointInPoly(double px, double py, List<List<double>> poly) {
    bool inside = false;
    final n = poly.length;
    for (int i = 0, j = n - 1; i < n; j = i++) {
      final xi = poly[i][0], yi = poly[i][1];
      final xj = poly[j][0], yj = poly[j][1];
      final denom = (yj - yi).abs() > 1e-12 ? (yj - yi) : 1e-12;
      if (((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / denom + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  double _pointToSegDistM(double px, double py, double ax, double ay, double bx, double by) {
    final dx = bx - ax;
    final dy = by - ay;
    final lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-9) return math.sqrt((px - ax) * (px - ax) + (py - ay) * (py - ay));
    final t = math.max(0.0, math.min(1.0, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    final projX = ax + t * dx;
    final projY = ay + t * dy;
    return math.sqrt((px - projX) * (px - projX) + (py - projY) * (py - projY));
  }

  int _orient(double ax, double ay, double bx, double by, double cx, double cy) {
    final v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (v.abs() <= 1e-9) return 0;
    return v > 0 ? 1 : -1;
  }

  bool _onSeg(double px, double py, double ax, double ay, double bx, double by) {
    return px >= math.min(ax, bx) - 1e-6 &&
        px <= math.max(ax, bx) + 1e-6 &&
        py >= math.min(ay, by) - 1e-6 &&
        py <= math.max(ay, by) + 1e-6;
  }

  bool _segCross(List<double> a1, List<double> a2, List<double> b1, List<double> b2) {
    final ax1 = a1[0], ay1 = a1[1], ax2 = a2[0], ay2 = a2[1];
    final bx1 = b1[0], by1 = b1[1], bx2 = b2[0], by2 = b2[1];
    if (math.max(ax1, ax2) < math.min(bx1, bx2) - 1e-6 || math.max(bx1, bx2) < math.min(ax1, ax2) - 1e-6) return false;
    if (math.max(ay1, ay2) < math.min(by1, by2) - 1e-6 || math.max(by1, by2) < math.min(ay1, ay2) - 1e-6) return false;
    final o1 = _orient(ax1, ay1, ax2, ay2, bx1, by1);
    final o2 = _orient(ax1, ay1, ax2, ay2, bx2, by2);
    final o3 = _orient(bx1, by1, bx2, by2, ax1, ay1);
    final o4 = _orient(bx1, by1, bx2, by2, ax2, ay2);
    if (o1 != o2 && o3 != o4) return true;
    if (o1 == 0 && _onSeg(bx1, by1, ax1, ay1, ax2, ay2)) return true;
    if (o2 == 0 && _onSeg(bx2, by2, ax1, ay1, ax2, ay2)) return true;
    if (o3 == 0 && _onSeg(ax1, ay1, bx1, by1, bx2, by2)) return true;
    if (o4 == 0 && _onSeg(ax2, ay2, bx1, by1, bx2, by2)) return true;
    return false;
  }

  bool _polygonsConflictLocal(List<LatLng> ptsA, List<LatLng> ptsB, {double minClearanceM = 5.0}) {
    if (ptsA.length < 3 || ptsB.length < 3) return false;
    final refLat = ptsA.map((p) => p.latitude).reduce((a, b) => a + b) / ptsA.length;
    final refLon = ptsA.map((p) => p.longitude).reduce((a, b) => a + b) / ptsA.length;
    const mLat = 111320.0;
    final mLon = 111320.0 * math.max(0.2, math.cos(refLat * math.pi / 180.0));
    final xyA = ptsA.map((p) => [(p.longitude - refLon) * mLon, (p.latitude - refLat) * mLat]).toList();
    final xyB = ptsB.map((p) => [(p.longitude - refLon) * mLon, (p.latitude - refLat) * mLat]).toList();

    for (final pt in xyA) {
      if (_pointInPoly(pt[0], pt[1], xyB)) return true;
      for (int j = 0; j < xyB.length; j++) {
        final a = xyB[j], b = xyB[(j + 1) % xyB.length];
        if (_pointToSegDistM(pt[0], pt[1], a[0], a[1], b[0], b[1]) < minClearanceM) return true;
      }
    }
    for (final pt in xyB) {
      if (_pointInPoly(pt[0], pt[1], xyA)) return true;
      for (int i = 0; i < xyA.length; i++) {
        final a = xyA[i], b = xyA[(i + 1) % xyA.length];
        if (_pointToSegDistM(pt[0], pt[1], a[0], a[1], b[0], b[1]) < minClearanceM) return true;
      }
    }
    final cxA = xyA.map((p) => p[0]).reduce((a, b) => a + b) / xyA.length;
    final cyA = xyA.map((p) => p[1]).reduce((a, b) => a + b) / xyA.length;
    if (_pointInPoly(cxA, cyA, xyB)) return true;
    final cxB = xyB.map((p) => p[0]).reduce((a, b) => a + b) / xyB.length;
    final cyB = xyB.map((p) => p[1]).reduce((a, b) => a + b) / xyB.length;
    if (_pointInPoly(cxB, cyB, xyA)) return true;

    for (int i = 0; i < xyA.length; i++) {
      final a1 = xyA[i], a2 = xyA[(i + 1) % xyA.length];
      for (int j = 0; j < xyB.length; j++) {
        final b1 = xyB[j], b2 = xyB[(j + 1) % xyB.length];
        if (_segCross(a1, a2, b1, b2)) return true;
      }
    }
    return false;
  }

  String _overlapConflictMessage(String? farmName) {
    final label = (farmName ?? '').trim().isNotEmpty
        ? farmName!.trim()
        : (lang == 'ar' ? 'مزرعة مسجلة' : 'existing farm');
    return lang == 'ar'
        ? 'تتعارض الحدود المحددة مع ملكية مزرعة مسجلة مسبقاً ($label). تم إلغاء الطلب والتحديد بالكامل.'
        : 'The selected boundaries conflict with an already registered farm ($label). The request and selection have been completely cancelled.';
  }

  Future<String?> verifyDraftBoundaryNoOverlap(List<LatLng> corners, {String? excludeFarmId}) async {
    if (corners.length < 3) return null;
    for (final pt in corners) {
      if (pt.latitude < 29.18 || pt.latitude > 33.38 || pt.longitude < 34.95 || pt.longitude > 39.30) {
        return tr('jordan_only_alert');
      }
    }
    for (final parcel in allFarmBoundaries) {
      final fid = (parcel['farm_id'] ?? '').toString();
      if (excludeFarmId != null && excludeFarmId.isNotEmpty && fid == excludeFarmId) continue;
      final pts = parcel['points'];
      if (pts is List<LatLng> && _polygonsConflictLocal(corners, pts)) {
        return _overlapConflictMessage(parcel['farm_name']?.toString());
      }
    }
    try {
      await _api.checkFarmOverlap(corners: corners, excludeFarmId: excludeFarmId);
      return null;
    } on ApiConflictException catch (ce) {
      return ce.message;
    } catch (_) {
      return null;
    }
  }

  Future<void> addFarmFromMap({
    required String farmName,
    required String region,
    required String cropType,
    required String soilType,
    required String irrigationType,
    required List<LatLng> corners,
  }) async {
    if (user == null) return;
    final created = await _api.createFarm(
      ownerId: user!.userId,
      farmName: farmName,
      region: region,
      cropType: cropType,
      soilType: soilType,
      irrigationType: irrigationType,
      corners: corners,
    );
    await refreshFarms();
    activeFarm = farms.firstWhere((f) => f.farmId == created.farmId, orElse: () => created);
    await _storage.setActiveFarmId(activeFarm!.farmId);
    await refreshTelemetry();
    notifyListeners();
  }

  Future<void> updateActiveFarm({
    required String cropType,
    required String soilType,
    required String irrigationType,
    List<LatLng>? corners,
  }) async {
    if (activeFarm == null) return;
    final updated = await _api.updateFarmAllowedFields(
      farmId: activeFarm!.farmId,
      cropType: cropType,
      soilType: soilType,
      irrigationType: irrigationType,
      corners: corners,
    );
    activeFarm = updated;
    await refreshFarms();
    notifyListeners();
  }

  Future<void> deleteActiveFarm() async {
    if (activeFarm == null) return;
    final id = activeFarm!.farmId;
    await _api.deleteFarm(id);
    farms.removeWhere((f) => f.farmId == id);
    activeFarm = farms.isNotEmpty ? farms.first : null;
    await _storage.saveCachedFarms(farms);
    await _storage.setActiveFarmId(activeFarm?.farmId);
    telemetryHistory = activeFarm != null ? await _storage.getCachedTelemetry(activeFarm!.farmId) : [];
    notifyListeners();
  }

  Future<DiagnosisModel> diagnoseLeaf(File imageFile) async {
    final farm = activeFarm;
    if (farm == null) {
      throw Exception('Please select or add a farm first.');
    }
    return _api.diagnoseLeaf(
      imageFile: imageFile,
      farmId: farm.farmId,
      cropType: farm.cropType,
      soilMoisturePct: latestTelemetry?.soilMoisturePct,
      userId: user?.userId,
    );
  }

  Future<Map<String, dynamic>> askAdvisor(String message) async {
    return _api.askAdvisor(
      message: message,
      farmId: activeFarm?.farmId,
      region: activeFarm?.region ?? user?.assignedRegion,
      basinName: activeFarm?.region ?? user?.assignedRegion,
      cropType: activeFarm?.cropType,
      soilType: activeFarm?.soilType,
      irrigationType: activeFarm?.irrigationType,
      soilMoisturePct: latestTelemetry?.soilMoisturePct,
      lang: lang,
      userId: user?.userId,
      role: user?.role,
    );
  }

  Future<void> openRolePdfReport({
    String lang = 'ar',
    String? startDate,
    String? endDate,
  }) async {
    final farm = activeFarm;
    final currentUser = user;
    if (farm == null || currentUser == null) {
      throw Exception('Select a farm first.');
    }
    final bytes = await _api.fetchFarmPdfReport(
      farmId: farm.farmId,
      role: currentUser.role,
      lang: lang,
      startDate: startDate,
      endDate: endDate,
    );
    await PdfService.openPdfBytes(
      bytes,
      'jordans_eye_${farm.farmId}_${currentUser.role}_${lang}_report.pdf',
    );
  }
}

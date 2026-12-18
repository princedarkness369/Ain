import 'dart:convert';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:shared_preferences/shared_preferences.dart';
import '../models/user_model.dart';
import '../models/farm_model.dart';
import '../models/telemetry_model.dart';

class StorageService {
  static const String _kServerUrl = 'je_server_url';
  static const String _kLang = 'je_lang';
  static const String _kDark = 'je_dark_mode';
  static const String _kUser = 'je_user_json';
  static const String _kFarms = 'je_cached_farms';
  static const String _kActiveFarmId = 'je_active_farm_id';
  static const String _kTelemetryPrefix = 'je_cached_telemetry_';

  static String get defaultServerUrl {
    const envUrl = String.fromEnvironment('API_BASE_URL', defaultValue: '');
    if (envUrl.isNotEmpty) return envUrl;
    return kIsWeb ? 'http://127.0.0.1:8000' : 'http://10.0.2.2:8000';
  }

  Future<String> getServerUrl() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kServerUrl) ?? defaultServerUrl;
  }

  Future<void> setServerUrl(String url) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kServerUrl, url.trim().replaceAll(RegExp(r'/+$'), ''));
  }

  Future<void> resetServerUrl() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kServerUrl);
  }

  Future<String> getLang() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kLang) ?? 'ar';
  }

  Future<void> setLang(String lang) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kLang, lang);
  }

  Future<bool> getDarkMode() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getBool(_kDark) ?? false;
  }

  Future<void> setDarkMode(bool isDark) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_kDark, isDark);
  }

  Future<UserModel?> getUser() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_kUser);
    if (raw == null || raw.isEmpty) return null;
    try {
      return UserModel.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  Future<void> saveUser(UserModel? user) async {
    final prefs = await SharedPreferences.getInstance();
    if (user == null) {
      await prefs.remove(_kUser);
    } else {
      await prefs.setString(_kUser, jsonEncode(user.toJson()));
    }
  }

  Future<List<FarmModel>> getCachedFarms() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_kFarms);
    if (raw == null || raw.isEmpty) return [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list.map((e) => FarmModel.fromJson(e as Map<String, dynamic>)).toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> saveCachedFarms(List<FarmModel> farms) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kFarms, jsonEncode(farms.map((f) => f.toJson()).toList()));
  }

  Future<String?> getActiveFarmId() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kActiveFarmId);
  }

  Future<void> setActiveFarmId(String? farmId) async {
    final prefs = await SharedPreferences.getInstance();
    if (farmId == null) {
      await prefs.remove(_kActiveFarmId);
    } else {
      await prefs.setString(_kActiveFarmId, farmId);
    }
  }

  Future<List<TelemetryModel>> getCachedTelemetry(String farmId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('$_kTelemetryPrefix$farmId');
    if (raw == null || raw.isEmpty) return [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list.map((e) => TelemetryModel.fromJson(e as Map<String, dynamic>)).toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> saveCachedTelemetry(String farmId, List<TelemetryModel> rows) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      '$_kTelemetryPrefix$farmId',
      jsonEncode(rows.map((r) => r.toJson()).toList()),
    );
  }
}

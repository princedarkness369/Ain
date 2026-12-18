class TelemetryModel {
  final String date;
  final double vci;
  final double ndvi;
  final double ndwi;
  final double soilMoisturePct;
  final double temperature;
  final double et0Fao;
  final double recommendedWaterM3PerDunum;
  final String droughtRiskClass;
  final String? droughtColorHex;
  final String? statusKey;
  final String? canopyHealthTier;
  final String? canopyHealthTierAr;
  final String? canopyHealthExplanationAr;
  final String? canopyHealthExplanationEn;
  final String? rootMoistureExplanationAr;
  final String? rootMoistureExplanationEn;
  final double? dailyWaterLitersPerM2;
  final String? dailyWaterExplanationAr;
  final String? dailyWaterExplanationEn;
  final double? expectedRainMm;
  final double? expectedRainCm;
  final double? windSpeedMs;
  final double? cloudCoverPct;
  final double? relativeHumidityPct;
  final double? dewPointC;
  final String? rainOnsetAr;
  final String? rainOnsetEn;
  final double? rainCloudAreaKm2;
  final bool? safeSprayOk;
  final String? safeSprayWindowAr;
  final String? safeSprayWindowEn;

  const TelemetryModel({
    required this.date,
    required this.vci,
    required this.ndvi,
    required this.ndwi,
    required this.soilMoisturePct,
    required this.temperature,
    required this.et0Fao,
    required this.recommendedWaterM3PerDunum,
    required this.droughtRiskClass,
    this.droughtColorHex,
    this.statusKey,
    this.canopyHealthTier,
    this.canopyHealthTierAr,
    this.canopyHealthExplanationAr,
    this.canopyHealthExplanationEn,
    this.rootMoistureExplanationAr,
    this.rootMoistureExplanationEn,
    this.dailyWaterLitersPerM2,
    this.dailyWaterExplanationAr,
    this.dailyWaterExplanationEn,
    this.expectedRainMm,
    this.expectedRainCm,
    this.windSpeedMs,
    this.cloudCoverPct,
    this.relativeHumidityPct,
    this.dewPointC,
    this.rainOnsetAr,
    this.rainOnsetEn,
    this.rainCloudAreaKm2,
    this.safeSprayOk,
    this.safeSprayWindowAr,
    this.safeSprayWindowEn,
  });

  factory TelemetryModel.fromJson(Map<String, dynamic> json) {
    final directPct = (json['soil_moisture_pct'] as num?)?.toDouble() ??
        (json['root_zone_moisture_pct'] as num?)?.toDouble();
    final double smPct;
    if (directPct != null) {
      smPct = directPct;
    } else {
      final smRaw = (json['soil_moisture'] as num?)?.toDouble() ?? 0.0;
      smPct = (smRaw <= 1.0 && smRaw > 0.0) ? smRaw * 100.0 : smRaw;
    }
    final recWater = (json['recommended_water_m3_per_dunum'] as num?)?.toDouble() ??
        (json['daily_water_liters_per_m2'] as num?)?.toDouble() ??
        0.0;
    final vciVal = (json['vci'] as num?)?.toDouble() ??
        (json['canopy_health_score'] as num?)?.toDouble() ??
        0.0;
    final mw = json['micro_weather'] is Map<String, dynamic>
        ? json['micro_weather'] as Map<String, dynamic>
        : const <String, dynamic>{};
    final rf = json['rain_forecast'] is Map<String, dynamic>
        ? json['rain_forecast'] as Map<String, dynamic>
        : const <String, dynamic>{};
    final sp = json['safe_spray_window'] is Map<String, dynamic>
        ? json['safe_spray_window'] as Map<String, dynamic>
        : const <String, dynamic>{};
    final rainMmVal = (json['expected_rain_mm'] as num?)?.toDouble() ??
        (mw['expected_rain_mm'] as num?)?.toDouble() ??
        (rf['expected_rain_mm'] as num?)?.toDouble();
    final rainCmVal = (json['expected_rain_cm'] as num?)?.toDouble() ??
        (mw['expected_rain_cm'] as num?)?.toDouble() ??
        (rf['expected_rain_cm'] as num?)?.toDouble() ??
        (rainMmVal != null ? double.parse((rainMmVal / 10.0).toStringAsFixed(2)) : null);
    return TelemetryModel(
      date: (json['date'] ?? json['observed_at'] ?? '').toString(),
      vci: vciVal,
      ndvi: (json['ndvi'] as num?)?.toDouble() ?? 0.0,
      ndwi: (json['ndwi'] as num?)?.toDouble() ?? 0.0,
      soilMoisturePct: double.parse(smPct.toStringAsFixed(1)),
      temperature: (json['temperature'] as num?)?.toDouble() ?? 0.0,
      et0Fao: (json['et0_fao'] as num?)?.toDouble() ?? 0.0,
      recommendedWaterM3PerDunum: recWater,
      droughtRiskClass: (json['drought_risk_class'] ?? 'Normal_Condition').toString(),
      droughtColorHex: json['drought_color_hex']?.toString(),
      statusKey: json['status_key']?.toString(),
      canopyHealthTier: json['canopy_health_tier']?.toString(),
      canopyHealthTierAr: json['canopy_health_tier_ar']?.toString(),
      canopyHealthExplanationAr: json['canopy_health_explanation_ar']?.toString(),
      canopyHealthExplanationEn: json['canopy_health_explanation_en']?.toString(),
      rootMoistureExplanationAr: json['root_moisture_explanation_ar']?.toString(),
      rootMoistureExplanationEn: json['root_moisture_explanation_en']?.toString(),
      dailyWaterLitersPerM2: (json['daily_water_liters_per_m2'] as num?)?.toDouble(),
      dailyWaterExplanationAr: json['daily_water_explanation_ar']?.toString(),
      dailyWaterExplanationEn: json['daily_water_explanation_en']?.toString(),
      expectedRainMm: rainMmVal,
      expectedRainCm: rainCmVal,
      windSpeedMs: (json['wind_speed_ms'] as num?)?.toDouble() ?? (mw['wind_speed_ms'] as num?)?.toDouble(),
      cloudCoverPct: (json['cloud_cover_pct'] as num?)?.toDouble() ?? (mw['cloud_cover_pct'] as num?)?.toDouble(),
      relativeHumidityPct: (json['relative_humidity_pct'] as num?)?.toDouble() ?? (mw['relative_humidity_pct'] as num?)?.toDouble(),
      dewPointC: (json['dew_point_c'] as num?)?.toDouble() ?? (mw['dew_point_c'] as num?)?.toDouble(),
      rainOnsetAr: (json['rain_onset_ar'] ?? rf['onset_ar'])?.toString(),
      rainOnsetEn: (json['rain_onset_en'] ?? rf['onset_en'])?.toString(),
      rainCloudAreaKm2: (json['rain_cloud_area_km2'] as num?)?.toDouble() ?? (rf['rain_cloud_area_km2'] as num?)?.toDouble(),
      safeSprayOk: (json['safe_spray_ok'] as bool?) ?? (sp['is_safe'] as bool?),
      safeSprayWindowAr: (json['safe_spray_window_ar'] ?? sp['summary_ar'])?.toString(),
      safeSprayWindowEn: (json['safe_spray_window_en'] ?? sp['summary_en'])?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'date': date,
        'vci': vci,
        'ndvi': ndvi,
        'ndwi': ndwi,
        'soil_moisture': soilMoisturePct,
        'temperature': temperature,
        'et0_fao': et0Fao,
        'recommended_water_m3_per_dunum': recommendedWaterM3PerDunum,
        'drought_risk_class': droughtRiskClass,
        if (droughtColorHex != null) 'drought_color_hex': droughtColorHex,
        if (statusKey != null) 'status_key': statusKey,
        if (canopyHealthTier != null) 'canopy_health_tier': canopyHealthTier,
        if (canopyHealthTierAr != null) 'canopy_health_tier_ar': canopyHealthTierAr,
        if (canopyHealthExplanationAr != null) 'canopy_health_explanation_ar': canopyHealthExplanationAr,
        if (canopyHealthExplanationEn != null) 'canopy_health_explanation_en': canopyHealthExplanationEn,
        if (rootMoistureExplanationAr != null) 'root_moisture_explanation_ar': rootMoistureExplanationAr,
        if (rootMoistureExplanationEn != null) 'root_moisture_explanation_en': rootMoistureExplanationEn,
        if (dailyWaterLitersPerM2 != null) 'daily_water_liters_per_m2': dailyWaterLitersPerM2,
        if (dailyWaterExplanationAr != null) 'daily_water_explanation_ar': dailyWaterExplanationAr,
        if (dailyWaterExplanationEn != null) 'daily_water_explanation_en': dailyWaterExplanationEn,
        if (expectedRainMm != null) 'expected_rain_mm': expectedRainMm,
        if (expectedRainCm != null) 'expected_rain_cm': expectedRainCm,
        if (windSpeedMs != null) 'wind_speed_ms': windSpeedMs,
        if (cloudCoverPct != null) 'cloud_cover_pct': cloudCoverPct,
        if (relativeHumidityPct != null) 'relative_humidity_pct': relativeHumidityPct,
        if (dewPointC != null) 'dew_point_c': dewPointC,
        if (rainOnsetAr != null) 'rain_onset_ar': rainOnsetAr,
        if (rainOnsetEn != null) 'rain_onset_en': rainOnsetEn,
        if (rainCloudAreaKm2 != null) 'rain_cloud_area_km2': rainCloudAreaKm2,
        if (safeSprayOk != null) 'safe_spray_ok': safeSprayOk,
        if (safeSprayWindowAr != null) 'safe_spray_window_ar': safeSprayWindowAr,
        if (safeSprayWindowEn != null) 'safe_spray_window_en': safeSprayWindowEn,
      };

  String resolvedCanopyTier(String lang) {
    if (lang == 'ar') {
      if (canopyHealthTierAr != null && canopyHealthTierAr!.isNotEmpty) return canopyHealthTierAr!;
      if (ndvi > 0) return ndvi >= 0.42 ? 'قوية' : (ndvi >= 0.24 ? 'متوسطة' : 'مجهدة');
      return isHighDroughtRisk ? 'مجهدة' : 'قوية';
    }
    if (canopyHealthTier != null && canopyHealthTier!.isNotEmpty) return canopyHealthTier!;
    if (ndvi > 0) return ndvi >= 0.42 ? 'Strong' : (ndvi >= 0.24 ? 'Moderate' : 'Stressed');
    return isHighDroughtRisk ? 'Stressed' : 'Strong';
  }

  String resolvedCanopyExplain(String lang) {
    if (lang == 'ar') {
      if (canopyHealthExplanationAr != null && canopyHealthExplanationAr!.isNotEmpty) {
        return canopyHealthExplanationAr!;
      }
      final tier = resolvedCanopyTier('ar');
      if (tier == 'قوية') return 'النباتات خضراء وقوية ولا تظهر علامات عطش ظاهرة.';
      if (tier == 'متوسطة') return 'نمو المحصول متوسط ويحتاج متابعة رطوبة التربة بانتظام.';
      return 'الغطاء النباتي يظهر إجهاداً ويحتاج رياً وفحصاً ميدانياً سريعاً.';
    }
    if (canopyHealthExplanationEn != null && canopyHealthExplanationEn!.isNotEmpty) {
      return canopyHealthExplanationEn!;
    }
    final tier = resolvedCanopyTier('en');
    if (tier == 'Strong') return 'Crop growth is dense and green with no visible stress signs.';
    if (tier == 'Moderate') return 'Canopy health is fair; watch root-zone moisture over the next few days.';
    return 'Crops show visible stress and require prompt irrigation and field checking.';
  }

  String resolvedMoistureExplain(String lang) {
    if (lang == 'ar') {
      if (rootMoistureExplanationAr != null && rootMoistureExplanationAr!.isNotEmpty) {
        return rootMoistureExplanationAr!;
      }
      return soilMoisturePct >= 32
          ? 'الرطوبة حول الجذور كافية حالياً ولا تفرض ضغطاً مائياً على النبات.'
          : 'انخفضت الرطوبة حول الجذور؛ خطط لري المحصول قريباً لحماية النمو.';
    }
    if (rootMoistureExplanationEn != null && rootMoistureExplanationEn!.isNotEmpty) {
      return rootMoistureExplanationEn!;
    }
    return soilMoisturePct >= 32
        ? 'Water around the crop roots is currently adequate for normal growth.'
        : 'Moisture around the roots is getting low; schedule irrigation soon to protect yield.';
  }

  double get resolvedWaterLiters => dailyWaterLitersPerM2 ?? recommendedWaterM3PerDunum;

  String resolvedWaterExplain(String lang) {
    final w = resolvedWaterLiters;
    if (lang == 'ar') {
      if (dailyWaterExplanationAr != null && dailyWaterExplanationAr!.isNotEmpty) {
        return dailyWaterExplanationAr!;
      }
      return w > 0
          ? 'أضف ${w.toStringAsFixed(1)} لتر لكل متر مربع اليوم في الصباح الباكر.'
          : 'لا حاجة للري اليوم لأن رطوبة التربة تغطي احتياج النبات.';
    }
    if (dailyWaterExplanationEn != null && dailyWaterExplanationEn!.isNotEmpty) {
      return dailyWaterExplanationEn!;
    }
    return w > 0
        ? 'Apply ${w.toStringAsFixed(1)} L/m² today in the early morning to keep roots hydrated.'
        : 'No irrigation is needed today because soil moisture meets crop demand.';
  }

  String resolvedDroughtColorHex() {
    final rawHex = (droughtColorHex ?? '').trim().toUpperCase();
    if (rawHex == '#DC2626' || rawHex == '#F59E0B' || rawHex == '#10A37F') {
      return rawHex;
    }
    final key = (statusKey ?? '').trim().toLowerCase();
    if (key == 'severe' || key == 'critical' || key == 'stressed') return '#DC2626';
    if (key == 'moderate' || key == 'mild' || key == 'warning') return '#F59E0B';
    if (key == 'healthy' || key == 'normal' || key == 'strong') return '#10A37F';
    final cls = droughtRiskClass.toLowerCase();
    if (cls.contains('severe') || cls.contains('extreme') || cls.contains('critical')) {
      return '#DC2626';
    }
    if (cls.contains('moderate') || cls.contains('mild')) {
      return '#F59E0B';
    }
    return '#10A37F';
  }

  bool get isHighDroughtRisk {
    final hex = resolvedDroughtColorHex();
    return hex == '#DC2626' || hex == '#F59E0B';
  }
}

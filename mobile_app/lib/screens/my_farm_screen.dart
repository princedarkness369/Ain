import 'dart:convert';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/telemetry_model.dart';
import '../providers/app_provider.dart';
import '../widgets/ai_advisor_sheet.dart';
import '../widgets/ambient_blur_background.dart';

class MyFarmScreen extends StatefulWidget {
  final VoidCallback onAddFarmPressed;

  const MyFarmScreen({super.key, required this.onAddFarmPressed});

  @override
  State<MyFarmScreen> createState() => _MyFarmScreenState();
}

class _MyFarmScreenState extends State<MyFarmScreen> {
  String _searchQuery = '';

  void _showMetricExplainSheet(BuildContext context, _MetricTileData item) {
    final app = context.read<AppProvider>();
    final scheme = Theme.of(context).colorScheme;
    final isDark = Theme.of(context).brightness == Brightness.dark;

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        return SafeArea(
          top: false,
          child: Container(
            decoration: BoxDecoration(
              color: scheme.surface,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
              border: Border.all(
                color: isDark ? Colors.white.withValues(alpha: 0.12) : AppColors.lightBorder,
              ),
            ),
            padding: const EdgeInsets.fromLTRB(20, 10, 20, 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Drag handle
                Center(
                  child: Container(
                    width: 40,
                    height: 4,
                    decoration: BoxDecoration(
                      color: scheme.outline.withValues(alpha: 0.8),
                      borderRadius: BorderRadius.circular(999),
                    ),
                  ),
                ),
                const SizedBox(height: 12),

                // Header: icon + title + current value badge + close button
                Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: item.accent.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(item.icon, size: 22, color: item.accent),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            item.label,
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: scheme.onSurface,
                            ),
                          ),
                          const SizedBox(height: 5),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                            decoration: BoxDecoration(
                              color: item.accent.withValues(alpha: 0.14),
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(color: item.accent.withValues(alpha: 0.35)),
                            ),
                            child: Text(
                              item.value,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w800,
                                color: item.accent,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.of(ctx).pop(),
                      icon: Icon(Icons.close_rounded, color: Theme.of(ctx).hintColor),
                      tooltip: app.tr('cancel'),
                    ),
                  ],
                ),
                const SizedBox(height: 18),

                // Section 1: What does this metric mean?
                _ExplainSectionCard(
                  icon: Icons.help_outline_rounded,
                  title: app.tr('sheet_what_means'),
                  body: item.whatItMeans,
                  accent: AppColors.emeraldDeep,
                ),
                const SizedBox(height: 12),

                // Section 2: Dynamic interpretation for your field right now
                _ExplainSectionCard(
                  icon: Icons.insights_outlined,
                  title: app.tr('sheet_field_now'),
                  body: item.fieldInterpretation,
                  accent: item.accent,
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  List<_MetricTileData> _buildFieldTiles({
    required AppProvider app,
    required TelemetryModel? latest,
    required bool isFarmer,
    required bool isResearcher,
    required String canopyTier,
    required Color canopyColor,
    required Color droughtColor,
    required bool spraySafe,
    required String? spraySummary,
    required String? rainOnsetText,
  }) {
    final isAr = app.lang == 'ar';
    if (isFarmer) {
      final canopyExplain = latest?.resolvedCanopyExplain(app.lang) ??
          (isAr
              ? 'اضغط على زر الفحص الفضائي لتحديث حالة الغطاء النباتي لمزرعتك.'
              : 'Tap Scan to refresh your farm canopy status.');
      final moistureExplain = latest?.resolvedMoistureExplain(app.lang) ??
          (isAr
              ? 'اضغط على زر الفحص الفضائي لقراءة رطوبة التربة حول الجذور.'
              : 'Tap Scan to read root-zone soil moisture.');
      final waterExplain = latest?.resolvedWaterExplain(app.lang) ??
          (isAr
              ? 'اضغط على زر الفحص الفضائي لحساب احتياج الري اليومي.'
              : 'Tap Scan to calculate today irrigation volume.');
      final sprayExplainParts = [
        if (spraySummary != null && spraySummary.isNotEmpty) spraySummary,
        if (rainOnsetText != null && rainOnsetText.isNotEmpty) rainOnsetText,
      ];
      final sprayFieldText = sprayExplainParts.isNotEmpty
          ? sprayExplainParts.join(' · ')
          : (spraySafe
              ? (isAr
                  ? 'الرياح هادئة ولا توجد أمطار وشيكة، لذا يمكنك رش المحصول بأمان في الصباح الباكر أو المساء.'
                  : 'Wind and rain conditions are calm; spraying is safe during early morning or evening.')
              : (isAr
                  ? 'يُفضل تأجيل الرش حالياً بسبب سرعة الرياح أو توقع هطول أمطار قد تغسل المبيد.'
                  : 'Delay spraying for now due to wind or expected rain that could wash off treatment.'));

      return [
        _MetricTileData(
          icon: Icons.eco_outlined,
          label: app.tr('tile_canopy_health'),
          value: canopyTier,
          accent: canopyColor,
          whatItMeans: isAr
              ? 'يعكس هذا المؤشر حيوية وكثافة الأوراق الخضراء في حقلك اعتماداً على صور الأقمار الصناعية، ويساعدك على اكتشاف العطش أو الضعف مبكراً.'
              : 'Shows how green, dense, and active your crop canopy is from satellite imagery so you can spot stress early.',
          fieldInterpretation: canopyExplain,
        ),
        _MetricTileData(
          icon: Icons.water_drop_outlined,
          label: app.tr('tile_soil_moisture'),
          value: latest != null ? '${latest.soilMoisturePct.toStringAsFixed(1)}%' : '—',
          accent: AppColors.emerald,
          whatItMeans: isAr
              ? 'يمثل نسبة الماء المتاح حالياً في منطقة الجذور. انخفاضه يعني اقتراب حاجة النبات للري، وارتفاعه يعني توفر رطوبة جيدة.'
              : 'Represents available water percentage in the root zone. Low values warn of drying soil; adequate values support steady growth.',
          fieldInterpretation: moistureExplain,
        ),
        _MetricTileData(
          icon: Icons.opacity_outlined,
          label: app.tr('tile_daily_water'),
          value: latest != null ? '${latest.resolvedWaterLiters.toStringAsFixed(1)} L/m²' : '—',
          accent: AppColors.emeraldDeep,
          whatItMeans: isAr
              ? 'كمية المياه التقديرية باللتر لكل متر مربع التي يعوّض بها المحصول ما يفقده بالتبخر اليوم، وتُحسب لتجنب الهدر أو العطش.'
              : 'Estimated daily water volume in liters per square meter needed to replace evaporation without over-watering.',
          fieldInterpretation: waterExplain,
        ),
        _MetricTileData(
          icon: spraySafe ? Icons.check_circle_outline : Icons.schedule_outlined,
          label: app.tr('tile_spray_window'),
          value: spraySafe ? app.tr('spray_suitable') : app.tr('spray_delay'),
          accent: spraySafe ? AppColors.emerald : AppColors.warningAmber,
          whatItMeans: isAr
              ? 'تقييم فوري لمدى ملاءمة الطقس الحالي (الرياح، الحرارة، والأمطار القريبة) لرش المبيدات أو المغذيات الورقية دون انجراف أو تبخر سريع.'
              : 'Real-time check of wind, heat, and upcoming rain to ensure foliar sprays stick to leaves effectively.',
          fieldInterpretation: sprayFieldText,
        ),
      ];
    }

    // Agronomist & Researcher 2x2 Grid
    final waterStr = latest != null
        ? (isAr
            ? '${latest.recommendedWaterM3PerDunum.toStringAsFixed(1)} m³/د'
            : '${latest.recommendedWaterM3PerDunum.toStringAsFixed(1)} m³/d')
        : '—';
    return [
      _MetricTileData(
        icon: Icons.warning_amber_outlined,
        label: app.tr('drought_risk'),
        value: latest?.droughtRiskClass.replaceAll('_', ' ') ?? '—',
        accent: droughtColor,
        whatItMeans: isAr
            ? 'تصنيف حالة الجفاف المعتمد على دمج مؤشرات الغطاء النباتي ورطوبة التربة والطقس عبر نماذج التنبؤ الفضائي.'
            : 'Calibrated drought risk class combining vegetation indices, soil moisture, and meteorological trends.',
        fieldInterpretation: latest?.resolvedMoistureExplain(app.lang) ?? '—',
      ),
      _MetricTileData(
        icon: Icons.water_drop_outlined,
        label: app.tr('soil_moisture'),
        value: latest != null ? '${latest.soilMoisturePct.toStringAsFixed(1)}%' : '—',
        accent: AppColors.emerald,
        whatItMeans: isAr
            ? 'نسبة رطوبة التربة الفعالة في الطبقة الجذرية العليا (%).'
            : 'Effective root-zone soil moisture percentage (%).',
        fieldInterpretation: latest?.resolvedMoistureExplain(app.lang) ?? '—',
      ),
      _MetricTileData(
        icon: Icons.eco_outlined,
        label: isResearcher ? app.tr('ndvi') : app.tr('canopy_vigor_agro'),
        value: latest != null
            ? (isResearcher ? latest.ndvi.toStringAsFixed(2) : '${latest.vci.toStringAsFixed(0)}%')
            : '—',
        accent: AppColors.emeraldDeep,
        whatItMeans: isResearcher
            ? (isAr
                ? 'مؤشر الاختلاف الطبيعي للغطاء النباتي (NDVI) بين 0 و1 لقياس كثافة وصحة الكلوروفيل.'
                : 'Normalized Difference Vegetation Index (0 to 1) measuring chlorophyll density and vigor.')
            : (isAr
                ? 'مؤشر حالة الغطاء النباتي (VCI %) مقارنةً بالسجل التاريخي لنفس الفترة.'
                : 'Vegetation Condition Index (VCI %) relative to historical seasonal baselines.'),
        fieldInterpretation: latest?.resolvedCanopyExplain(app.lang) ?? '—',
      ),
      _MetricTileData(
        icon: Icons.opacity_outlined,
        label: app.tr('irrigation_prescription'),
        value: waterStr,
        accent: AppColors.emeraldDeep,
        whatItMeans: isAr
            ? 'كمية مياه الري الموصى بها بالمتر المكعب لكل دونم وفق معادلة التبخر-نتح FAO-56.'
            : 'Recommended irrigation volume in m³ per dunum derived from FAO-56 evapotranspiration balance.',
        fieldInterpretation: latest != null
            ? (isAr
                ? 'الكمية المحسوبة لمحصول ${app.activeFarm!.cropType} هي ${latest.recommendedWaterM3PerDunum.toStringAsFixed(1)} م³/دونم.'
                : 'Calculated prescription for ${app.activeFarm!.cropType}: ${latest.recommendedWaterM3PerDunum.toStringAsFixed(1)} m³/dunum.')
            : '—',
      ),
    ];
  }

  List<_MetricTileData> _buildWeatherTiles({
    required AppProvider app,
    required double? tempC,
    required double? rainMm,
    required double? rainCm,
    required double? windMs,
    required double? cloudPct,
    required double? humidityPct,
    required double? dewPointC,
    required String? rainOnsetText,
  }) {
    final isAr = app.lang == 'ar';

    final tempAdvice = tempC == null
        ? (isAr ? 'لا تتوفر قراءة حرارة حالية؛ نفّذ فحصاً فضائياً للتحديث.' : 'No live temperature reading yet; run a scan.')
        : (tempC >= 34.0
            ? (isAr
                ? 'الحرارة مرتفعة (${tempC.toStringAsFixed(1)} °C): يُنصح بالري والرش فجراً فقط لتجنب التبخر السريع واحتراق الأوراق.'
                : 'High heat (${tempC.toStringAsFixed(1)} °C): irrigate and spray strictly at dawn to reduce evaporation.')
            : (isAr
                ? 'درجة الحرارة (${tempC.toStringAsFixed(1)} °C) معتدلة ومناسبة لنمو المحصول دون إجهاد حراري حاد.'
                : 'Temperature (${tempC.toStringAsFixed(1)} °C) is moderate and favorable for crop growth.'));

    final rainValue = rainMm != null ? '${rainMm.toStringAsFixed(1)} mm' : '—';
    final rainAdvice = rainMm == null
        ? (isAr ? 'لا تتوفر توقعات أمطار حالياً.' : 'No rain forecast data available yet.')
        : [
            isAr
                ? 'التراكم المتوقع: ${rainMm.toStringAsFixed(1)} ملم (${(rainCm ?? rainMm / 10).toStringAsFixed(2)} سم).'
                : 'Expected accumulation: ${rainMm.toStringAsFixed(1)} mm (${(rainCm ?? rainMm / 10).toStringAsFixed(2)} cm).',
            if (rainOnsetText != null && rainOnsetText.isNotEmpty) rainOnsetText,
            if (rainMm >= 2.0)
              (isAr ? 'يُنصح بتخفيف دفعة الري اليومية للاستفادة من مياه المطر.' : 'Consider reducing daily irrigation to account for rainfall.')
            else
              (isAr ? 'الكمية خفيفة ولا تغني عن برنامج الري المعتاد.' : 'Light rainfall; maintain your standard irrigation schedule.'),
          ].join(' ');

    final windAdvice = windMs == null
        ? (isAr ? 'لا تتوفر قراءة سرعة الرياح حالياً.' : 'No live wind reading available.')
        : (windMs >= 5.0
            ? (isAr
                ? 'الرياح نشطة (${windMs.toStringAsFixed(1)} م/ث): أجّل الرش الورقي والري بالرشاشات لمنع انجراف الرذاذ.'
                : 'Wind is brisk (${windMs.toStringAsFixed(1)} m/s): delay spraying to prevent drift.')
            : (isAr
                ? 'الرياح هادئة (${windMs.toStringAsFixed(1)} م/ث) ومناسبة لعمليات الرش الميداني بانتظام.'
                : 'Wind is calm (${windMs.toStringAsFixed(1)} m/s), suitable for uniform spraying.'));

    final cloudAdvice = cloudPct == null
        ? (isAr ? 'لا تتوفر نسبة تغطية السحب حالياً.' : 'No cloud cover reading available.')
        : (cloudPct >= 60.0
            ? (isAr
                ? 'السماء غائمة جزئياً إلى كلياً (${cloudPct.toStringAsFixed(0)}%)، مما يقلل التبخر المباشر من سطح التربة.'
                : 'Cloudy sky (${cloudPct.toStringAsFixed(0)}%), helping reduce direct soil evaporation.')
            : (isAr
                ? 'السماء صافية غالباً (${cloudPct.toStringAsFixed(0)}% سحب) وسطوع الشمس قوي على المجموع الخضري.'
                : 'Mostly clear sky (${cloudPct.toStringAsFixed(0)}% clouds) with strong solar radiation.'));

    final humidityAdvice = humidityPct == null
        ? (isAr ? 'لا تتوفر قراءة الرطوبة النسبية حالياً.' : 'No relative humidity reading available.')
        : (humidityPct >= 75.0
            ? (isAr
                ? 'الرطوبة الجوية مرتفعة (${humidityPct.toStringAsFixed(0)}%): راقب الأوراق السفلية لاحتمال البياض أو اللفحة وحافظ على التهوية.'
                : 'High ambient humidity (${humidityPct.toStringAsFixed(0)}%): watch lower leaves for mildew/blight and improve airflow.')
            : (isAr
                ? 'الرطوبة النسبية (${humidityPct.toStringAsFixed(0)}%) ضمن النطاق المعتدل والمستقر للمحصول.'
                : 'Relative humidity (${humidityPct.toStringAsFixed(0)}%) is balanced and comfortable for crops.'));

    final dewAdvice = dewPointC == null
        ? (isAr ? 'لا تتوفر قيمة نقطة الندى حالياً.' : 'No dew point reading available.')
        : ((tempC != null && (tempC - dewPointC) <= 3.0)
            ? (isAr
                ? 'نقطة الندى قريبة من حرارة الهواء (${dewPointC.toStringAsFixed(1)} °C)، ما يعني احتمال تشكل ندى ورطوبة على الأوراق فجراً؛ تجنب الري المسائي.'
                : 'Dew point (${dewPointC.toStringAsFixed(1)} °C) is close to air temp, indicating leaf dew risk; avoid evening watering.')
            : (isAr
                ? 'نقطة الندى (${dewPointC.toStringAsFixed(1)} °C) بعيدة نسبياً عن حرارة الجو، وخطر الندى الفطري منخفض حالياً.'
                : 'Dew point (${dewPointC.toStringAsFixed(1)} °C) shows low condensation risk on leaves right now.'));

    return [
      _MetricTileData(
        icon: Icons.thermostat_outlined,
        label: app.tr('mw_temp'),
        value: tempC != null ? '${tempC.toStringAsFixed(1)} °C' : '—',
        accent: AppColors.emeraldDeep,
        whatItMeans: isAr
            ? 'درجة حرارة الهواء على مستوى الحقل؛ تؤثر مباشرة على سرعة تبخر المياه ونشاط النتح لدى النبات.'
            : 'Ambient air temperature at field level, directly driving plant transpiration and water loss.',
        fieldInterpretation: tempAdvice,
      ),
      _MetricTileData(
        icon: Icons.grain_outlined,
        label: app.tr('mw_rain'),
        value: rainValue,
        accent: AppColors.emerald,
        whatItMeans: isAr
            ? 'كمية الأمطار المتوقعة بالمليمتر خلال اليوم؛ كل 1 ملم يساوي تقريباً 1 لتر ماء لكل متر مربع.'
            : 'Expected daily precipitation in millimeters (1 mm equals roughly 1 liter of water per square meter).',
        fieldInterpretation: rainAdvice,
      ),
      _MetricTileData(
        icon: Icons.air_outlined,
        label: app.tr('mw_wind'),
        value: windMs != null ? '${windMs.toStringAsFixed(1)} m/s' : '—',
        accent: (windMs != null && windMs >= 5.0) ? AppColors.warningAmber : AppColors.emeraldDeep,
        whatItMeans: isAr
            ? 'سرعة الرياح بالمتر في الثانية؛ الرياح العالية تشتت الرش وتزيد فقدان الرطوبة من الأوراق.'
            : 'Wind speed in m/s; strong gusts cause spray drift and increase leaf moisture loss.',
        fieldInterpretation: windAdvice,
      ),
      _MetricTileData(
        icon: Icons.cloud_outlined,
        label: app.tr('mw_cloud'),
        value: cloudPct != null ? '${cloudPct.toStringAsFixed(0)}%' : '—',
        accent: AppColors.emeraldDeep,
        whatItMeans: isAr
            ? 'نسبة تغطية السماء بالغيوم؛ الغيوم تخفف أشعة الشمس المباشرة وتقلل حرارة سطح التربة.'
            : 'Percentage of sky covered by clouds, moderating direct sunlight and soil surface heat.',
        fieldInterpretation: cloudAdvice,
      ),
      _MetricTileData(
        icon: Icons.water_drop_outlined,
        label: app.tr('mw_humidity'),
        value: humidityPct != null ? '${humidityPct.toStringAsFixed(0)}%' : '—',
        accent: (humidityPct != null && humidityPct >= 75.0) ? AppColors.warningAmber : AppColors.emerald,
        whatItMeans: isAr
            ? 'نسبة بخار الماء في الهواء؛ ارتفاعها الشديد مع دفء الجو يزيد احتمال انتشار الفطريات الورقية.'
            : 'Percentage of moisture in the air; persistently high levels can encourage fungal leaf diseases.',
        fieldInterpretation: humidityAdvice,
      ),
      _MetricTileData(
        icon: Icons.opacity_outlined,
        label: app.tr('mw_dew'),
        value: dewPointC != null ? '${dewPointC.toStringAsFixed(1)} °C' : '—',
        accent: AppColors.emeraldDeep,
        whatItMeans: isAr
            ? 'درجة الحرارة التي يتكثف عندها بخار الماء على الأوراق كقطرات ندى، وهي مؤشر مهم لتوقيت الرش والوقاية الفطرية.'
            : 'Temperature at which air moisture condenses into dew on leaves—key for timing fungal prevention.',
        fieldInterpretation: dewAdvice,
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    final filteredFarms = app.farms.where((f) {
      if (_searchQuery.isEmpty) return true;
      final q = _searchQuery.toLowerCase();
      return f.farmName.toLowerCase().contains(q) || f.region.toLowerCase().contains(q);
    }).toList();

    final latest = app.latestTelemetry;

    final role = (app.user?.role ?? 'farmer').toLowerCase();
    final isFarmer = role == 'farmer';
    final isResearcher = role == 'researcher' || role == 'admin';

    final mw = app.microWeather ?? const <String, dynamic>{};
    final rf = app.rainForecast ?? const <String, dynamic>{};
    final sp = app.safeSprayWindow ?? const <String, dynamic>{};
    double? toDoubleVal(dynamic v) => v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '');
    final tempC = toDoubleVal(mw['temperature_c']) ?? latest?.temperature;
    final rainMm = toDoubleVal(mw['expected_rain_mm']) ?? toDoubleVal(rf['expected_rain_mm']) ?? latest?.expectedRainMm;
    final rainCm = toDoubleVal(mw['expected_rain_cm']) ??
        toDoubleVal(rf['expected_rain_cm']) ??
        latest?.expectedRainCm ??
        (rainMm != null ? rainMm / 10.0 : null);
    final windMs = toDoubleVal(mw['wind_speed_ms']) ?? latest?.windSpeedMs;
    final cloudPct = toDoubleVal(mw['cloud_cover_pct']) ?? latest?.cloudCoverPct;
    final humidityPct = toDoubleVal(mw['relative_humidity_pct']) ?? latest?.relativeHumidityPct;
    final dewPointC = toDoubleVal(mw['dew_point_c']) ?? latest?.dewPointC;
    final rainOnsetText = (app.lang == 'ar'
            ? (rf['onset_ar'] ?? latest?.rainOnsetAr)
            : (rf['onset_en'] ?? latest?.rainOnsetEn))
        ?.toString();
    final spraySafe = (sp['is_safe'] as bool?) ?? latest?.safeSprayOk ?? true;
    final spraySummary = (app.lang == 'ar'
            ? (sp['summary_ar'] ?? latest?.safeSprayWindowAr)
            : (sp['summary_en'] ?? latest?.safeSprayWindowEn))
        ?.toString();

    final droughtHex = latest?.resolvedDroughtColorHex() ?? '#10A37F';
    final droughtColor = droughtHex == '#DC2626'
        ? AppColors.dangerRed
        : (droughtHex == '#F59E0B' ? AppColors.warningAmber : AppColors.emerald);
    final canopyTier = latest?.resolvedCanopyTier(app.lang) ?? '—';
    final canopyColor = (canopyTier == 'Strong' || canopyTier == 'قوية')
        ? AppColors.emerald
        : ((canopyTier == 'Moderate' || canopyTier == 'متوسطة')
            ? AppColors.warningAmber
            : AppColors.dangerRed);

    final fieldTiles = app.activeFarm != null
        ? _buildFieldTiles(
            app: app,
            latest: latest,
            isFarmer: isFarmer,
            isResearcher: isResearcher,
            canopyTier: canopyTier,
            canopyColor: canopyColor,
            droughtColor: droughtColor,
            spraySafe: spraySafe,
            spraySummary: spraySummary,
            rainOnsetText: rainOnsetText,
          )
        : const <_MetricTileData>[];

    final weatherTiles = app.activeFarm != null
        ? _buildWeatherTiles(
            app: app,
            tempC: tempC,
            rainMm: rainMm,
            rainCm: rainCm,
            windMs: windMs,
            cloudPct: cloudPct,
            humidityPct: humidityPct,
            dewPointC: dewPointC,
            rainOnsetText: rainOnsetText,
          )
        : const <_MetricTileData>[];

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(
        title: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Image.asset(
              'assets/images/logo.png',
              height: 28,
              fit: BoxFit.contain,
            ),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                app.tr('tab_my_farm'),
                style: const TextStyle(fontWeight: FontWeight.w800),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
        actions: [
          Padding(
            padding: const EdgeInsetsDirectional.only(end: 10),
            child: TextButton.icon(
              onPressed: app.isScanning ? null : () => app.scanActiveFarm(),
              style: TextButton.styleFrom(
                backgroundColor: AppColors.emeraldDeep,
                disabledBackgroundColor: AppColors.emeraldDeep.withValues(alpha: 0.72),
                foregroundColor: Colors.white,
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                shape: const StadiumBorder(),
              ),
              icon: app.isScanning
                  ? const SizedBox(
                      width: 15,
                      height: 15,
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    )
                  : const Icon(Icons.satellite_alt_outlined, size: 17, color: Colors.white),
              label: Text(
                app.tr('satellite_scan'),
                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Colors.white),
              ),
            ),
          ),
        ],
      ),
      floatingActionButton: const AiAdvisorFab(),
      body: RefreshIndicator(
        onRefresh: () => app.scanActiveFarm(),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 92),
          children: [
            // Horizontal Farm Switcher Chips
            SizedBox(
              height: 48,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  ...filteredFarms.map((farm) {
                    final selected = app.activeFarm?.farmId == farm.farmId;
                    return Padding(
                      padding: const EdgeInsetsDirectional.only(end: 8),
                      child: ChoiceChip(
                        label: Text(
                          farm.farmName,
                          style: TextStyle(
                            color: selected ? Colors.white : Theme.of(context).colorScheme.onSurface,
                            fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                          ),
                        ),
                        selected: selected,
                        showCheckmark: false,
                        checkmarkColor: Colors.white,
                        surfaceTintColor: Colors.transparent,
                        selectedColor: const Color(0xFF0D8A6A),
                        backgroundColor: Theme.of(context).colorScheme.surface,
                        side: BorderSide(
                          color: selected ? const Color(0xFF0D8A6A) : Theme.of(context).colorScheme.outline,
                          width: selected ? 1.5 : 1.0,
                        ),
                        onSelected: (_) => app.selectFarm(farm),
                      ),
                    );
                  }),
                  ActionChip(
                    avatar: const Icon(Icons.add_outlined, size: 18, color: AppColors.emerald),
                    label: Text(app.tr('add_farm')),
                    side: const BorderSide(color: AppColors.emerald),
                    onPressed: widget.onAddFarmPressed,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),

            // Scoped Search Bar
            TextField(
              onChanged: (v) => setState(() => _searchQuery = v),
              decoration: InputDecoration(
                hintText: app.tr('search_farms'),
                prefixIcon: const Icon(Icons.search_outlined),
              ),
            ),
            const SizedBox(height: 14),

            // Offline / Live Telemetry Status Pill
            Row(
              children: [
                Icon(
                  app.isOfflineTelemetry ? Icons.cloud_off_outlined : Icons.satellite_alt_outlined,
                  size: 16,
                  color: app.isOfflineTelemetry ? AppColors.warningAmber : AppColors.emerald,
                ),
                const SizedBox(width: 6),
                Text(
                  app.isScanning
                      ? app.tr('scanning_farm')
                      : (app.isOfflineTelemetry ? app.tr('offline_cached') : app.tr('live_telemetry')),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: app.isOfflineTelemetry ? AppColors.warningAmber : AppColors.emeraldDeep,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),

            if (app.activeFarm?.coverPhotoBase64 != null &&
                app.activeFarm!.coverPhotoBase64!.isNotEmpty) ...[
              ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: Image.memory(
                  base64Decode(app.activeFarm!.coverPhotoBase64!),
                  height: 132,
                  width: double.infinity,
                  fit: BoxFit.cover,
                  errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                ),
              ),
              const SizedBox(height: 12),
            ],

            if (app.activeFarm == null)
              GlassCard(
                padding: const EdgeInsets.all(20),
                child: Column(
                  children: [
                    const Icon(Icons.map_outlined, size: 36, color: AppColors.emerald),
                    const SizedBox(height: 10),
                    Text(app.tr('tap_corners'), textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    ElevatedButton.icon(
                      onPressed: widget.onAddFarmPressed,
                      icon: const Icon(Icons.add_location_alt_outlined),
                      label: Text(app.tr('add_farm')),
                    ),
                  ],
                ),
              )
            else ...[
              // Section 1: Compact 2x2 Grid — Field & Irrigation Metrics
              _MetricGridSection(
                headerIcon: Icons.spa_outlined,
                headerTitle: app.tr('field_irrigation_metrics_title'),
                tiles: fieldTiles,
                onTileTap: (item) => _showMetricExplainSheet(context, item),
              ),
              const SizedBox(height: 14),

              // Section 2: Compact 2x3 Grid — Precision Agricultural Weather
              _MetricGridSection(
                headerIcon: Icons.cloud_queue_outlined,
                headerTitle: app.tr('micro_weather_title'),
                tiles: weatherTiles,
                onTileTap: (item) => _showMetricExplainSheet(context, item),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _MetricTileData {
  final IconData icon;
  final String label;
  final String value;
  final Color accent;
  final String whatItMeans;
  final String fieldInterpretation;

  const _MetricTileData({
    required this.icon,
    required this.label,
    required this.value,
    required this.accent,
    required this.whatItMeans,
    required this.fieldInterpretation,
  });
}

class _MetricGridSection extends StatelessWidget {
  final IconData headerIcon;
  final String headerTitle;
  final List<_MetricTileData> tiles;
  final ValueChanged<_MetricTileData> onTileTap;

  const _MetricGridSection({
    required this.headerIcon,
    required this.headerTitle,
    required this.tiles,
    required this.onTileTap,
  });

  @override
  Widget build(BuildContext context) {
    return GlassCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(headerIcon, size: 18, color: AppColors.emeraldDeep),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  headerTitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          GridView.count(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisCount: 2,
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            childAspectRatio: 2.0,
            children: tiles
                .map(
                  (item) => _CompactMetricTile(
                    data: item,
                    onTap: () => onTileTap(item),
                  ),
                )
                .toList(),
          ),
        ],
      ),
    );
  }
}

class _CompactMetricTile extends StatelessWidget {
  final _MetricTileData data;
  final VoidCallback onTap;

  const _CompactMetricTile({
    required this.data,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: scheme.surface.withValues(alpha: 0.78),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: scheme.outline.withValues(alpha: 0.75)),
          ),
          child: Row(
            children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: data.accent.withValues(alpha: 0.13),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(data.icon, size: 18, color: data.accent),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      data.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                        color: Theme.of(context).hintColor,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      data.value,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTheme.dataTextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                        color: scheme.onSurface,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ExplainSectionCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String body;
  final Color accent;

  const _ExplainSectionCard({
    required this.icon,
    required this.title,
    required this.body,
    required this.accent,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: isDark
            ? Colors.white.withValues(alpha: 0.04)
            : AppColors.lightBg.withValues(alpha: 0.85),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: scheme.outline.withValues(alpha: 0.75)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 17, color: accent),
              const SizedBox(width: 7),
              Text(
                title,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w800,
                  color: accent,
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            body,
            style: TextStyle(
              fontSize: 13,
              height: 1.45,
              color: scheme.onSurface,
            ),
          ),
        ],
      ),
    );
  }
}

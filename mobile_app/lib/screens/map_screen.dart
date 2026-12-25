import 'dart:math' as math;
import 'dart:ui';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../providers/app_provider.dart';
import '../services/api_service.dart';
import '../widgets/ambient_blur_background.dart';

class MapScreen extends StatefulWidget {
  final bool initialAddMode;
  final VoidCallback onConsumedAddMode;

  const MapScreen({
    super.key,
    this.initialAddMode = false,
    required this.onConsumedAddMode,
  });

  @override
  State<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends State<MapScreen> {
  final MapController _mapCtrl = MapController();
  bool _drawingNew = false;
  bool _editingCorners = false;
  final List<LatLng> _draftCorners = [];
  bool _saving = false;
  bool _step1Verified = false;
  bool _checkingOverlap = false;
  String? _overlapBanner;
  int _overlapCheckSeq = 0;
  String? _requestedGridFarmId;
  String? _lastCenteredFarmId;
  List<Map<String, dynamic>>? _cachedGridCellsRef;
  List<Polygon> _cachedGridPolygons = const [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final app = context.read<AppProvider>();
      app.refreshAllFarmBoundaries();
      final active = app.activeFarm;
      if (active != null && app.gridCells.isEmpty) {
        _requestedGridFarmId = active.farmId;
        app.refreshPixelGrid();
      }
    });
  }

  @override
  void didUpdateWidget(covariant MapScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialAddMode && !_drawingNew) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        widget.onConsumedAddMode();
        setState(() {
          _drawingNew = true;
          _editingCorners = false;
          _draftCorners.clear();
          _step1Verified = false;
          _checkingOverlap = false;
          _overlapBanner = null;
        });
      });
    }
  }

  bool _isWithinJordan(LatLng pt) {
    return pt.latitude >= 29.18 &&
        pt.latitude <= 33.38 &&
        pt.longitude >= 34.95 &&
        pt.longitude <= 39.30;
  }

  double _computePolygonAreaM2(List<LatLng> pts) {
    if (pts.length < 3) return 0.0;
    final cLat = pts.map((p) => p.latitude).reduce((a, b) => a + b) / pts.length;
    final cLon = pts.map((p) => p.longitude).reduce((a, b) => a + b) / pts.length;
    const mLat = 111320.0;
    final mLon = 111320.0 * math.cos(cLat * math.pi / 180.0);
    double sum = 0.0;
    for (int i = 0; i < pts.length; i++) {
      final p1 = pts[i];
      final p2 = pts[(i + 1) % pts.length];
      final x1 = (p1.longitude - cLon) * mLon;
      final y1 = (p1.latitude - cLat) * mLat;
      final x2 = (p2.longitude - cLon) * mLon;
      final y2 = (p2.latitude - cLat) * mLat;
      sum += (x1 * y2) - (x2 * y1);
    }
    return (sum.abs()) * 0.5;
  }

  Color _colorFromBackendHex(dynamic rawHex) {
    final cleaned = (rawHex ?? '').toString().trim().replaceFirst('#', '');
    if (cleaned.length == 6) {
      final parsed = int.tryParse(cleaned, radix: 16);
      if (parsed != null) {
        return Color(0xFF000000 | parsed);
      }
    }
    return const Color(0xFF10A37F);
  }

  List<Polygon> _buildTrueSquareGridPolygons(AppProvider app) {
    final cells = app.gridCells;
    if (identical(cells, _cachedGridCellsRef) && _cachedGridPolygons.length == cells.length) {
      return _cachedGridPolygons;
    }
    final out = <Polygon>[];
    for (final cell in cells) {
      final bounds = cell['bounds'];
      if (bounds is List && bounds.length == 2 && bounds[0] is List && bounds[1] is List) {
        final sw = bounds[0] as List;
        final ne = bounds[1] as List;
        if (sw.length >= 2 && ne.length >= 2) {
          final sLat = (sw[0] as num).toDouble();
          final wLon = (sw[1] as num).toDouble();
          final nLat = (ne[0] as num).toDouble();
          final eLon = (ne[1] as num).toDouble();
          final c = _colorFromBackendHex(cell['color_hex'] ?? cell['drought_color']);
          out.add(Polygon(
            points: [
              LatLng(sLat, wLon),
              LatLng(sLat, eLon),
              LatLng(nLat, eLon),
              LatLng(nLat, wLon),
            ],
            color: c.withValues(alpha: 0.48),
            borderColor: c.withValues(alpha: 0.90),
            borderStrokeWidth: 0.5,
            pattern: const StrokePattern.solid(),
          ));
        }
      }
    }
    _cachedGridCellsRef = cells;
    _cachedGridPolygons = out;
    return out;
  }

  Future<void> _showConflictAlert(String message, {bool isJordanBounds = false}) async {
    if (!mounted) return;
    final app = context.read<AppProvider>();
    await showDialog<void>(
      context: context,
      builder: (dCtx) => AlertDialog(
        title: Row(
          children: [
            const Icon(Icons.gpp_bad_outlined, color: AppColors.dangerRed),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                isJordanBounds ? app.tr('app_name') : app.tr('overlap_conflict_title'),
                style: const TextStyle(color: AppColors.dangerRed, fontWeight: FontWeight.w800, fontSize: 16),
              ),
            ),
          ],
        ),
        content: Text(
          message,
          style: const TextStyle(fontSize: 14, height: 1.5),
        ),
        actions: [
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.dangerRed),
            onPressed: () => Navigator.pop(dCtx),
            child: Text(app.tr('cancel')),
          ),
        ],
      ),
    );
  }

  Future<void> _rejectConflictingDraft(String message, {bool isJordanBounds = false}) async {
    if (!mounted) return;
    setState(() {
      _draftCorners.clear();
      _step1Verified = false;
      _checkingOverlap = false;
      _overlapBanner = message;
    });
    await _showConflictAlert(message, isJordanBounds: isJordanBounds);
  }

  Future<void> _verifyDraftBoundaries({String? excludeFarmId}) async {
    if (_draftCorners.length < 3) {
      if (mounted) {
        setState(() {
          _step1Verified = false;
          _checkingOverlap = false;
        });
      }
      return;
    }
    final app = context.read<AppProvider>();
    final seq = ++_overlapCheckSeq;
    final snapshot = List<LatLng>.of(_draftCorners);
    if (mounted) {
      setState(() {
        _checkingOverlap = true;
        _step1Verified = false;
      });
    }
    final conflictMsg = await app.verifyDraftBoundaryNoOverlap(snapshot, excludeFarmId: excludeFarmId);
    if (!mounted || seq != _overlapCheckSeq || _draftCorners.length < 3) return;
    if (conflictMsg != null) {
      await _rejectConflictingDraft(
        conflictMsg,
        isJordanBounds: conflictMsg == app.tr('jordan_only_alert'),
      );
      return;
    }
    setState(() {
      _checkingOverlap = false;
      _step1Verified = true;
      _overlapBanner = null;
    });
  }

  void _onMapTap(TapPosition _, LatLng point) {
    final app = context.read<AppProvider>();
    if (_drawingNew || _editingCorners) {
      if (!_isWithinJordan(point)) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: AppColors.dangerRed,
            content: Text(app.tr('jordan_only_alert')),
          ),
        );
        return;
      }
      setState(() {
        _draftCorners.add(point);
        _overlapBanner = null;
        _step1Verified = false;
      });
      if (_draftCorners.length >= 3) {
        _verifyDraftBoundaries(excludeFarmId: _editingCorners ? app.activeFarm?.farmId : null);
      }
      return;
    }

    if (app.gridCells.isEmpty) return;
    Map<String, dynamic>? matchedCell;
    for (final cell in app.gridCells) {
      final bounds = cell['bounds'];
      if (bounds is List && bounds.length == 2 && bounds[0] is List && bounds[1] is List) {
        final sw = bounds[0] as List;
        final ne = bounds[1] as List;
        if (sw.length >= 2 && ne.length >= 2) {
          final sLat = (sw[0] as num).toDouble();
          final wLon = (sw[1] as num).toDouble();
          final nLat = (ne[0] as num).toDouble();
          final eLon = (ne[1] as num).toDouble();
          if (point.latitude >= sLat &&
              point.latitude <= nLat &&
              point.longitude >= wLon &&
              point.longitude <= eLon) {
            matchedCell = cell;
            break;
          }
        }
      }
    }
    if (matchedCell != null) {
      _openCellDetailsSheet(app, matchedCell);
    }
  }

  List<Map<String, dynamic>> _resolvedHorizons(AppProvider app) {
    if (app.forecastHorizons.isNotEmpty) return app.forecastHorizons;
    final role = (app.user?.role ?? 'farmer').toLowerCase();
    if (role == 'researcher' || role == 'admin') {
      return const [
        {'key': '1m', 'label_ar': '1 شهر', 'label_en': '1 Month'},
        {'key': '3m', 'label_ar': '3 أشهر', 'label_en': '3 Months'},
        {'key': '6m', 'label_ar': '6 أشهر', 'label_en': '6 Months'},
        {'key': '12m', 'label_ar': '12 شهراً', 'label_en': '12 Months'},
      ];
    }
    return const [
      {'key': 'today', 'label_ar': 'اليوم', 'label_en': 'Today'},
      {'key': '5d', 'label_ar': '5 أيام', 'label_en': '5 Days'},
      {'key': '10d', 'label_ar': '10 أيام كحد أقصى', 'label_en': '10 Days Max'},
    ];
  }

  void _openCellDetailsSheet(AppProvider app, Map<String, dynamic> cell) {
    final isAr = app.lang == 'ar';
    final cellColor = _colorFromBackendHex(cell['color_hex'] ?? cell['drought_color']);
    final levelLbl = (isAr
            ? (cell['drought_level_ar'] ?? cell['drought_level_en'])
            : (cell['drought_level_en'] ?? cell['drought_level_ar']))
        ?.toString() ??
        '—';
    final tipLbl = (isAr
            ? (cell['action_tip_ar'] ?? cell['action_tip_en'])
            : (cell['action_tip_en'] ?? cell['action_tip_ar']))
        ?.toString() ??
        '';
    final rainOnset = (isAr
            ? (cell['rain_onset_ar'] ?? app.rainForecast?['onset_ar'])
            : (cell['rain_onset_en'] ?? app.rainForecast?['onset_en']))
        ?.toString() ??
        '—';
    final rainMm = cell['expected_rain_mm'] ?? app.rainForecast?['expected_rain_mm'];
    final rainCm = cell['expected_rain_cm'] ??
        (rainMm is num ? double.parse((rainMm / 10.0).toStringAsFixed(2)) : null);
    final cloudPct = cell['cloud_cover_pct'] ?? app.microWeather?['cloud_cover_pct'];
    final cloudArea = cell['rain_cloud_area_km2'] ?? app.rainForecast?['rain_cloud_area_km2'];
    final smPct = cell['soil_moisture_pct'];
    final airTemp = cell['air_temp_c'];

    showModalBottomSheet<void>(
      context: context,
      builder: (ctx) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 12,
                  height: 12,
                  decoration: BoxDecoration(color: cellColor, borderRadius: BorderRadius.circular(3)),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    levelLbl,
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: cellColor),
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: Theme.of(context).colorScheme.surface,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Theme.of(context).colorScheme.outline),
                  ),
                  child: const Text('10m x 10m', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Text('${app.tr('rain_onset_lbl')}: $rainOnset', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            if (rainMm != null)
              Text(
                '${app.tr('mw_rain')}: $rainMm mm (${rainCm ?? '—'} cm)',
                style: const TextStyle(fontSize: 13),
              ),
            if (cloudPct != null) ...[
              const SizedBox(height: 4),
              Text(
                '${app.tr('mw_cloud')}: $cloudPct%${cloudArea != null ? ' · $cloudArea km²' : ''}',
                style: const TextStyle(fontSize: 13),
              ),
            ],
            if (smPct != null || airTemp != null) ...[
              const SizedBox(height: 4),
              Text(
                '${app.tr('soil_moisture')}: ${smPct ?? '—'}% · ${app.tr('mw_temp')}: ${airTemp ?? '—'} °C',
                style: const TextStyle(fontSize: 13),
              ),
            ],
            if (tipLbl.isNotEmpty) ...[
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: AppColors.emerald.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: AppColors.emerald.withValues(alpha: 0.3)),
                ),
                child: Text(tipLbl, style: const TextStyle(fontSize: 12.5, height: 1.4)),
              ),
            ],
          ],
        ),
      ),
    );
  }

  bool _isValidJordanRegion(String raw) {
    final s = raw.trim();
    if (s.length < 2) return false;
    final low = s.toLowerCase();
    const foreignTokens = [
      'egypt', 'cairo', 'alexandria', 'syria', 'damascus', 'saudi', 'riyadh',
      'iraq', 'baghdad', 'lebanon', 'beirut', 'turkey', 'dubai', 'qatar', 'kuwait',
      'مصر', 'القاهرة', 'سوريا', 'دمشق', 'السعودية', 'الرياض', 'العراق', 'بغداد', 'لبنان', 'بيروت', 'تركيا',
    ];
    for (final tok in foreignTokens) {
      if (low.contains(tok)) return false;
    }
    return true;
  }

  Future<void> _openCreateFarmDialog() async {
    if (_draftCorners.length < 3 || !_step1Verified) return;
    final app = context.read<AppProvider>();

    // Pre-verify overlap once more before opening Step 2
    final preCheck = await app.verifyDraftBoundaryNoOverlap(List.of(_draftCorners));
    if (preCheck != null) {
      await _rejectConflictingDraft(preCheck, isJordanBounds: preCheck == app.tr('jordan_only_alert'));
      return;
    }
    if (!mounted) return;

    final nameCtrl = TextEditingController();
    final regionCtrl = TextEditingController();
    String? crop;
    String? soil;
    String? irrigation;
    String? nameErr;
    String? regionErr;
    String? cropErr;
    String? soilErr;
    String? irrigErr;
    final draftAreaM2 = _computePolygonAreaM2(_draftCorners);
    final draftDunums = draftAreaM2 / 1000.0;

    final confirmed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(app.tr('step_2_short'), style: const TextStyle(fontWeight: FontWeight.w800)),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '${_draftCorners.length} pts · ${draftDunums.toStringAsFixed(2)} dunums (${draftAreaM2.toStringAsFixed(0)} m²)',
                  style: AppTheme.dataTextStyle(fontWeight: FontWeight.w700, fontSize: 12, color: AppColors.emerald),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: nameCtrl,
                  onChanged: (_) {
                    if (nameErr != null) setDlg(() => nameErr = null);
                  },
                  decoration: InputDecoration(
                    labelText: '${app.tr('farm_name')} *',
                    errorText: nameErr,
                    enabledBorder: nameErr != null
                        ? const OutlineInputBorder(borderSide: BorderSide(color: AppColors.dangerRed, width: 1.5))
                        : null,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: regionCtrl,
                  onChanged: (_) {
                    if (regionErr != null) setDlg(() => regionErr = null);
                  },
                  decoration: InputDecoration(
                    labelText: '${app.tr('region_local_label')} *',
                    hintText: app.tr('region_local_hint'),
                    errorText: regionErr,
                    enabledBorder: regionErr != null
                        ? const OutlineInputBorder(borderSide: BorderSide(color: AppColors.dangerRed, width: 1.5))
                        : null,
                  ),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String?>(
                  initialValue: crop,
                  hint: Text(app.tr('select_crop_hint')),
                  decoration: InputDecoration(
                    labelText: '${app.tr('crop_type')} *',
                    errorText: cropErr,
                  ),
                  items: const [
                    DropdownMenuItem(value: 'Tomato', child: Text('Tomato / بندورة')),
                    DropdownMenuItem(value: 'Cucumber', child: Text('Cucumber / خيار')),
                    DropdownMenuItem(value: 'Olive', child: Text('Olive / زيتون')),
                    DropdownMenuItem(value: 'Citrus', child: Text('Citrus / حمضيات')),
                    DropdownMenuItem(value: 'Potato', child: Text('Potato / بطاطا')),
                    DropdownMenuItem(value: 'Grape', child: Text('Grape / عنب')),
                  ],
                  onChanged: (v) => setDlg(() {
                    crop = v;
                    cropErr = null;
                  }),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String?>(
                  initialValue: soil,
                  hint: Text(app.tr('select_soil_hint')),
                  decoration: InputDecoration(
                    labelText: '${app.tr('soil_type')} *',
                    errorText: soilErr,
                  ),
                  items: const [
                    DropdownMenuItem(value: 'Sandy_Loam', child: Text('Sandy Loam / رملية طينية')),
                    DropdownMenuItem(value: 'Clay_Loam', child: Text('Clay Loam / طينية طميية')),
                    DropdownMenuItem(value: 'Loamy', child: Text('Loamy / طميية متوازنة')),
                    DropdownMenuItem(value: 'Clay', child: Text('Clay / طينية ثقيلة')),
                  ],
                  onChanged: (v) => setDlg(() {
                    soil = v;
                    soilErr = null;
                  }),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String?>(
                  initialValue: irrigation,
                  hint: Text(app.tr('select_irrigation_hint')),
                  decoration: InputDecoration(
                    labelText: '${app.tr('irrigation_type')} *',
                    errorText: irrigErr,
                  ),
                  items: const [
                    DropdownMenuItem(value: 'Drip', child: Text('Drip / تنقيط')),
                    DropdownMenuItem(value: 'Sprinkler', child: Text('Sprinkler / رشاشات')),
                    DropdownMenuItem(value: 'Surface', child: Text('Surface / غمر')),
                  ],
                  onChanged: (v) => setDlg(() {
                    irrigation = v;
                    irrigErr = null;
                  }),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(app.tr('cancel'))),
            ElevatedButton(
              onPressed: () {
                final nErr = nameCtrl.text.trim().length < 2 ? app.tr('err_farm_name') : null;
                final rErr = !_isValidJordanRegion(regionCtrl.text) ? app.tr('err_region') : null;
                final cErr = (crop == null || crop!.isEmpty) ? app.tr('err_select_crop') : null;
                final sErr = (soil == null || soil!.isEmpty) ? app.tr('err_select_soil') : null;
                final iErr = (irrigation == null || irrigation!.isEmpty) ? app.tr('err_select_irrigation') : null;
                if (nErr != null || rErr != null || cErr != null || sErr != null || iErr != null) {
                  setDlg(() {
                    nameErr = nErr;
                    regionErr = rErr;
                    cropErr = cErr;
                    soilErr = sErr;
                    irrigErr = iErr;
                  });
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: Text(app.tr('register_farm_btn')),
            ),
          ],
        ),
      ),
    );

    if (confirmed == true && crop != null && soil != null && irrigation != null) {
      setState(() => _saving = true);
      try {
        await app.addFarmFromMap(
          farmName: nameCtrl.text.trim(),
          region: regionCtrl.text.trim(),
          cropType: crop!,
          soilType: soil!,
          irrigationType: irrigation!,
          corners: List.of(_draftCorners),
        );
        if (mounted) {
          setState(() {
            _drawingNew = false;
            _draftCorners.clear();
            _step1Verified = false;
            _overlapBanner = null;
          });
        }
      } on ApiConflictException catch (ce) {
        await _rejectConflictingDraft(ce.message, isJordanBounds: ce.statusCode == 400);
      } catch (e) {
        await _showConflictAlert(e.toString().replaceFirst('Exception: ', ''));
      } finally {
        if (mounted) setState(() => _saving = false);
      }
    }
  }

  Future<void> _openEditFarmSheet() async {
    final app = context.read<AppProvider>();
    final farm = app.activeFarm;
    if (farm == null) return;

    String crop = farm.cropType;
    String soil = farm.soilType;
    String irrigation = farm.irrigationType;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Locked Identity Fields (farm_name & basin_name)
              TextField(
                readOnly: true,
                enabled: false,
                controller: TextEditingController(text: '${farm.farmName} (${app.tr('locked')})'),
                decoration: InputDecoration(
                  labelText: app.tr('farm_name'),
                  prefixIcon: const Icon(Icons.lock_outline),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                readOnly: true,
                enabled: false,
                controller: TextEditingController(text: '${farm.region} (${app.tr('locked')})'),
                decoration: InputDecoration(
                  labelText: app.tr('basin'),
                  prefixIcon: const Icon(Icons.lock_outline),
                ),
              ),
              const SizedBox(height: 12),

              // Editable Fields (crop_type, soil_type, irrigation_type)
              DropdownButtonFormField<String>(
                initialValue: ['Tomato', 'Cucumber', 'Olive', 'Citrus'].contains(crop) ? crop : 'Tomato',
                decoration: InputDecoration(labelText: app.tr('crop_type')),
                items: const [
                  DropdownMenuItem(value: 'Tomato', child: Text('Tomato')),
                  DropdownMenuItem(value: 'Cucumber', child: Text('Cucumber')),
                  DropdownMenuItem(value: 'Olive', child: Text('Olive')),
                  DropdownMenuItem(value: 'Citrus', child: Text('Citrus')),
                ],
                onChanged: (v) => setSheet(() => crop = v ?? crop),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: ['Sandy_Loam', 'Clay_Loam', 'Loamy'].contains(soil) ? soil : 'Sandy_Loam',
                decoration: InputDecoration(labelText: app.tr('soil_type')),
                items: const [
                  DropdownMenuItem(value: 'Sandy_Loam', child: Text('Sandy_Loam')),
                  DropdownMenuItem(value: 'Clay_Loam', child: Text('Clay_Loam')),
                  DropdownMenuItem(value: 'Loamy', child: Text('Loamy')),
                ],
                onChanged: (v) => setSheet(() => soil = v ?? soil),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: ['Drip', 'Sprinkler', 'Surface'].contains(irrigation) ? irrigation : 'Drip',
                decoration: InputDecoration(labelText: app.tr('irrigation_type')),
                items: const [
                  DropdownMenuItem(value: 'Drip', child: Text('Drip')),
                  DropdownMenuItem(value: 'Sprinkler', child: Text('Sprinkler')),
                  DropdownMenuItem(value: 'Surface', child: Text('Surface')),
                ],
                onChanged: (v) => setSheet(() => irrigation = v ?? irrigation),
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () {
                        Navigator.pop(ctx);
                        setState(() {
                          _editingCorners = true;
                          _drawingNew = false;
                          _draftCorners
                            ..clear()
                            ..addAll(farm.boundaryPoints);
                        });
                      },
                      icon: const Icon(Icons.edit_location_alt_outlined),
                      label: Text(app.tr('tab_map')),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: ElevatedButton(
                      onPressed: () async {
                        Navigator.pop(ctx);
                        try {
                          await app.updateActiveFarm(
                            cropType: crop,
                            soilType: soil,
                            irrigationType: irrigation,
                            corners: _editingCorners && _draftCorners.length >= 3 ? _draftCorners : null,
                          );
                        } on ApiConflictException catch (ce) {
                          await _showConflictAlert(ce.message, isJordanBounds: ce.statusCode == 400);
                        } catch (e) {
                          await _showConflictAlert(e.toString().replaceFirst('Exception: ', ''));
                        }
                      },
                      child: Text(app.tr('save_changes')),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.dangerRed,
                  side: const BorderSide(color: AppColors.dangerRed),
                ),
                onPressed: () async {
                  Navigator.pop(ctx);
                  final ok = await showDialog<bool>(
                    context: context,
                    builder: (dCtx) => AlertDialog(
                      title: Text(app.tr('delete_farm')),
                      content: Text(app.tr('confirm_delete')),
                      actions: [
                        TextButton(onPressed: () => Navigator.pop(dCtx, false), child: Text(app.tr('cancel'))),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(backgroundColor: AppColors.dangerRed),
                          onPressed: () => Navigator.pop(dCtx, true),
                          child: Text(app.tr('delete')),
                        ),
                      ],
                    ),
                  );
                  if (ok == true) {
                    await app.deleteActiveFarm();
                  }
                },
                icon: const Icon(Icons.delete_outline),
                label: Text(app.tr('delete_farm')),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    final active = app.activeFarm;
    if (active != null && (_requestedGridFarmId != active.farmId || _lastCenteredFarmId != active.farmId)) {
      final farmChanged = _lastCenteredFarmId != null && _lastCenteredFarmId != active.farmId;
      _requestedGridFarmId = active.farmId;
      _lastCenteredFarmId = active.farmId;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (farmChanged) {
          _mapCtrl.move(LatLng(active.centerLat, active.centerLon), 16.0);
        }
        if (app.gridCells.isEmpty) {
          context.read<AppProvider>().refreshPixelGrid();
        }
      });
    }
    final center = active != null
        ? LatLng(active.centerLat, active.centerLon)
        : const LatLng(32.19, 35.60);

    final polygons = <Polygon>[];
    final activeBoundary = (active != null && active.boundaryPoints.length >= 3) ? active.boundaryPoints : const <LatLng>[];
    for (final parcel in app.allFarmBoundaries) {
      final fid = (parcel['farm_id'] ?? '').toString();
      if (active != null && fid == active.farmId && !_drawingNew && !_editingCorners) continue;
      final pts = parcel['points'];
      if (pts is List<LatLng> && pts.length >= 3) {
        polygons.add(
          Polygon(
            points: pts,
            color: const Color(0xFF94A3B8).withValues(alpha: 0.14),
            borderColor: const Color(0xFF64748B),
            borderStrokeWidth: 1.5,
          ),
        );
      }
    }
    if (!_editingCorners && !_drawingNew && app.gridCells.isNotEmpty) {
      polygons.addAll(_buildTrueSquareGridPolygons(app));
    }
    if (activeBoundary.isNotEmpty && !_editingCorners && !_drawingNew) {
      polygons.add(
        Polygon(
          points: activeBoundary,
          color: AppColors.emerald.withValues(alpha: 0.08),
          borderColor: AppColors.emerald,
          borderStrokeWidth: 2.5,
        ),
      );
    }
    if (_draftCorners.length >= 3) {
      polygons.add(
        Polygon(
          points: _draftCorners,
          color: AppColors.cyanOrbit.withValues(alpha: 0.22),
          borderColor: AppColors.cyanOrbit,
          borderStrokeWidth: 2.5,
        ),
      );
    }

    final draftAreaM2 = _computePolygonAreaM2(_draftCorners);
    final draftDunums = draftAreaM2 / 1000.0;
    final interp = app.gridInterpretation;
    final interpText = interp != null
        ? (app.lang == 'ar' ? (interp['ar'] ?? '') : (interp['en'] ?? '')).toString()
        : '';

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(
        title: Text(app.tr('tab_map'), style: const TextStyle(fontWeight: FontWeight.w800)),
        actions: [
          if (active != null)
            IconButton(
              onPressed: _openEditFarmSheet,
              icon: const Icon(Icons.edit_outlined),
              tooltip: app.tr('save_changes'),
            ),
          IconButton(
            onPressed: () => setState(() {
              _drawingNew = !_drawingNew;
              _editingCorners = false;
              _draftCorners.clear();
              _step1Verified = false;
              _checkingOverlap = false;
              _overlapBanner = null;
            }),
            icon: Icon(_drawingNew ? Icons.close_outlined : Icons.add_location_alt_outlined),
            tooltip: app.tr('add_farm'),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: Stack(
              children: [
                FlutterMap(
                  mapController: _mapCtrl,
                  options: MapOptions(
                    initialCenter: center,
                    initialZoom: 16.0,
                    onTap: _onMapTap,
                  ),
                  children: [
                    TileLayer(
                      urlTemplate:
                          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
                      userAgentPackageName: 'com.jordanseye.mobile',
                    ),
                    PolygonLayer(polygons: polygons),
                    MarkerLayer(
                      markers: [
                        if (active != null)
                          Marker(
                            point: LatLng(active.centerLat, active.centerLon),
                            width: 36,
                            height: 36,
                            child: const Icon(Icons.location_on_outlined, color: AppColors.cyanOrbit, size: 32),
                          ),
                        ..._draftCorners.map(
                          (pt) => Marker(
                            point: pt,
                            width: 24,
                            height: 24,
                            child: Container(
                              decoration: BoxDecoration(
                                color: AppColors.emerald,
                                shape: BoxShape.circle,
                                border: Border.all(color: Colors.white, width: 2),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
                if (!_drawingNew && !_editingCorners && active != null)
                  Positioned(
                    left: 12,
                    right: 12,
                    bottom: 12,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(16),
                      child: BackdropFilter(
                        filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          decoration: BoxDecoration(
                            color: Theme.of(context).colorScheme.surface.withValues(alpha: 0.84),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: Theme.of(context).colorScheme.outline),
                          ),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              SingleChildScrollView(
                                scrollDirection: Axis.horizontal,
                                child: Row(
                                  children: [
                                    Text(
                                      '${app.tr('horizon_timeline_lbl')}:',
                                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800),
                                    ),
                                    const SizedBox(width: 8),
                                    ..._resolvedHorizons(app).map((hItem) {
                                      final hKey = (hItem['key'] ?? '').toString();
                                      final lbl = (app.lang == 'ar'
                                              ? (hItem['label_ar'] ?? hItem['label_en'])
                                              : (hItem['label_en'] ?? hItem['label_ar']))
                                          .toString();
                                      final activeKey = app.activeHorizonKey.isNotEmpty
                                          ? app.activeHorizonKey
                                          : (_resolvedHorizons(app).first['key'] ?? '').toString();
                                      final isSel = hKey == activeKey;
                                      return Padding(
                                        padding: const EdgeInsetsDirectional.only(end: 6),
                                        child: ChoiceChip(
                                          label: Text(
                                            lbl,
                                            style: TextStyle(
                                              fontSize: 11.5,
                                              fontWeight: FontWeight.w700,
                                              color: isSel ? Colors.white : Theme.of(context).colorScheme.onSurface,
                                            ),
                                          ),
                                          selected: isSel,
                                          showCheckmark: false,
                                          visualDensity: VisualDensity.compact,
                                          selectedColor: const Color(0xFF0D8A6A),
                                          backgroundColor: Theme.of(context).colorScheme.surface,
                                          side: BorderSide(
                                            color: isSel ? const Color(0xFF0D8A6A) : Theme.of(context).colorScheme.outline,
                                          ),
                                          onSelected: (_) => app.setForecastHorizon(hKey),
                                        ),
                                      );
                                    }),
                                  ],
                                ),
                              ),
                              if (app.rainForecast != null) ...[
                                const SizedBox(height: 6),
                                Row(
                                  children: [
                                    const Icon(Icons.water_drop_outlined, size: 14, color: AppColors.emeraldDeep),
                                    const SizedBox(width: 6),
                                    Expanded(
                                      child: Text(
                                        '${(app.lang == 'ar' ? (app.rainForecast!['onset_ar'] ?? '') : (app.rainForecast!['onset_en'] ?? ''))} · ${app.rainForecast!['expected_rain_mm'] ?? 0} mm (${app.rainForecast!['expected_rain_cm'] ?? 0} cm) · ${app.tr('rain_cloud_area_lbl')}: ${app.rainForecast!['rain_cloud_area_km2'] ?? 0} km²',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Theme.of(context).hintColor),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                if (_drawingNew || _editingCorners)
                  Positioned(
                    left: 16,
                    right: 16,
                    bottom: 16,
                    child: GlassCard(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (_drawingNew) ...[
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                _StepChip(label: app.tr('step_1_short'), active: !_step1Verified, done: _step1Verified, error: _overlapBanner != null),
                                _StepChip(label: app.tr('step_2_short'), active: _step1Verified && !_saving, done: false, error: false),
                                _StepChip(label: app.tr('step_3_short'), active: _saving, done: false, error: false),
                              ],
                            ),
                            const SizedBox(height: 8),
                          ],
                          if (_overlapBanner != null) ...[
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: AppColors.dangerRed.withValues(alpha: 0.14),
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(color: AppColors.dangerRed, width: 1.5),
                              ),
                              child: Text(
                                _overlapBanner!,
                                style: const TextStyle(color: AppColors.dangerRed, fontSize: 12, fontWeight: FontWeight.w700, height: 1.4),
                              ),
                            ),
                            const SizedBox(height: 8),
                          ],
                          Text(app.tr('tap_corners'), style: const TextStyle(fontWeight: FontWeight.w600)),
                          if (_checkingOverlap) ...[
                            const SizedBox(height: 4),
                            Text(
                              app.tr('step_1_checking'),
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.warningAmber),
                            ),
                          ] else if (_draftCorners.length >= 3 && _step1Verified) ...[
                            const SizedBox(height: 4),
                            Text(
                              '${app.tr('step_1_verified')} · ${_draftCorners.length} pts · ${draftDunums.toStringAsFixed(2)} dunums (${draftAreaM2.toStringAsFixed(0)} m²)',
                              style: AppTheme.dataTextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.emerald),
                            ),
                          ],
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              OutlinedButton(
                                onPressed: _draftCorners.isEmpty
                                    ? null
                                    : () {
                                        setState(() {
                                          _draftCorners.removeLast();
                                          _step1Verified = false;
                                          _overlapBanner = null;
                                        });
                                        if (_draftCorners.length >= 3) {
                                          _verifyDraftBoundaries(excludeFarmId: _editingCorners ? active?.farmId : null);
                                        }
                                      },
                                child: const Icon(Icons.undo_outlined),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: ElevatedButton(
                                  onPressed: (_draftCorners.length < 3 || !_step1Verified || _checkingOverlap || _saving)
                                      ? null
                                      : () async {
                                          if (_drawingNew) {
                                            await _openCreateFarmDialog();
                                          } else if (_editingCorners && active != null) {
                                            setState(() => _saving = true);
                                            try {
                                              await app.updateActiveFarm(
                                                cropType: active.cropType,
                                                soilType: active.soilType,
                                                irrigationType: active.irrigationType,
                                                corners: List.of(_draftCorners),
                                              );
                                              if (mounted) {
                                                setState(() {
                                                  _editingCorners = false;
                                                  _draftCorners.clear();
                                                  _step1Verified = false;
                                                  _overlapBanner = null;
                                                });
                                              }
                                            } on ApiConflictException catch (ce) {
                                              await _rejectConflictingDraft(ce.message, isJordanBounds: ce.statusCode == 400);
                                            } catch (e) {
                                              await _showConflictAlert(e.toString().replaceFirst('Exception: ', ''));
                                            } finally {
                                              if (mounted) setState(() => _saving = false);
                                            }
                                          }
                                        },
                                  child: Text(_drawingNew ? app.tr('register_farm_btn') : app.tr('save_changes')),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
          // Visual Legend & Plain-Language Interpretation Card Directly Below Map
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
            child: GlassCard(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    app.tr('field_interpretation_title'),
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: Color(0xFF10A37F)),
                  ),
                  const SizedBox(height: 6),
                  _LegendLine(
                    color: const Color(0xFF10A37F),
                    text: app.tr('legend_strong'),
                    pct: (app.gridVigorSummary?['healthy_pct'] as num?)?.toDouble(),
                  ),
                  const SizedBox(height: 3),
                  _LegendLine(
                    color: const Color(0xFFF59E0B),
                    text: app.tr('legend_moderate'),
                    pct: (app.gridVigorSummary?['moderate_pct'] as num?)?.toDouble(),
                  ),
                  const SizedBox(height: 3),
                  _LegendLine(
                    color: const Color(0xFFDC2626),
                    text: app.tr('legend_stressed'),
                    pct: (app.gridVigorSummary?['severe_pct'] as num?)?.toDouble(),
                  ),
                  if (interpText.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      interpText,
                      style: TextStyle(fontSize: 12, height: 1.4, color: Theme.of(context).hintColor),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LegendLine extends StatelessWidget {
  final Color color;
  final String text;
  final double? pct;
  const _LegendLine({required this.color, required this.text, this.pct});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Container(
          width: 12,
          height: 12,
          decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3)),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(text, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)),
        ),
        if (pct != null)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: color.withValues(alpha: 0.4)),
            ),
            child: Text(
              '${pct!.toStringAsFixed(0)}%',
              style: AppTheme.dataTextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: color),
            ),
          ),
      ],
    );
  }
}

class _StepChip extends StatelessWidget {
  final String label;
  final bool active;
  final bool done;
  final bool error;

  const _StepChip({
    required this.label,
    required this.active,
    required this.done,
    required this.error,
  });

  @override
  Widget build(BuildContext context) {
    final Color borderColor = error
        ? AppColors.dangerRed
        : (done ? AppColors.emeraldDeep : (active ? AppColors.emerald : Theme.of(context).colorScheme.outline));
    final Color bgColor = error
        ? AppColors.dangerRed.withValues(alpha: 0.12)
        : (done
            ? AppColors.emeraldDeep.withValues(alpha: 0.14)
            : (active ? AppColors.emerald.withValues(alpha: 0.12) : Theme.of(context).colorScheme.surface));
    final Color txtColor = error
        ? AppColors.dangerRed
        : (done || active ? AppColors.emeraldDeep : Theme.of(context).colorScheme.onSurface);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: borderColor, width: 1.2),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: txtColor),
      ),
    );
  }
}

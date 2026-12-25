import 'dart:io';
import 'package:material_ui/material_ui.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/diagnosis_model.dart';
import '../providers/app_provider.dart';
import '../widgets/ai_advisor_sheet.dart';
import '../widgets/ambient_blur_background.dart';

class DiagnosisScreen extends StatefulWidget {
  const DiagnosisScreen({super.key});

  @override
  State<DiagnosisScreen> createState() => _DiagnosisScreenState();
}

class _DiagnosisScreenState extends State<DiagnosisScreen> {
  final ImagePicker _picker = ImagePicker();
  File? _imageFile;
  DiagnosisModel? _result;
  bool _scanning = false;
  String? _error;

  Future<void> _pickAndDiagnose(ImageSource source) async {
    final picked = await _picker.pickImage(source: source, imageQuality: 85);
    if (picked == null || !mounted) return;
    final file = File(picked.path);
    setState(() {
      _imageFile = file;
      _scanning = true;
      _error = null;
      _result = null;
    });

    try {
      final diag = await context.read<AppProvider>().diagnoseLeaf(file);
      if (mounted) setState(() => _result = diag);
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) setState(() => _scanning = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    final farm = app.activeFarm;
    final sm = app.latestTelemetry?.soilMoisturePct;

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(
        title: Text(app.tr('tab_diagnosis'), style: const TextStyle(fontWeight: FontWeight.w800)),
      ),
      floatingActionButton: const AiAdvisorFab(),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 92),
        children: [
          GlassCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  app.tr('diagnosis_title'),
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 6),
                Text(
                  farm != null
                      ? '${farm.farmName} · ${farm.cropType} · ${sm != null ? '${sm.toStringAsFixed(1)}% Soil Moisture' : ''}'
                      : app.tr('diagnosis_hint'),
                  style: TextStyle(fontSize: 13, color: Theme.of(context).hintColor),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: _scanning ? null : () => _pickAndDiagnose(ImageSource.camera),
                        icon: const Icon(Icons.photo_camera_outlined),
                        label: Text(app.tr('scan_camera')),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _scanning ? null : () => _pickAndDiagnose(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_outlined),
                        label: Text(app.tr('pick_gallery')),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          if (_imageFile != null)
            ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: Image.file(_imageFile!, height: 210, width: double.infinity, fit: BoxFit.cover),
            ),
          if (_scanning)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: GlassCard(
                padding: const EdgeInsets.all(14),
                child: Text(_error!, style: const TextStyle(color: AppColors.dangerRed)),
              ),
            ),
          if (_result != null) ...[
            const SizedBox(height: 14),
            if (_result!.isRejectedNonLeaf || _result!.isInconclusive)
              GlassCard(
                padding: const EdgeInsets.all(16),
                child: Row(
                  children: [
                    const Icon(Icons.report_problem_outlined, color: AppColors.warningAmber, size: 28),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _result!.diagnosticCategory,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              color: AppColors.warningAmber,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(_result!.treatmentSummary),
                        ],
                      ),
                    ),
                  ],
                ),
              )
            else
              GlassCard(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text(
                            _result!.predictedDisease.replaceAll('_', ' '),
                            style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                          ),
                        ),
                        Chip(
                          label: Text('${_result!.confidence.toStringAsFixed(0)}%'),
                          visualDensity: VisualDensity.compact,
                        ),
                      ],
                    ),
                    const Divider(height: 18),
                    Text(
                      _result!.treatmentSummary,
                      style: const TextStyle(height: 1.5),
                    ),
                    if (_result!.microclimate != null) ...[
                      const Divider(height: 18),
                      Text(
                        'Microclimate: ${_result!.microclimate}',
                        style: TextStyle(fontSize: 12, color: Theme.of(context).hintColor),
                      ),
                    ],
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }
}

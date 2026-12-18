class DiagnosisModel {
  final String status;
  final String predictedDisease;
  final String diagnosticCategory;
  final double confidence;
  final String treatmentSummary;
  final String? gradCamBase64;
  final Map<String, dynamic>? microclimate;

  const DiagnosisModel({
    required this.status,
    required this.predictedDisease,
    required this.diagnosticCategory,
    required this.confidence,
    required this.treatmentSummary,
    this.gradCamBase64,
    this.microclimate,
  });

  bool get isRejectedNonLeaf =>
      status == 'rejected_non_leaf' ||
      diagnosticCategory.toLowerCase().contains('rejected');

  bool get isInconclusive =>
      status == 'inconclusive' ||
      diagnosticCategory.toLowerCase().contains('inconclusive');

  factory DiagnosisModel.fromJson(Map<String, dynamic> json) {
    final confRaw = (json['confidence'] as num?)?.toDouble() ?? 0.0;
    final confPct = confRaw <= 1.0 ? confRaw * 100.0 : confRaw;
    return DiagnosisModel(
      status: (json['status'] ?? 'success').toString(),
      predictedDisease: (json['predicted_disease'] ?? json['disease_name_ar'] ?? 'Unknown').toString(),
      diagnosticCategory: (json['diagnostic_category'] ?? json['category'] ?? 'Unknown').toString(),
      confidence: double.parse(confPct.toStringAsFixed(1)),
      treatmentSummary: (json['rag_treatment_summary'] ??
              json['treatment_advice'] ??
              json['message'] ??
              'No summary available.')
          .toString(),
      gradCamBase64: json['gradcam_base64']?.toString(),
      microclimate: json['microclimate'] is Map<String, dynamic>
          ? json['microclimate'] as Map<String, dynamic>
          : null,
    );
  }
}

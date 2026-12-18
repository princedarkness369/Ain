import 'package:flutter_test/flutter_test.dart';
import 'package:jordans_eye_mobile/core/l10n.dart';

void main() {
  test('Localization sanity check', () {
    expect(AppL10n.t('ar', 'satellite_scan'), 'فحص فضائي');
    expect(AppL10n.t('en', 'satellite_scan'), 'Scan');
  });
}

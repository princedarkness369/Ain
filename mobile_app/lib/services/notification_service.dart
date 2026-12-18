import 'package:flutter_local_notifications/flutter_local_notifications.dart';

class NotificationService {
  NotificationService._internal();
  static final NotificationService instance = NotificationService._internal();

  final FlutterLocalNotificationsPlugin _plugin = FlutterLocalNotificationsPlugin();
  bool _initialized = false;

  Future<void> init() async {
    if (_initialized) return;
    const androidSettings = AndroidInitializationSettings('@mipmap/ic_launcher');
    const iosSettings = DarwinInitializationSettings(
      requestAlertPermission: true,
      requestBadgePermission: true,
      requestSoundPermission: true,
    );
    const initSettings = InitializationSettings(
      android: androidSettings,
      iOS: iosSettings,
    );
    try {
      await _plugin.initialize(initSettings);
      _initialized = true;
    } catch (_) {
      // Safe no-op on unsupported desktop/test targets
    }
  }

  Future<void> showDroughtAlert({
    required String farmName,
    required String droughtClass,
    required double recommendedWaterM3,
  }) async {
    await init();
    if (!_initialized) return;
    const androidDetails = AndroidNotificationDetails(
      'jordans_eye_drought_alerts',
      'Drought & Irrigation Alerts',
      channelDescription: 'Field alerts for drought risk and irrigation prescriptions',
      importance: Importance.high,
      priority: Priority.high,
    );
    const details = NotificationDetails(android: androidDetails, iOS: DarwinNotificationDetails());
    try {
      await _plugin.show(
        farmName.hashCode,
        "Jordan's Eye: $farmName",
        'Status: $droughtClass | Irrigation: ${recommendedWaterM3.toStringAsFixed(1)} m3/dunum',
        details,
      );
    } catch (_) {}
  }

  Future<void> showIrrigationReminder({
    required String farmName,
    required double waterM3,
  }) async {
    await init();
    if (!_initialized) return;
    const androidDetails = AndroidNotificationDetails(
      'jordans_eye_irrigation',
      'Irrigation Reminders',
      channelDescription: 'Actionable field irrigation reminders',
      importance: Importance.defaultImportance,
      priority: Priority.defaultPriority,
    );
    const details = NotificationDetails(android: androidDetails, iOS: DarwinNotificationDetails());
    try {
      await _plugin.show(
        (farmName.hashCode + 17),
        'Irrigation Reminder: $farmName',
        'Apply ${waterM3.toStringAsFixed(1)} m3/dunum based on FAO-56 telemetry.',
        details,
      );
    } catch (_) {}
  }
}

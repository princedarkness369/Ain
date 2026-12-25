import 'dart:convert';
import 'package:material_ui/material_ui.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../providers/app_provider.dart';
import '../widgets/ambient_blur_background.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  final ImagePicker _picker = ImagePicker();
  final _phoneCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _regionCtrl = TextEditingController();
  String? _pendingProfileB64;
  String? _pendingCoverB64;
  bool _savingProfile = false;
  bool _loadingPdf = false;
  String? _hydratedUserId;

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    _regionCtrl.dispose();
    super.dispose();
  }

  void _syncControllers(AppProvider app) {
    final u = app.user;
    if (u != null && _hydratedUserId != u.userId) {
      _hydratedUserId = u.userId;
      _phoneCtrl.text = u.phoneNumber ?? '';
      _emailCtrl.text = u.email ?? '';
      _regionCtrl.text = u.assignedRegion ?? '';
    }
  }

  Future<void> _pickPhoto({required bool isProfile}) async {
    final app = context.read<AppProvider>();
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined, color: AppColors.emerald),
              title: Text(app.tr('pick_gallery')),
              onTap: () => Navigator.pop(ctx, ImageSource.gallery),
            ),
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined, color: AppColors.emerald),
              title: Text(app.tr('scan_camera')),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
          ],
        ),
      ),
    );
    if (source == null) return;
    try {
      final XFile? picked = await _picker.pickImage(
        source: source,
        maxWidth: isProfile ? 512 : 960,
        imageQuality: 76,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      final b64 = base64Encode(bytes);
      setState(() {
        if (isProfile) {
          _pendingProfileB64 = b64;
        } else {
          _pendingCoverB64 = b64;
        }
      });
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString())),
        );
      }
    }
  }

  Future<void> _saveProfileChanges() async {
    final app = context.read<AppProvider>();
    setState(() => _savingProfile = true);
    try {
      await app.updateProfile(
        phoneNumber: _phoneCtrl.text.trim(),
        email: _emailCtrl.text.trim(),
        assignedRegion: _regionCtrl.text.trim(),
        profilePhotoBase64: _pendingProfileB64,
        coverPhotoBase64: _pendingCoverB64,
      );
      _pendingProfileB64 = null;
      _pendingCoverB64 = null;
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: AppColors.emeraldDeep,
            content: Text(app.tr('profile_saved')),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e.toString().replaceFirst('Exception: ', '')),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _savingProfile = false);
    }
  }

  Future<void> _handleMyReportsTap() async {
    final app = context.read<AppProvider>();
    final role = app.user?.role ?? 'farmer';
    String selectedLang = app.lang == 'en' ? 'en' : 'ar';
    DateTime start = DateTime.now().subtract(const Duration(days: 30));
    DateTime end = DateTime.now();
    final fmt = DateFormat('yyyy-MM-dd');

    final proceed = await showModalBottomSheet<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                app.tr('my_reports'),
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 12),
              Text(
                app.tr('report_language'),
                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 8),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'ar', label: Text('العربية')),
                  ButtonSegment(value: 'en', label: Text('English')),
                ],
                selected: {selectedLang},
                onSelectionChanged: (v) => setSheet(() => selectedLang = v.first),
              ),
              if (role == 'researcher') ...[
                const SizedBox(height: 12),
                ListTile(
                  leading: const Icon(Icons.date_range_outlined),
                  title: Text(app.tr('from_date')),
                  subtitle: Text(fmt.format(start)),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: start,
                      firstDate: DateTime(2020),
                      lastDate: DateTime.now(),
                    );
                    if (picked != null) setSheet(() => start = picked);
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.event_outlined),
                  title: Text(app.tr('to_date')),
                  subtitle: Text(fmt.format(end)),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: end,
                      firstDate: DateTime(2020),
                      lastDate: DateTime.now(),
                    );
                    if (picked != null) setSheet(() => end = picked);
                  },
                ),
              ],
              const SizedBox(height: 16),
              ElevatedButton.icon(
                onPressed: () => Navigator.pop(ctx, true),
                icon: const Icon(Icons.picture_as_pdf_outlined),
                label: Text(app.tr('generate_pdf')),
              ),
            ],
          ),
        ),
      ),
    );
    if (proceed != true) return;
    await _downloadAndOpenPdf(
      lang: selectedLang,
      startDate: role == 'researcher' ? fmt.format(start) : null,
      endDate: role == 'researcher' ? fmt.format(end) : null,
    );
  }

  Future<void> _downloadAndOpenPdf({String lang = 'ar', String? startDate, String? endDate}) async {
    setState(() => _loadingPdf = true);
    try {
      await context.read<AppProvider>().openRolePdfReport(
            lang: lang,
            startDate: startDate,
            endDate: endDate,
          );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _loadingPdf = false);
    }
  }

  Future<void> _editServerUrl() async {
    final app = context.read<AppProvider>();
    final ctrl = TextEditingController(text: app.serverUrl);
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          20,
          20,
          20 + MediaQuery.of(ctx).viewInsets.bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Icon(Icons.dns_outlined, color: AppColors.emerald),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    app.tr('dev_server_config'),
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              app.tr('dev_server_hint'),
              style: TextStyle(fontSize: 12, color: Theme.of(ctx).hintColor),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              keyboardType: TextInputType.url,
              decoration: InputDecoration(
                labelText: app.tr('server_url'),
                hintText: 'http://192.168.1.10:8000',
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                OutlinedButton(
                  onPressed: () async {
                    Navigator.pop(ctx);
                    await app.resetServerUrl();
                  },
                  child: Text(app.tr('reset_default')),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: ElevatedButton(
                    onPressed: () async {
                      final val = ctrl.text.trim();
                      Navigator.pop(ctx);
                      if (val.isNotEmpty) {
                        await app.setServerUrl(val);
                      }
                    },
                    child: Text(app.tr('save_changes')),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    _syncControllers(app);
    final user = app.user;
    final role = user?.role ?? 'farmer';
    final effectiveProfileB64 = _pendingProfileB64 ?? user?.profilePhotoBase64;
    final effectiveCoverB64 = _pendingCoverB64 ?? app.activeFarm?.coverPhotoBase64;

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
                app.tr('tab_profile'),
                style: const TextStyle(fontWeight: FontWeight.w800),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 40),
        children: [
          // Profile & Farm Cover Customization Header
          GlassCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (effectiveCoverB64 != null && effectiveCoverB64.isNotEmpty) ...[
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.memory(
                      base64Decode(effectiveCoverB64),
                      height: 112,
                      width: double.infinity,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                    ),
                  ),
                  const SizedBox(height: 12),
                ],
                Row(
                  children: [
                    GestureDetector(
                      onTap: () => _pickPhoto(isProfile: true),
                      child: Stack(
                        children: [
                          Container(
                            width: 60,
                            height: 60,
                            decoration: BoxDecoration(
                              color: AppColors.emerald.withValues(alpha: 0.14),
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(color: AppColors.emerald.withValues(alpha: 0.4)),
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: effectiveProfileB64 != null && effectiveProfileB64.isNotEmpty
                                ? Image.memory(
                                    base64Decode(effectiveProfileB64),
                                    fit: BoxFit.cover,
                                    errorBuilder: (_, __, ___) => const Icon(
                                      Icons.person_outline,
                                      color: AppColors.emerald,
                                      size: 28,
                                    ),
                                  )
                                : const Icon(Icons.person_outline, color: AppColors.emerald, size: 28),
                          ),
                          Positioned(
                            bottom: 0,
                            right: 0,
                            child: Container(
                              padding: const EdgeInsets.all(3),
                              decoration: const BoxDecoration(
                                color: AppColors.emeraldDeep,
                                shape: BoxShape.circle,
                              ),
                              child: const Icon(Icons.camera_alt_outlined, size: 12, color: Colors.white),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  user?.fullName ?? 'Field User',
                                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Image.asset(
                                'assets/images/logo.png',
                                height: 24,
                                fit: BoxFit.contain,
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Wrap(
                            spacing: 8,
                            runSpacing: 4,
                            children: [
                              Chip(
                                label: Text(app.tr('role_$role'), style: const TextStyle(fontSize: 12)),
                                visualDensity: VisualDensity.compact,
                              ),
                              if (role == 'agronomist' &&
                                  user?.companyName != null &&
                                  user!.companyName!.isNotEmpty)
                                Chip(
                                  avatar: const Icon(Icons.business_outlined, size: 15),
                                  label: Text(user.companyName!, style: const TextStyle(fontSize: 12)),
                                  visualDensity: VisualDensity.compact,
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickPhoto(isProfile: true),
                        icon: const Icon(Icons.account_circle_outlined, size: 18),
                        label: Text(app.tr('profile_photo'), style: const TextStyle(fontSize: 12.5)),
                      ),
                    ),
                    if (app.activeFarm != null) ...[
                      const SizedBox(width: 10),
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () => _pickPhoto(isProfile: false),
                          icon: const Icon(Icons.photo_library_outlined, size: 18),
                          label: Text(app.tr('farm_cover_photo'), style: const TextStyle(fontSize: 12.5)),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: _phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: InputDecoration(
                    labelText: app.tr('phone_number'),
                    prefixIcon: const Icon(Icons.phone_outlined),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  decoration: InputDecoration(
                    labelText: app.tr('email'),
                    prefixIcon: const Icon(Icons.alternate_email_outlined),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _regionCtrl,
                  decoration: InputDecoration(
                    labelText: app.tr('region_area'),
                    prefixIcon: const Icon(Icons.location_on_outlined),
                  ),
                ),
                const SizedBox(height: 12),
                ElevatedButton.icon(
                  onPressed: _savingProfile ? null : _saveProfileChanges,
                  icon: _savingProfile
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.check_circle_outline),
                  label: Text(app.tr('save_changes')),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // My Reports Entry Card placed right above Settings
          GlassCard(
            onTap: _loadingPdf ? null : _handleMyReportsTap,
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: AppColors.emerald.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: _loadingPdf
                      ? const Padding(
                          padding: EdgeInsets.all(11),
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.picture_as_pdf_outlined, color: AppColors.emerald),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        app.tr('my_reports'),
                        style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        app.tr('my_reports_sub'),
                        style: TextStyle(fontSize: 12, color: Theme.of(context).hintColor),
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right_outlined),
              ],
            ),
          ),

          if (role == 'agronomist') ...[
            const SizedBox(height: 10),
            GlassCard(
              child: ListTile(
                leading: const Icon(Icons.workspace_premium_outlined, color: AppColors.emerald),
                title: Text(
                  app.tr('saas_upgrade'),
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                ),
              ),
            ),
          ],
          const SizedBox(height: 14),

          // Clean User Settings (No technical Server URL exposed)
          GlassCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 6),
                  child: Text(
                    app.tr('settings'),
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
                  ),
                ),
                ListTile(
                  leading: const Icon(Icons.translate_outlined),
                  title: Text(app.tr('language')),
                  trailing: Text(app.lang == 'ar' ? 'العربية' : 'English',
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                  onTap: app.toggleLanguage,
                ),
                const Divider(height: 1),
                SwitchListTile(
                  secondary: const Icon(Icons.dark_mode_outlined),
                  title: Text(app.tr('dark_mode')),
                  value: app.isDarkMode,
                  onChanged: (_) => app.toggleDarkMode(),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.logout_outlined, color: AppColors.dangerRed),
                  title: Text(
                    app.tr('logout'),
                    style: const TextStyle(color: AppColors.dangerRed, fontWeight: FontWeight.w700),
                  ),
                  onTap: app.logout,
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Center(
            child: GestureDetector(
              onLongPress: _editServerUrl,
              child: Text(
                app.tr('version_label'),
                style: TextStyle(fontSize: 11.5, color: Theme.of(context).hintColor),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

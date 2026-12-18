import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../providers/app_provider.dart';
import '../widgets/ambient_blur_background.dart';
import '../widgets/realistic_earth_globe.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final _formKey = GlobalKey<FormState>();
  bool _isRegister = false;
  bool _obscurePassword = true;
  String _role = 'farmer';

  final _identifierCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _regionCtrl = TextEditingController();
  final _companyCtrl = TextEditingController();

  @override
  void dispose() {
    _identifierCtrl.dispose();
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _nameCtrl.dispose();
    _regionCtrl.dispose();
    _companyCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final app = context.read<AppProvider>();
    if (_isRegister) {
      await app.register(
        fullName: _nameCtrl.text.trim(),
        password: _passwordCtrl.text,
        role: _role,
        email: _emailCtrl.text.trim(),
        assignedRegion: _regionCtrl.text.trim(),
        companyName: _role == 'agronomist' ? _companyCtrl.text.trim() : null,
      );
    } else {
      await app.login(_identifierCtrl.text.trim(), _passwordCtrl.text);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();

    return AmbientBlurBackground(
      pageOffset: _isRegister ? 1.0 : 0.0,
      enableFallingLeaves: true,
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 20),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 460),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Flexible(
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Image.asset(
                                'assets/images/logo.png',
                                height: 34,
                                fit: BoxFit.contain,
                              ),
                              const SizedBox(width: 10),
                              Flexible(
                                child: Text(
                                  app.tr('app_name'),
                                  style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Row(
                          children: [
                            IconButton(
                              onPressed: app.toggleLanguage,
                              icon: const Icon(Icons.translate_outlined),
                              tooltip: app.tr('language'),
                            ),
                            IconButton(
                              onPressed: app.toggleDarkMode,
                              icon: Icon(
                                app.isDarkMode ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
                              ),
                              tooltip: app.tr('dark_mode'),
                            ),
                          ],
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      app.tr('app_subtitle'),
                      style: TextStyle(color: Theme.of(context).hintColor, fontSize: 13),
                    ),
                    const SizedBox(height: 18),
                    const Center(
                      child: RealisticEarthGlobe(
                        size: 204,
                        lat: 31.95,
                        lon: 35.91,
                      ),
                    ),
                    const SizedBox(height: 20),
                    GlassCard(
                      padding: const EdgeInsets.all(18),
                      child: Form(
                        key: _formKey,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            SegmentedButton<bool>(
                              segments: [
                                ButtonSegment(value: false, label: Text(app.tr('login'))),
                                ButtonSegment(value: true, label: Text(app.tr('register'))),
                              ],
                              selected: {_isRegister},
                              onSelectionChanged: (v) {
                                app.clearError();
                                setState(() => _isRegister = v.first);
                              },
                            ),
                            const SizedBox(height: 16),
                            if (_isRegister) ...[
                              TextFormField(
                                controller: _nameCtrl,
                                textInputAction: TextInputAction.next,
                                decoration: InputDecoration(
                                  labelText: app.tr('full_name'),
                                  prefixIcon: const Icon(Icons.person_outline),
                                ),
                                validator: (v) =>
                                    (v == null || v.trim().isEmpty) ? app.tr('field_required') : null,
                              ),
                              const SizedBox(height: 12),
                              TextFormField(
                                controller: _emailCtrl,
                                keyboardType: TextInputType.emailAddress,
                                textInputAction: TextInputAction.next,
                                decoration: InputDecoration(
                                  labelText: app.tr('email'),
                                  prefixIcon: const Icon(Icons.alternate_email_outlined),
                                ),
                                validator: (v) {
                                  final val = (v ?? '').trim();
                                  if (val.isEmpty) return app.tr('field_required');
                                  if (!val.contains('@')) return app.tr('invalid_email');
                                  return null;
                                },
                              ),
                            ] else ...[
                              TextFormField(
                                controller: _identifierCtrl,
                                keyboardType: TextInputType.text,
                                textInputAction: TextInputAction.next,
                                decoration: InputDecoration(
                                  labelText: app.tr('identifier'),
                                  prefixIcon: const Icon(Icons.person_outline),
                                ),
                                validator: (v) =>
                                    (v == null || v.trim().isEmpty) ? app.tr('field_required') : null,
                              ),
                            ],
                            const SizedBox(height: 12),
                            TextFormField(
                              controller: _passwordCtrl,
                              obscureText: _obscurePassword,
                              textInputAction: _isRegister ? TextInputAction.next : TextInputAction.done,
                              onFieldSubmitted: (_) {
                                if (!_isRegister && !app.isLoading) {
                                  _submit();
                                }
                              },
                              decoration: InputDecoration(
                                labelText: app.tr('password'),
                                prefixIcon: const Icon(Icons.lock_outline),
                                suffixIcon: IconButton(
                                  onPressed: () =>
                                      setState(() => _obscurePassword = !_obscurePassword),
                                  icon: Icon(
                                    _obscurePassword
                                        ? Icons.visibility_outlined
                                        : Icons.visibility_off_outlined,
                                  ),
                                ),
                              ),
                              validator: (v) {
                                final val = v ?? '';
                                if (val.isEmpty) return app.tr('field_required');
                                if (_isRegister && val.length < 6) {
                                  return app.tr('password_min_6');
                                }
                                return null;
                              },
                            ),
                            if (_isRegister) ...[
                              const SizedBox(height: 12),
                              DropdownButtonFormField<String>(
                                initialValue: _role,
                                decoration: InputDecoration(
                                  labelText: app.tr('role'),
                                  prefixIcon: const Icon(Icons.badge_outlined),
                                ),
                                items: [
                                  DropdownMenuItem(
                                      value: 'farmer', child: Text(app.tr('role_farmer'))),
                                  DropdownMenuItem(
                                      value: 'agronomist', child: Text(app.tr('role_agronomist'))),
                                  DropdownMenuItem(
                                      value: 'researcher', child: Text(app.tr('role_researcher'))),
                                ],
                                onChanged: (v) => setState(() => _role = v ?? 'farmer'),
                              ),
                              const SizedBox(height: 12),
                              TextFormField(
                                controller: _regionCtrl,
                                textInputAction: TextInputAction.next,
                                decoration: InputDecoration(
                                  labelText: app.tr('region_local_label'),
                                  hintText: app.tr('region_local_hint'),
                                  prefixIcon: const Icon(Icons.location_on_outlined),
                                ),
                                validator: (v) =>
                                    (v == null || v.trim().isEmpty) ? app.tr('field_required') : null,
                              ),
                              if (_role == 'agronomist') ...[
                                const SizedBox(height: 12),
                                TextFormField(
                                  controller: _companyCtrl,
                                  decoration: InputDecoration(
                                    labelText: app.tr('company_name'),
                                    prefixIcon: const Icon(Icons.business_outlined),
                                  ),
                                ),
                              ],
                            ],
                            if (app.errorMessage != null) ...[
                              const SizedBox(height: 12),
                              Text(
                                app.errorMessage!,
                                style: const TextStyle(color: AppColors.dangerRed, fontSize: 13),
                              ),
                            ],
                            const SizedBox(height: 16),
                            ElevatedButton(
                              onPressed: app.isLoading ? null : _submit,
                              child: app.isLoading
                                  ? const SizedBox(
                                      width: 20,
                                      height: 20,
                                      child: CircularProgressIndicator(
                                          strokeWidth: 2, color: Colors.white),
                                    )
                                  : Text(_isRegister ? app.tr('register') : app.tr('login')),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

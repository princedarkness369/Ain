import 'package:material_ui/material_ui.dart';
import 'auth_screen.dart';

/// Compatibility wrapper forwarding to [AuthScreen].
class SplashLoginScreen extends StatelessWidget {
  const SplashLoginScreen({super.key});

  @override
  Widget build(BuildContext context) => const AuthScreen();
}

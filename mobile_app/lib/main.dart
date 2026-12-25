import 'package:cupertino_ui/cupertino_ui.dart' show GlobalCupertinoLocalizations;
import 'package:flutter_localizations/flutter_localizations.dart' show GlobalWidgetsLocalizations;
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'core/theme.dart';
import 'providers/app_provider.dart';
import 'screens/auth_screen.dart';
import 'screens/home_shell.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(
    ChangeNotifierProvider(
      create: (_) => AppProvider(),
      child: const JordansEyeApp(),
    ),
  );
}

class JordansEyeApp extends StatelessWidget {
  const JordansEyeApp({super.key});

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    final locale = Locale(app.lang);

    return MaterialApp(
      title: "Jordan's Eye | عين الأردن",
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(lang: app.lang),
      darkTheme: AppTheme.dark(lang: app.lang),
      themeMode: app.isDarkMode ? ThemeMode.dark : ThemeMode.light,
      locale: locale,
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: !app.initialized
          ? const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            )
          : (app.user == null ? const AuthScreen() : const HomeShell()),
    );
  }
}

import 'package:material_ui/material_ui.dart';
import 'package:google_fonts/google_fonts.dart';

class AppColors {
  // Sunlight-Readable Botanical Light Palette
  static const Color lightBg = Color(0xFFF4F7F5);
  static const Color lightCard = Color(0xFFFAFDFB);
  static const Color lightBorder = Color(0xFFDCE5E0);
  static const Color lightTextPrimary = Color(0xFF0E1714);
  static const Color lightTextSecondary = Color(0xFF475B53);

  // Field Dark Mode Palette
  static const Color darkBg = Color(0xFF0E1113);
  static const Color darkCard = Color(0xFF151B1E);
  static const Color darkBorder = Color(0xFF263230);
  static const Color darkTextPrimary = Color(0xFFF2F7F5);
  static const Color darkTextSecondary = Color(0xFF9DB0A8);

  // Shared Botanical Emerald & Earth Observation Accents
  static const Color emerald = Color(0xFF10A37F);
  static const Color emeraldDeep = Color(0xFF0D8A6A);
  static const Color cyanOrbit = Color(0xFF2DD4BF);
  static const Color warningAmber = Color(0xFFF59E0B);
  static const Color dangerRed = Color(0xFFDC2626);
  static const Color globeSpace = Color(0xFF07110E);
}

class AppTheme {
  /// Classic Naskh typography for Arabic (`Noto Naskh Arabic`), crisp humanist
  /// sans for English (`Source Sans 3`), with connected `letterSpacing: 0`
  /// and comfortable `height: 1.55` for Arabic text.
  static TextTheme _buildTextTheme({
    required TextTheme base,
    required Color primaryColor,
    required Color secondaryColor,
    required String lang,
  }) {
    final isAr = lang != 'en';
    final themed = isAr
        ? GoogleFonts.notoNaskhArabicTextTheme(base)
        : GoogleFonts.sourceSans3TextTheme(base);
    final bodyHeight = isAr ? 1.55 : 1.45;
    final headHeight = isAr ? 1.38 : 1.25;
    TextStyle? tune(TextStyle? s, {required Color color, required double height}) {
      if (s == null) return null;
      return s.copyWith(
        color: color,
        height: height,
        letterSpacing: isAr ? 0.0 : s.letterSpacing,
      );
    }

    return themed.copyWith(
      displayLarge: tune(themed.displayLarge, color: primaryColor, height: headHeight),
      displayMedium: tune(themed.displayMedium, color: primaryColor, height: headHeight),
      displaySmall: tune(themed.displaySmall, color: primaryColor, height: headHeight),
      headlineLarge: tune(themed.headlineLarge, color: primaryColor, height: headHeight),
      headlineMedium: tune(themed.headlineMedium, color: primaryColor, height: headHeight),
      headlineSmall: tune(themed.headlineSmall, color: primaryColor, height: headHeight),
      titleLarge: tune(themed.titleLarge, color: primaryColor, height: headHeight),
      titleMedium: tune(themed.titleMedium, color: primaryColor, height: bodyHeight),
      titleSmall: tune(themed.titleSmall, color: primaryColor, height: bodyHeight),
      bodyLarge: tune(themed.bodyLarge, color: primaryColor, height: bodyHeight),
      bodyMedium: tune(themed.bodyMedium, color: primaryColor, height: bodyHeight),
      bodySmall: tune(themed.bodySmall, color: secondaryColor, height: bodyHeight),
      labelLarge: tune(themed.labelLarge, color: primaryColor, height: bodyHeight),
      labelMedium: tune(themed.labelMedium, color: secondaryColor, height: bodyHeight),
      labelSmall: tune(themed.labelSmall, color: secondaryColor, height: bodyHeight),
    );
  }

  /// Crisp tabular numeric style (`IBM Plex Sans Arabic`) for telemetry KPIs,
  /// coordinates, and weather values.
  static TextStyle dataTextStyle({
    double fontSize = 13,
    FontWeight fontWeight = FontWeight.w700,
    Color? color,
    double? height,
  }) {
    return GoogleFonts.ibmPlexSansArabic(
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      height: height ?? 1.35,
      letterSpacing: 0.0,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
  }

  static ThemeData light({String lang = 'ar'}) {
    final base = ThemeData.light(useMaterial3: true);
    final textTheme = _buildTextTheme(
      base: base.textTheme,
      primaryColor: AppColors.lightTextPrimary,
      secondaryColor: AppColors.lightTextSecondary,
      lang: lang,
    );
    final isAr = lang != 'en';
    final btnTextStyle = (isAr
            ? GoogleFonts.notoNaskhArabic(fontWeight: FontWeight.w700, fontSize: 15, letterSpacing: 0.0)
            : GoogleFonts.sourceSans3(fontWeight: FontWeight.w700, fontSize: 15));
    return base.copyWith(
      scaffoldBackgroundColor: AppColors.lightBg,
      textTheme: textTheme,
      primaryTextTheme: textTheme,
      colorScheme: const ColorScheme.light(
        primary: AppColors.emerald,
        onPrimary: Colors.white,
        secondary: AppColors.emeraldDeep,
        onSecondary: Colors.white,
        surface: AppColors.lightCard,
        onSurface: AppColors.lightTextPrimary,
        outline: AppColors.lightBorder,
        error: AppColors.dangerRed,
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: AppColors.lightCard.withValues(alpha: 0.72),
        foregroundColor: AppColors.lightTextPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        titleTextStyle: textTheme.titleLarge?.copyWith(fontSize: 18, fontWeight: FontWeight.w700),
        shape: Border(bottom: BorderSide(color: AppColors.lightBorder.withValues(alpha: 0.7), width: 1)),
      ),
      cardTheme: CardThemeData(
        color: AppColors.lightCard.withValues(alpha: 0.72),
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: Colors.white.withValues(alpha: 0.65), width: 1),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: AppColors.emerald,
          foregroundColor: Colors.white,
          minimumSize: const Size(48, 48),
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: btnTextStyle,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: AppColors.emeraldDeep,
          minimumSize: const Size(48, 48),
          side: const BorderSide(color: AppColors.lightBorder, width: 1.2),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: btnTextStyle.copyWith(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.lightCard.withValues(alpha: 0.78),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.lightBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.lightBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.emerald, width: 1.5),
        ),
      ),
      iconTheme: const IconThemeData(size: 22, color: AppColors.lightTextPrimary),
    );
  }

  static ThemeData dark({String lang = 'ar'}) {
    final base = ThemeData.dark(useMaterial3: true);
    final textTheme = _buildTextTheme(
      base: base.textTheme,
      primaryColor: AppColors.darkTextPrimary,
      secondaryColor: AppColors.darkTextSecondary,
      lang: lang,
    );
    final isAr = lang != 'en';
    final btnTextStyle = (isAr
            ? GoogleFonts.notoNaskhArabic(fontWeight: FontWeight.w700, fontSize: 15, letterSpacing: 0.0)
            : GoogleFonts.sourceSans3(fontWeight: FontWeight.w700, fontSize: 15));
    return base.copyWith(
      scaffoldBackgroundColor: AppColors.darkBg,
      textTheme: textTheme,
      primaryTextTheme: textTheme,
      colorScheme: const ColorScheme.dark(
        primary: AppColors.emerald,
        onPrimary: Colors.white,
        secondary: AppColors.cyanOrbit,
        onSecondary: AppColors.darkBg,
        surface: AppColors.darkCard,
        onSurface: AppColors.darkTextPrimary,
        outline: AppColors.darkBorder,
        error: AppColors.dangerRed,
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: AppColors.darkCard.withValues(alpha: 0.72),
        foregroundColor: AppColors.darkTextPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        titleTextStyle: textTheme.titleLarge?.copyWith(fontSize: 18, fontWeight: FontWeight.w700),
        shape: Border(bottom: BorderSide(color: AppColors.darkBorder.withValues(alpha: 0.75), width: 1)),
      ),
      cardTheme: CardThemeData(
        color: AppColors.darkCard.withValues(alpha: 0.70),
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: Colors.white.withValues(alpha: 0.10), width: 1),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: AppColors.emerald,
          foregroundColor: Colors.white,
          minimumSize: const Size(48, 48),
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: btnTextStyle,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: AppColors.emerald,
          minimumSize: const Size(48, 48),
          side: const BorderSide(color: AppColors.darkBorder, width: 1.2),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: btnTextStyle.copyWith(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.darkCard.withValues(alpha: 0.76),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: AppColors.emerald, width: 1.5),
        ),
      ),
      iconTheme: const IconThemeData(size: 22, color: AppColors.darkTextPrimary),
    );
  }
}

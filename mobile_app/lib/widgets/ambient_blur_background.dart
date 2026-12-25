import 'package:material_ui/material_ui.dart';
import '../core/theme.dart';

/// Lightweight static gradient/contrast backdrop with zero particle or leaf animations
/// so mobile RAM and CPU usage remain minimal.
class AmbientBlurBackground extends StatelessWidget {
  final Widget child;
  final double pageOffset;
  final Duration duration;
  final Curve curve;

  const AmbientBlurBackground({
    super.key,
    required this.child,
    this.pageOffset = 0.0,
    this.duration = const Duration(milliseconds: 560),
    this.curve = Curves.easeOutCubic,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final baseBg = isDark ? AppColors.darkBg : AppColors.lightBg;
    final accentTint = isDark
        ? const Color(0xFF10A37F).withValues(alpha: 0.14)
        : const Color(0xFF10A37F).withValues(alpha: 0.08);
    final softTint = isDark
        ? const Color(0xFF0B2920).withValues(alpha: 0.35)
        : const Color(0xFFA7F3D0).withValues(alpha: 0.24);

    return DecoratedBox(
      decoration: BoxDecoration(
        color: baseBg,
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            Color.alphaBlend(accentTint, baseBg),
            baseBg,
            Color.alphaBlend(softTint, baseBg),
          ],
          stops: const [0.0, 0.52, 1.0],
        ),
      ),
      child: child,
    );
  }
}

/// Clean high-contrast surface card designed to sit over [AmbientBlurBackground].
class GlassCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry? padding;
  final double borderRadius;
  final VoidCallback? onTap;
  final Color? borderColor;

  const GlassCard({
    super.key,
    required this.child,
    this.padding,
    this.borderRadius = 18,
    this.onTap,
    this.borderColor,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final fill = isDark
        ? AppColors.darkCard.withValues(alpha: 0.92)
        : Colors.white.withValues(alpha: 0.96);
    final edge = borderColor ??
        (isDark
            ? Colors.white.withValues(alpha: 0.12)
            : AppColors.lightBorder);

    final content = padding != null ? Padding(padding: padding!, child: child) : child;

    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(borderRadius),
        boxShadow: [
          BoxShadow(
            color: isDark
                ? Colors.black.withValues(alpha: 0.24)
                : const Color(0xFF0E1714).withValues(alpha: 0.05),
            blurRadius: 16,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(borderRadius),
        child: Material(
          color: fill,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(borderRadius),
            side: BorderSide(color: edge, width: 1.1),
          ),
          child: onTap != null
              ? InkWell(
                  borderRadius: BorderRadius.circular(borderRadius),
                  onTap: onTap,
                  child: content,
                )
              : content,
        ),
      ),
    );
  }
}

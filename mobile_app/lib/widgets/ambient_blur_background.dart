import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import '../core/theme.dart';

/// Ambient botanical aurora backdrop with horizontal parallax blurred gradient orbs
/// (`#10A37F`, `#6EE7B7`, `#A7F3D0`) that glide smoothly when switching tabs or pages.
class AmbientBlurBackground extends StatefulWidget {
  final Widget child;
  final double pageOffset;
  final Duration duration;
  final Curve curve;
  final bool enableFallingLeaves;

  const AmbientBlurBackground({
    super.key,
    required this.child,
    this.pageOffset = 0.0,
    this.duration = const Duration(milliseconds: 560),
    this.curve = Curves.easeOutCubic,
    this.enableFallingLeaves = false,
  });

  @override
  State<AmbientBlurBackground> createState() => _AmbientBlurBackgroundState();
}

class _AmbientBlurBackgroundState extends State<AmbientBlurBackground>
    with SingleTickerProviderStateMixin {
  static const Color _orbEmerald = Color(0xFF10A37F);
  static const Color _orbMint = Color(0xFF6EE7B7);
  static const Color _orbSoftMint = Color(0xFFA7F3D0);

  late final AnimationController _ambientCtrl;

  @override
  void initState() {
    super.initState();
    _ambientCtrl = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 16),
    )..repeat();
  }

  @override
  void dispose() {
    _ambientCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final baseBg = isDark ? AppColors.darkBg : AppColors.lightBg;

    return ColoredBox(
      color: baseBg,
      child: Stack(
        fit: StackFit.expand,
        children: [
          RepaintBoundary(
            child: ClipRect(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final w = constraints.maxWidth;
                  final h = constraints.maxHeight;
                  return TweenAnimationBuilder<double>(
                    tween: Tween<double>(end: widget.pageOffset),
                    duration: widget.duration,
                    curve: widget.curve,
                    builder: (context, t, _) {
                      return AnimatedBuilder(
                        animation: _ambientCtrl,
                        builder: (context, _) {
                          final phase = _ambientCtrl.value * math.pi * 2.0;
                          final breath1 = math.sin(phase) * w * 0.045;
                          final breath2 = math.cos(phase + 1.4) * w * 0.04;

                          final shiftPrimary =
                              math.sin(t * 1.05) * w * 0.25 - (t - 1.0) * w * 0.12 + breath1;
                          final shiftSecondary =
                              math.cos(t * 0.92) * w * 0.23 + (t - 1.0) * w * 0.16 + breath2;
                          final shiftTertiary =
                              math.sin(t * 1.25 + 1.2) * w * 0.26 - (t - 1.5) * w * 0.14 - breath1;

                          final driftY1 = math.cos(t * 0.85) * h * 0.06 + math.sin(phase) * h * 0.025;
                          final driftY2 = math.sin(t * 0.95) * h * 0.07 + math.cos(phase) * h * 0.025;

                          return Stack(
                            fit: StackFit.expand,
                            children: [
                              // Orb 1: Deep Emerald (#10A37F)
                              Positioned(
                                top: -h * 0.10 + driftY1,
                                left: w * 0.02 + shiftPrimary,
                                child: _GradientOrb(
                                  size: math.max(w, h) * 0.68,
                                  color: _orbEmerald,
                                  alpha: isDark ? 0.38 : 0.56,
                                ),
                              ),
                              // Orb 2: Mint Glow (#6EE7B7)
                              Positioned(
                                top: h * 0.20 + driftY2,
                                right: -w * 0.10 - shiftSecondary,
                                child: _GradientOrb(
                                  size: math.max(w, h) * 0.62,
                                  color: _orbMint,
                                  alpha: isDark ? 0.30 : 0.60,
                                ),
                              ),
                              // Orb 3: Soft Mint (#A7F3D0)
                              Positioned(
                                bottom: -h * 0.12 - driftY1,
                                left: w * 0.10 + shiftTertiary,
                                child: _GradientOrb(
                                  size: math.max(w, h) * 0.66,
                                  color: _orbSoftMint,
                                  alpha: isDark ? 0.26 : 0.64,
                                ),
                              ),
                              // Gaussian BackdropFilter blur layer
                              Positioned.fill(
                                child: BackdropFilter(
                                  filter: ui.ImageFilter.blur(sigmaX: 70, sigmaY: 70),
                                  child: ColoredBox(
                                    color: baseBg.withValues(alpha: isDark ? 0.18 : 0.12),
                                  ),
                                ),
                              ),
                            ],
                          );
                        },
                      );
                    },
                  );
                },
              ),
            ),
          ),
          if (widget.enableFallingLeaves) _FallingBotanicalLeavesLayer(isDark: isDark),
          widget.child,
        ],
      ),
    );
  }
}

class _FallingBotanicalLeavesLayer extends StatefulWidget {
  final bool isDark;
  const _FallingBotanicalLeavesLayer({required this.isDark});

  @override
  State<_FallingBotanicalLeavesLayer> createState() => _FallingBotanicalLeavesLayerState();
}

class _FallingBotanicalLeavesLayerState extends State<_FallingBotanicalLeavesLayer>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 18),
    )..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _ctrl,
          builder: (_, __) => CustomPaint(
            painter: _FallingLeavesPainter(progress: _ctrl.value, isDark: widget.isDark),
            size: Size.infinite,
          ),
        ),
      ),
    );
  }
}

class _FallingLeavesPainter extends CustomPainter {
  final double progress;
  final bool isDark;

  _FallingLeavesPainter({required this.progress, required this.isDark});

  static const _seeds = [
    (0.06, 0.00, 1.0, 10.5, 0.20),
    (0.18, 0.28, 1.15, 8.8, 0.17),
    (0.31, 0.62, 0.92, 11.2, 0.22),
    (0.45, 0.14, 1.08, 9.2, 0.19),
    (0.58, 0.44, 0.96, 11.0, 0.21),
    (0.71, 0.78, 1.22, 8.6, 0.17),
    (0.83, 0.36, 1.04, 10.0, 0.20),
    (0.93, 0.90, 1.18, 9.0, 0.18),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final baseColor = isDark ? const Color(0xFF6EE7B7) : AppColors.emerald;
    final paint = Paint()..style = PaintingStyle.fill;
    final veinPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8;

    for (final s in _seeds) {
      final (xFrac, phase, speed, leafRadius, alpha) = s;
      final t = (progress * speed + phase) % 1.0;
      final fade = t < 0.12 ? (t / 0.12) : (t > 0.88 ? (1.0 - t) / 0.12 : 1.0);
      final x = xFrac * size.width + math.sin(t * math.pi * 2.0 + phase * 6.0) * 26.0;
      final y = -20.0 + t * (size.height + 40.0);
      final angle = t * math.pi * 2.2 + phase * 4.0;

      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(angle);
      paint.color = baseColor.withValues(alpha: alpha * fade);
      veinPaint.color = baseColor.withValues(alpha: (alpha + 0.08) * fade);

      final path = Path()
        ..moveTo(0, -leafRadius)
        ..quadraticBezierTo(leafRadius * 0.92, -leafRadius * 0.1, 0, leafRadius)
        ..quadraticBezierTo(-leafRadius * 0.92, -leafRadius * 0.1, 0, -leafRadius)
        ..close();
      canvas.drawPath(path, paint);
      canvas.drawLine(Offset(0, -leafRadius * 0.7), Offset(0, leafRadius * 0.85), veinPaint);
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(covariant _FallingLeavesPainter oldDelegate) =>
      oldDelegate.progress != progress || oldDelegate.isDark != isDark;
}

class _GradientOrb extends StatelessWidget {
  final double size;
  final Color color;
  final double alpha;

  const _GradientOrb({
    required this.size,
    required this.color,
    required this.alpha,
  });

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(
            colors: [
              color.withValues(alpha: alpha),
              color.withValues(alpha: alpha * 0.45),
              color.withValues(alpha: 0.0),
            ],
            stops: const [0.0, 0.52, 1.0],
          ),
        ),
      ),
    );
  }
}

/// Translucent frosted glass surface card designed to sit over [AmbientBlurBackground].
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
        ? AppColors.darkCard.withValues(alpha: 0.78)
        : Colors.white.withValues(alpha: 0.88);
    final edge = borderColor ??
        (isDark
            ? Colors.white.withValues(alpha: 0.11)
            : AppColors.lightBorder);

    final content = padding != null ? Padding(padding: padding!, child: child) : child;

    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(borderRadius),
        boxShadow: [
          BoxShadow(
            color: isDark
                ? Colors.black.withValues(alpha: 0.26)
                : const Color(0xFF0E1714).withValues(alpha: 0.06),
            blurRadius: 20,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(borderRadius),
        child: BackdropFilter(
          filter: ui.ImageFilter.blur(sigmaX: 16, sigmaY: 16),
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
      ),
    );
  }
}

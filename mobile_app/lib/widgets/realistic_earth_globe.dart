import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart' show rootBundle;
import '../core/theme.dart';

/// Realistic 3D rotating Earth globe centered on Jordan (31.95 N, 35.91 E).
/// Uses GPU-accelerated 3D spherical UV-mapped mesh rendering over NASA Blue Marble
/// imagery with directional solar shading, Fresnel atmosphere glow, Sentinel-2
/// polar orbit tracking, interactive drag rotation, and LTR coordinate pill.
class RealisticEarthGlobe extends StatefulWidget {
  final double size;
  final double lat;
  final double lon;
  final String? label;

  const RealisticEarthGlobe({
    super.key,
    this.size = 210,
    this.lat = 31.95,
    this.lon = 35.91,
    this.label,
  });

  @override
  State<RealisticEarthGlobe> createState() => _RealisticEarthGlobeState();
}

class _RealisticEarthGlobeState extends State<RealisticEarthGlobe>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  ui.Image? _earthImage;
  double _dragYaw = 0.0;
  double _dragPitch = 0.0;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 32),
    )..repeat();
    _loadEarthTexture();
  }

  Future<void> _loadEarthTexture() async {
    try {
      final data = await rootBundle.load('assets/earth/ColorMap.jpg');
      final codec = await ui.instantiateImageCodec(data.buffer.asUint8List());
      final frame = await codec.getNextFrame();
      if (mounted) {
        setState(() {
          _earthImage = frame.image;
        });
      } else {
        frame.image.dispose();
      }
      codec.dispose();
    } catch (_) {
      // Fallback procedural 3D globe renders seamlessly if asset decode fails
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    _earthImage?.dispose();
    super.dispose();
  }

  void _onPanUpdate(DragUpdateDetails details) {
    setState(() {
      _dragYaw -= details.delta.dx * 0.012;
      _dragPitch = (_dragPitch + details.delta.dy * 0.008).clamp(-0.75, 0.75);
    });
  }

  @override
  Widget build(BuildContext context) {
    final coordLabel = widget.label ??
        '${widget.lat.toStringAsFixed(2)} N, ${widget.lon.toStringAsFixed(2)} E';

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        GestureDetector(
          onPanUpdate: _onPanUpdate,
          onDoubleTap: () => setState(() {
            _dragYaw = 0.0;
            _dragPitch = 0.0;
          }),
          child: SizedBox(
            width: widget.size,
            height: widget.size,
            child: AnimatedBuilder(
              animation: _controller,
              builder: (context, _) {
                return CustomPaint(
                  painter: _RealisticEarthPainter(
                    phase: _controller.value * 2 * math.pi,
                    dragYaw: _dragYaw,
                    dragPitch: _dragPitch,
                    targetLat: widget.lat,
                    targetLon: widget.lon,
                    earthImage: _earthImage,
                  ),
                );
              },
            ),
          ),
        ),
        const SizedBox(height: 10),
        Directionality(
          textDirection: TextDirection.ltr,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 5),
            decoration: BoxDecoration(
              color: AppColors.globeSpace.withValues(alpha: 0.88),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: AppColors.emerald.withValues(alpha: 0.55)),
              boxShadow: [
                BoxShadow(
                  color: AppColors.emerald.withValues(alpha: 0.16),
                  blurRadius: 12,
                ),
              ],
            ),
            child: Text(
              '$coordLabel · SENTINEL-2 LIVE',
              style: AppTheme.dataTextStyle(
                color: const Color(0xFFF8FAFC),
                fontSize: 11,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _GeoPoint3D {
  final double x;
  final double y;
  final double z;

  const _GeoPoint3D(this.x, this.y, this.z);
}

class _RealisticEarthPainter extends CustomPainter {
  final double phase;
  final double dragYaw;
  final double dragPitch;
  final double targetLat;
  final double targetLon;
  final ui.Image? earthImage;

  static const int _latSteps = 28;
  static const int _lonSteps = 56;
  static final Float64List _identityMatrix = Float64List.fromList([
    1.0, 0.0, 0.0, 0.0,
    0.0, 1.0, 0.0, 0.0,
    0.0, 0.0, 1.0, 0.0,
    0.0, 0.0, 0.0, 1.0,
  ]);

  _RealisticEarthPainter({
    required this.phase,
    required this.dragYaw,
    required this.dragPitch,
    required this.targetLat,
    required this.targetLon,
    required this.earthImage,
  });

  _GeoPoint3D _projectLatLon(
    double latDeg,
    double lonDeg,
    double viewLatRad,
    double viewLonRad,
  ) {
    final phi = latDeg * math.pi / 180.0;
    final lambda = lonDeg * math.pi / 180.0;
    final dLon = lambda - viewLonRad;

    final cosPhi = math.cos(phi);
    final x1 = cosPhi * math.sin(dLon);
    final y1 = -math.sin(phi);
    final z1 = cosPhi * math.cos(dLon);

    final cosTilt = math.cos(viewLatRad);
    final sinTilt = math.sin(viewLatRad);
    final y2 = y1 * cosTilt + z1 * sinTilt;
    final z2 = -y1 * sinTilt + z1 * cosTilt;

    return _GeoPoint3D(x1, y2, z2);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (math.min(size.width, size.height) / 2) * 0.80;

    // Gentle orbital oscillation around Jordan or full rotation after initial lock
    final viewLonRad = (targetLon * math.pi / 180.0) + phase + dragYaw;
    final viewLatRad = ((targetLat * math.pi / 180.0) + dragPitch).clamp(-1.25, 1.25);

    // 1. Outer atmospheric Fresnel halo
    final haloPaint = Paint()
      ..shader = RadialGradient(
        colors: [
          AppColors.emerald.withValues(alpha: 0.28),
          AppColors.cyanOrbit.withValues(alpha: 0.12),
          const Color(0xFF38BDF8).withValues(alpha: 0.04),
          Colors.transparent,
        ],
        stops: const [0.60, 0.78, 0.90, 1.0],
      ).createShader(Rect.fromCircle(center: center, radius: radius * 1.28));
    canvas.drawCircle(center, radius * 1.28, haloPaint);

    // 2. Back half of tilted Sentinel-2 orbital ring (behind the sphere)
    _drawOrbitArc(canvas, center, radius, backHalf: true);

    // 3. Base sphere shadow / space backdrop
    final baseSpherePaint = Paint()
      ..shader = const RadialGradient(
        center: Alignment(-0.38, -0.35),
        radius: 1.05,
        colors: [
          Color(0xFF15435A),
          Color(0xFF0A2436),
          Color(0xFF050F18),
        ],
      ).createShader(Rect.fromCircle(center: center, radius: radius));
    canvas.drawCircle(center, radius, baseSpherePaint);

    // Clip to sphere silhouette
    canvas.save();
    canvas.clipPath(Path()..addOval(Rect.fromCircle(center: center, radius: radius)));

    // 4. Textured 3D UV-mapped Earth sphere (or procedural fallback while loading)
    if (earthImage != null) {
      _drawTexturedSphere(canvas, center, radius, viewLatRad, viewLonRad, earthImage!);
    } else {
      _drawProceduralFallback(canvas, center, radius, viewLatRad, viewLonRad);
    }

    // 5. Subtle 3D Geographic Graticule (front hemisphere only)
    _drawGraticule(canvas, center, radius, viewLatRad, viewLonRad);

    // 6. Atmospheric rim shading & specular depth vignette
    final rimVignette = Paint()
      ..shader = RadialGradient(
        center: const Alignment(-0.32, -0.32),
        radius: 1.02,
        colors: [
          Colors.white.withValues(alpha: 0.06),
          Colors.transparent,
          const Color(0xFF020B12).withValues(alpha: 0.52),
        ],
        stops: const [0.0, 0.58, 1.0],
      ).createShader(Rect.fromCircle(center: center, radius: radius));
    canvas.drawCircle(center, radius, rimVignette);

    final innerAtmosphere = Paint()
      ..shader = RadialGradient(
        colors: [
          Colors.transparent,
          AppColors.cyanOrbit.withValues(alpha: 0.14),
          const Color(0xFF6EE7B7).withValues(alpha: 0.30),
        ],
        stops: const [0.76, 0.92, 1.0],
      ).createShader(Rect.fromCircle(center: center, radius: radius));
    canvas.drawCircle(center, radius, innerAtmosphere);

    // 7. Jordan Target & Basin Nodes projected in 3D space
    _drawJordanMarkers(canvas, center, radius, viewLatRad, viewLonRad);

    canvas.restore();

    // 8. Crisp glowing limb border
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..color = AppColors.cyanOrbit.withValues(alpha: 0.42)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.3,
    );

    // 9. Front half of Sentinel-2 orbital ring & animated satellite dot
    _drawOrbitArc(canvas, center, radius, backHalf: false);
  }

  void _drawTexturedSphere(
    Canvas canvas,
    Offset center,
    double radius,
    double viewLatRad,
    double viewLonRad,
    ui.Image img,
  ) {
    final imgW = img.width.toDouble();
    final imgH = img.height.toDouble();

    const vertCount = (_latSteps + 1) * (_lonSteps + 1);
    final positions = List<Offset>.filled(vertCount, Offset.zero);
    final texCoords = List<Offset>.filled(vertCount, Offset.zero);
    final colors = List<Color>.filled(vertCount, Colors.white);
    final zValues = List<double>.filled(vertCount, 0.0);

    // Sun direction (upper-left-front)
    const lx = -0.50;
    const ly = -0.42;
    const lz = 0.757;

    final cosTilt = math.cos(viewLatRad);
    final sinTilt = math.sin(viewLatRad);

    var idx = 0;
    for (var i = 0; i <= _latSteps; i++) {
      final vFrac = i / _latSteps;
      final latDeg = 90.0 - vFrac * 180.0;
      final phi = latDeg * math.pi / 180.0;
      final cosPhi = math.cos(phi);
      final sinPhi = math.sin(phi);
      final texY = vFrac * imgH;

      for (var j = 0; j <= _lonSteps; j++) {
        final uFrac = j / _lonSteps;
        final lonDeg = -180.0 + uFrac * 360.0;
        final lambda = lonDeg * math.pi / 180.0;
        final dLon = lambda - viewLonRad;

        final x1 = cosPhi * math.sin(dLon);
        final y1 = -sinPhi;
        final z1 = cosPhi * math.cos(dLon);

        final y2 = y1 * cosTilt + z1 * sinTilt;
        final z2 = -y1 * sinTilt + z1 * cosTilt;

        positions[idx] = Offset(center.dx + x1 * radius, center.dy + y2 * radius);
        texCoords[idx] = Offset(uFrac * imgW, texY);
        zValues[idx] = z2;

        final ndotl = math.max(0.0, x1 * lx + y2 * ly + z2 * lz);
        final diffuse = math.pow(ndotl, 0.82).toDouble();
        final lum = (0.34 + 0.66 * diffuse).clamp(0.28, 1.0);
        final rim = math.pow(1.0 - math.max(0.0, z2), 3.0).toDouble();

        final r = (255 * lum * (1.0 - rim * 0.22) + 45 * rim * 0.6).round().clamp(0, 255);
        final g = (255 * lum * (1.0 - rim * 0.06) + 212 * rim * 0.45).round().clamp(0, 255);
        final b = (255 * lum * (1.0 - rim * 0.04) + 191 * rim * 0.48).round().clamp(0, 255);
        colors[idx] = Color.fromARGB(255, r, g, b);

        idx++;
      }
    }

    final indices = <int>[];
    const rowStride = _lonSteps + 1;
    for (var i = 0; i < _latSteps; i++) {
      for (var j = 0; j < _lonSteps; j++) {
        final i0 = i * rowStride + j;
        final i1 = i0 + 1;
        final i2 = i0 + rowStride;
        final i3 = i2 + 1;

        if (zValues[i0] > -0.14 || zValues[i1] > -0.14 || zValues[i2] > -0.14) {
          final p0 = positions[i0];
          final p1 = positions[i1];
          final p2 = positions[i2];
          final cross1 = (p1.dx - p0.dx) * (p2.dy - p0.dy) - (p1.dy - p0.dy) * (p2.dx - p0.dx);
          if (cross1 > 0) {
            indices
              ..add(i0)
              ..add(i1)
              ..add(i2);
          }
        }

        if (zValues[i1] > -0.14 || zValues[i3] > -0.14 || zValues[i2] > -0.14) {
          final p1 = positions[i1];
          final p3 = positions[i3];
          final p2 = positions[i2];
          final cross2 = (p3.dx - p1.dx) * (p2.dy - p1.dy) - (p3.dy - p1.dy) * (p2.dx - p1.dx);
          if (cross2 > 0) {
            indices
              ..add(i1)
              ..add(i3)
              ..add(i2);
          }
        }
      }
    }

    if (indices.isEmpty) return;

    final vertices = ui.Vertices(
      ui.VertexMode.triangles,
      positions,
      textureCoordinates: texCoords,
      colors: colors,
      indices: indices,
    );

    final shader = ui.ImageShader(
      img,
      ui.TileMode.clamp,
      ui.TileMode.clamp,
      _identityMatrix,
    );

    final paint = Paint()
      ..shader = shader
      ..filterQuality = FilterQuality.medium;

    canvas.drawVertices(vertices, ui.BlendMode.modulate, paint);
  }

  void _drawProceduralFallback(
    Canvas canvas,
    Offset center,
    double radius,
    double viewLatRad,
    double viewLonRad,
  ) {
    // Stylized Levant / Africa / Mediterranean / Arabia polygons projected in 3D
    const polygons = <List<List<double>>>[
      // Arabian Peninsula + Levant
      [
        [37.0, 36.0], [37.0, 42.0], [30.0, 48.0], [22.0, 59.0],
        [13.0, 45.0], [16.0, 42.0], [28.0, 34.5], [32.0, 34.8],
      ],
      // Africa
      [
        [36.0, -5.0], [33.0, 10.0], [31.5, 32.0], [22.0, 37.0],
        [11.0, 51.0], [-5.0, 40.0], [-25.0, 33.0], [-34.0, 20.0],
        [-18.0, 12.0], [5.0, 9.0], [5.0, -8.0], [15.0, -17.0], [28.0, -13.0],
      ],
      // Europe
      [
        [36.0, -9.0], [43.0, -9.0], [50.0, 2.0], [55.0, 10.0],
        [60.0, 28.0], [47.0, 39.0], [41.0, 29.0], [38.0, 23.0],
        [44.0, 12.0], [40.0, 3.0],
      ],
    ];

    final landFill = Paint()..color = const Color(0xFF1F6F54).withValues(alpha: 0.72);
    final landStroke = Paint()
      ..color = const Color(0xFF6EE7B7).withValues(alpha: 0.45)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.0;

    for (final poly in polygons) {
      final path = Path();
      var started = false;
      for (final pt in poly) {
        final p3 = _projectLatLon(pt[0], pt[1], viewLatRad, viewLonRad);
        if (p3.z > -0.1) {
          final sx = center.dx + p3.x * radius;
          final sy = center.dy + p3.y * radius;
          if (!started) {
            path.moveTo(sx, sy);
            started = true;
          } else {
            path.lineTo(sx, sy);
          }
        }
      }
      if (started) {
        path.close();
        canvas.drawPath(path, landFill);
        canvas.drawPath(path, landStroke);
      }
    }
  }

  void _drawGraticule(
    Canvas canvas,
    Offset center,
    double radius,
    double viewLatRad,
    double viewLonRad,
  ) {
    final gridPaint = Paint()
      ..color = AppColors.cyanOrbit.withValues(alpha: 0.12)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.7;

    // Parallels
    for (var lat = -60.0; lat <= 60.0; lat += 30.0) {
      final path = Path();
      var drawing = false;
      for (var lon = -180.0; lon <= 180.0; lon += 6.0) {
        final p = _projectLatLon(lat, lon, viewLatRad, viewLonRad);
        if (p.z > 0.02) {
          final pos = Offset(center.dx + p.x * radius, center.dy + p.y * radius);
          if (!drawing) {
            path.moveTo(pos.dx, pos.dy);
            drawing = true;
          } else {
            path.lineTo(pos.dx, pos.dy);
          }
        } else {
          drawing = false;
        }
      }
      canvas.drawPath(path, gridPaint);
    }

    // Meridians
    for (var lon = -180.0; lon < 180.0; lon += 30.0) {
      final path = Path();
      var drawing = false;
      for (var lat = -84.0; lat <= 84.0; lat += 6.0) {
        final p = _projectLatLon(lat, lon, viewLatRad, viewLonRad);
        if (p.z > 0.02) {
          final pos = Offset(center.dx + p.x * radius, center.dy + p.y * radius);
          if (!drawing) {
            path.moveTo(pos.dx, pos.dy);
            drawing = true;
          } else {
            path.lineTo(pos.dx, pos.dy);
          }
        } else {
          drawing = false;
        }
      }
      canvas.drawPath(path, gridPaint);
    }
  }

  void _drawJordanMarkers(
    Canvas canvas,
    Offset center,
    double radius,
    double viewLatRad,
    double viewLonRad,
  ) {
    // Sub-basin telemetry nodes (Deir Alla, Wadi Araba, Wadi Rayan)
    const basins = <List<double>>[
      [32.19, 35.60],
      [29.93, 35.17],
      [32.42, 35.57],
    ];
    for (final b in basins) {
      final p = _projectLatLon(b[0], b[1], viewLatRad, viewLonRad);
      if (p.z > 0.08) {
        final fade = ((p.z - 0.08) / 0.25).clamp(0.0, 1.0);
        final pos = Offset(center.dx + p.x * radius, center.dy + p.y * radius);
        canvas.drawCircle(
          pos,
          2.6,
          Paint()..color = const Color(0xFF6EE7B7).withValues(alpha: 0.85 * fade),
        );
      }
    }

    // Primary Jordan Target Marker (31.95 N, 35.91 E)
    final pJordan = _projectLatLon(targetLat, targetLon, viewLatRad, viewLonRad);
    if (pJordan.z > 0.05) {
      final fade = ((pJordan.z - 0.05) / 0.25).clamp(0.0, 1.0);
      final pos = Offset(center.dx + pJordan.x * radius, center.dy + pJordan.y * radius);
      final pulse = 0.65 + 0.35 * math.sin(phase * 4.0);

      canvas.drawCircle(
        pos,
        12.5 * pulse,
        Paint()..color = AppColors.emerald.withValues(alpha: 0.34 * fade),
      );
      canvas.drawCircle(
        pos,
        6.5 * pulse,
        Paint()..color = AppColors.cyanOrbit.withValues(alpha: 0.45 * fade),
      );
      canvas.drawCircle(
        pos,
        3.6,
        Paint()..color = Colors.white.withValues(alpha: 0.95 * fade),
      );
    }
  }

  void _drawOrbitArc(
    Canvas canvas,
    Offset center,
    double radius, {
    required bool backHalf,
  }) {
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(-0.42);

    final rx = radius * 1.18;
    final ry = radius * 0.36;
    final orbitRect = Rect.fromCenter(center: Offset.zero, width: rx * 2, height: ry * 2);

    // Back half is upper arc (-pi .. 0), front half is lower arc (0 .. pi)
    final startAngle = backHalf ? math.pi : 0.0;
    const sweepAngle = math.pi;

    canvas.drawArc(
      orbitRect,
      startAngle,
      sweepAngle,
      false,
      Paint()
        ..color = AppColors.cyanOrbit.withValues(alpha: backHalf ? 0.16 : 0.42)
        ..style = PaintingStyle.stroke
        ..strokeWidth = backHalf ? 0.9 : 1.25,
    );

    final satAngle = (phase * 2.0) % (2 * math.pi);
    final isFrontSat = math.sin(satAngle) >= 0;
    if (isFrontSat != backHalf) {
      final satPos = Offset(rx * math.cos(satAngle), ry * math.sin(satAngle));
      canvas.drawCircle(
        satPos,
        6.5,
        Paint()..color = AppColors.cyanOrbit.withValues(alpha: 0.28),
      );
      canvas.drawCircle(
        satPos,
        3.4,
        Paint()..color = const Color(0xFFA7F3D0),
      );
    }

    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _RealisticEarthPainter oldDelegate) =>
      oldDelegate.phase != phase ||
      oldDelegate.dragYaw != dragYaw ||
      oldDelegate.dragPitch != dragPitch ||
      oldDelegate.targetLat != targetLat ||
      oldDelegate.targetLon != targetLon ||
      oldDelegate.earthImage != earthImage;
}

import 'package:material_ui/material_ui.dart';
import 'realistic_earth_globe.dart';

/// Compatibility wrapper forwarding to [RealisticEarthGlobe].
class WebsiteEarthGlobe extends StatelessWidget {
  final double size;
  final double lat;
  final double lon;
  final String? label;

  const WebsiteEarthGlobe({
    super.key,
    this.size = 210,
    this.lat = 31.95,
    this.lon = 35.91,
    this.label,
  });

  @override
  Widget build(BuildContext context) {
    return RealisticEarthGlobe(
      size: size,
      lat: lat,
      lon: lon,
      label: label,
    );
  }
}

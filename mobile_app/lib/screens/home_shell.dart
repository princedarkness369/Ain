import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../providers/app_provider.dart';
import '../widgets/ambient_blur_background.dart';
import 'my_farm_screen.dart';
import 'map_screen.dart';
import 'diagnosis_screen.dart';
import 'profile_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tabIndex = 0;
  bool _startMapAddMode = false;

  void _openMapAddFarm() {
    setState(() {
      _startMapAddMode = true;
      _tabIndex = 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();

    final screens = [
      MyFarmScreen(onAddFarmPressed: _openMapAddFarm),
      MapScreen(initialAddMode: _startMapAddMode, onConsumedAddMode: () => _startMapAddMode = false),
      const DiagnosisScreen(),
      const ProfileScreen(),
    ];

    final isDark = Theme.of(context).brightness == Brightness.dark;
    final navGlassColor = isDark
        ? AppColors.darkCard.withValues(alpha: 0.72)
        : Colors.white.withValues(alpha: 0.76);

    return AmbientBlurBackground(
      pageOffset: _tabIndex.toDouble(),
      enableFallingLeaves: true,
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: IndexedStack(index: _tabIndex, children: screens),
        bottomNavigationBar: ClipRect(
          child: BackdropFilter(
            filter: ui.ImageFilter.blur(sigmaX: 18, sigmaY: 18),
            child: Container(
              decoration: BoxDecoration(
                color: navGlassColor,
                border: Border(
                  top: BorderSide(
                    color: isDark
                        ? Colors.white.withValues(alpha: 0.10)
                        : AppColors.lightBorder.withValues(alpha: 0.75),
                  ),
                ),
              ),
              child: NavigationBar(
                backgroundColor: Colors.transparent,
                elevation: 0,
                selectedIndex: _tabIndex,
                height: 68,
                indicatorColor: AppColors.emerald.withValues(alpha: 0.18),
                onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
                destinations: [
                  NavigationDestination(
                    icon: const Icon(Icons.agriculture_outlined),
                    selectedIcon: const Icon(Icons.agriculture_outlined, color: AppColors.emerald),
                    label: app.tr('tab_my_farm'),
                  ),
                  NavigationDestination(
                    icon: const Icon(Icons.map_outlined),
                    selectedIcon: const Icon(Icons.map_outlined, color: AppColors.emerald),
                    label: app.tr('tab_map'),
                  ),
                  NavigationDestination(
                    icon: const Icon(Icons.document_scanner_outlined),
                    selectedIcon:
                        const Icon(Icons.document_scanner_outlined, color: AppColors.emerald),
                    label: app.tr('tab_diagnosis'),
                  ),
                  NavigationDestination(
                    icon: const Icon(Icons.person_outline),
                    selectedIcon: const Icon(Icons.person_outline, color: AppColors.emerald),
                    label: app.tr('tab_profile'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

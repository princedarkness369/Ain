import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../providers/app_provider.dart';

class AiAdvisorFab extends StatelessWidget {
  const AiAdvisorFab({super.key});

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    return FloatingActionButton.extended(
      heroTag: 'ai_advisor_fab',
      onPressed: () => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Theme.of(context).colorScheme.surface,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
        builder: (_) => const _AiAdvisorSheet(),
      ),
      backgroundColor: AppColors.emerald,
      foregroundColor: Colors.white,
      icon: const Icon(Icons.auto_awesome_outlined, size: 20),
      label: Text(
        app.tr('ai_advisor'),
        style: const TextStyle(fontWeight: FontWeight.w700),
      ),
    );
  }
}

class _AdvisorMessage {
  final String role;
  final String text;
  final List<Map<String, String>> sections;

  const _AdvisorMessage({
    required this.role,
    required this.text,
    this.sections = const [],
  });
}

class _AiAdvisorSheet extends StatefulWidget {
  const _AiAdvisorSheet();

  @override
  State<_AiAdvisorSheet> createState() => _AiAdvisorSheetState();
}

class _AiAdvisorSheetState extends State<_AiAdvisorSheet> {
  final TextEditingController _controller = TextEditingController();
  final List<_AdvisorMessage> _messages = [];
  bool _sending = false;

  Future<void> _send() async {
    final text = _controller.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() {
      _messages.add(_AdvisorMessage(role: 'user', text: text));
      _controller.clear();
      _sending = true;
    });
    try {
      final resp = await context.read<AppProvider>().askAdvisor(text);
      final rawSections = (resp['sections'] as List<dynamic>?) ?? [];
      final parsedSections = rawSections
          .whereType<Map<String, dynamic>>()
          .map((m) => {
                'key': (m['key'] ?? '').toString(),
                'title': (m['title'] ?? '').toString(),
                'body': (m['body'] ?? '').toString(),
              })
          .where((m) => m['title']!.isNotEmpty && m['body']!.isNotEmpty)
          .toList();
      final answerText = (resp['answer'] ?? resp['action_summary'] ?? '').toString();
      if (mounted) {
        setState(() => _messages.add(_AdvisorMessage(
              role: 'assistant',
              text: answerText,
              sections: parsedSections,
            )));
      }
    } catch (e) {
      if (mounted) {
        setState(() => _messages.add(_AdvisorMessage(
              role: 'assistant',
              text: e.toString().replaceFirst('Exception: ', ''),
            )));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  IconData _sectionIcon(String key) {
    switch (key) {
      case 'irrigation':
        return Icons.water_drop_outlined;
      case 'fertilizer':
        return Icons.science_outlined;
      case 'disease':
        return Icons.healing_outlined;
      case 'field_note':
        return Icons.landscape_outlined;
      default:
        return Icons.eco_outlined;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppProvider>();
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;

    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + bottomInset),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.72,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Icon(Icons.psychology_outlined, color: AppColors.emerald),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    app.tr('ai_advisor'),
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                  ),
                ),
                if (app.activeFarm != null)
                  Chip(
                    label: Text(app.activeFarm!.farmName, style: const TextStyle(fontSize: 12)),
                    visualDensity: VisualDensity.compact,
                  ),
              ],
            ),
            const Divider(height: 18),
            Expanded(
              child: _messages.isEmpty
                  ? Center(
                      child: Text(
                        app.tr('ask_ai_hint'),
                        textAlign: TextAlign.center,
                        style: TextStyle(color: Theme.of(context).hintColor),
                      ),
                    )
                  : ListView.separated(
                      itemCount: _messages.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 10),
                      itemBuilder: (context, idx) {
                        final msg = _messages[idx];
                        final isUser = msg.role == 'user';
                        if (isUser || msg.sections.isEmpty) {
                          return Align(
                            alignment: isUser
                                ? AlignmentDirectional.centerEnd
                                : AlignmentDirectional.centerStart,
                            child: Container(
                              constraints: const BoxConstraints(maxWidth: 340),
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: isUser
                                    ? AppColors.emerald.withValues(alpha: 0.14)
                                    : Theme.of(context).colorScheme.surface,
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(
                                  color: isUser
                                      ? AppColors.emerald.withValues(alpha: 0.4)
                                      : Theme.of(context).colorScheme.outline,
                                ),
                              ),
                              child: Text(msg.text, style: const TextStyle(height: 1.5)),
                            ),
                          );
                        }

                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: msg.sections.map((sec) {
                            return Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: Theme.of(context).colorScheme.surface,
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(
                                  color: AppColors.emerald.withValues(alpha: 0.28),
                                  width: 1.0,
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Icon(
                                        _sectionIcon(sec['key'] ?? ''),
                                        size: 17,
                                        color: AppColors.emeraldDeep,
                                      ),
                                      const SizedBox(width: 6),
                                      Expanded(
                                        child: Text(
                                          sec['title'] ?? '',
                                          style: const TextStyle(
                                            fontSize: 13.5,
                                            fontWeight: FontWeight.w800,
                                            color: AppColors.emeraldDeep,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    sec['body'] ?? '',
                                    style: const TextStyle(fontSize: 13.5, height: 1.55),
                                  ),
                                ],
                              ),
                            );
                          }).toList(),
                        );
                      },
                    ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _controller,
                    textInputAction: TextInputAction.send,
                    onSubmitted: (_) => _send(),
                    decoration: InputDecoration(hintText: app.tr('ask_ai_hint')),
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  height: 48,
                  child: ElevatedButton(
                    onPressed: _sending ? null : _send,
                    child: _sending
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Icon(Icons.send_outlined),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

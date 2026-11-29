import 'package:flutter/material.dart';
import '../../../core/theme/app_theme.dart';
import 'locked_lesson_card.dart';

/// Module container with title, stats, progress indicator, and lessons list
class ModuleCard extends StatefulWidget {
  final Map<String, dynamic> module;
  final bool isLocked;
  final void Function(Map<String, dynamic> lesson) onLessonTap;

  const ModuleCard({
    super.key,
    required this.module,
    required this.isLocked,
    required this.onLessonTap,
  });

  @override
  State<ModuleCard> createState() => _ModuleCardState();
}

class _ModuleCardState extends State<ModuleCard> {
  bool _isExpanded = true;

  @override
  Widget build(BuildContext context) {
    final colors = AppThemeColors.of(context);
    final isDark = colors.isDark;

    final title = widget.module['title'] as String? ?? '';
    final desc = widget.module['description'] as String? ?? '';
    final lessonsCount = widget.module['lessonsCount'] as int? ?? 4;
    final durationMinutes = widget.module['durationMinutes'] as int? ?? 60;
    final difficulty = widget.module['difficulty'] as String? ?? 'O‘rta';
    final progressPercent = widget.module['progressPercent'] as int? ?? (widget.isLocked ? 0 : 25);
    final List<dynamic> lessons = widget.module['lessons'] as List<dynamic>? ?? [];

    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF140E29) : colors.card,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(
          color: isDark
              ? const Color(0xFF7C3AED).withValues(alpha: 0.25)
              : colors.border,
          width: 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: isDark
                ? Colors.black.withValues(alpha: 0.3)
                : Colors.black.withValues(alpha: 0.04),
            blurRadius: 14,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Module Header
          InkWell(
            onTap: () => setState(() => _isExpanded = !_isExpanded),
            borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  // Progress Ring / Icon
                  Stack(
                    alignment: Alignment.center,
                    children: [
                      SizedBox(
                        width: 46,
                        height: 46,
                        child: CircularProgressIndicator(
                          value: widget.isLocked ? 0.0 : (progressPercent / 100.0),
                          strokeWidth: 3.5,
                          backgroundColor: colors.border.withValues(alpha: 0.4),
                          valueColor: AlwaysStoppedAnimation<Color>(
                            widget.isLocked ? Colors.grey : const Color(0xFF8B5CF6),
                          ),
                        ),
                      ),
                      Icon(
                        widget.isLocked ? Icons.lock_outline_rounded : Icons.auto_stories_rounded,
                        size: 20,
                        color: widget.isLocked ? const Color(0xFFD97706) : const Color(0xFF8B5CF6),
                      ),
                    ],
                  ),
                  const SizedBox(width: 14),

                  // Module Title & Meta
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: TextStyle(
                            fontSize: 14.5,
                            fontWeight: FontWeight.w900,
                            color: colors.ink,
                            letterSpacing: -0.2,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          desc,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w500,
                            color: colors.muted,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: const Color(0xFF8B5CF6).withValues(alpha: 0.12),
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Text(
                                '$lessonsCount ta dars',
                                style: const TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFF8B5CF6),
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text('•', style: TextStyle(color: colors.muted, fontSize: 10)),
                            const SizedBox(width: 6),
                            Text(
                              '$durationMinutes daqiqa',
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w600,
                                color: colors.muted,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text('•', style: TextStyle(color: colors.muted, fontSize: 10)),
                            const SizedBox(width: 6),
                            Text(
                              difficulty,
                              style: const TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                                color: Color(0xFF059669),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),

                  Icon(
                    _isExpanded ? Icons.keyboard_arrow_up_rounded : Icons.keyboard_arrow_down_rounded,
                    color: colors.muted,
                  ),
                ],
              ),
            ),
          ),

          // Collapsible Lessons List
          if (_isExpanded)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              child: Column(
                children: [
                  const Divider(height: 1),
                  const SizedBox(height: 12),
                  ...lessons.map((l) {
                    final lessonMap = Map<String, dynamic>.from(l as Map);
                    return LockedLessonCard(
                      lesson: lessonMap,
                      isLocked: widget.isLocked,
                      onTap: () => widget.onLessonTap(lessonMap),
                    );
                  }),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

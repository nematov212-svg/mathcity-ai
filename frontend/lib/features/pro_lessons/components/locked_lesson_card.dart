import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../core/theme/app_theme.dart';

/// Lesson card in Pro Lessons screen with locked/blurred state for Free users
/// and interactive state for Pro users.
class LockedLessonCard extends StatelessWidget {
  final Map<String, dynamic> lesson;
  final bool isLocked;
  final VoidCallback onTap;

  const LockedLessonCard({
    super.key,
    required this.lesson,
    required this.isLocked,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final colors = AppThemeColors.of(context);
    final isDark = colors.isDark;

    final orderNumber = lesson['orderNumber'] as String? ?? '01';
    final title = lesson['title'] as String? ?? '';
    final duration = lesson['duration'] as String? ?? '20 daqiqa';
    final status = lesson['status'] as String? ?? (isLocked ? 'Qulflangan' : 'Boshlanmagan');

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF191338) : colors.card,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(
          color: isLocked
              ? colors.border.withValues(alpha: 0.5)
              : const Color(0xFF8B5CF6).withValues(alpha: 0.35),
          width: 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: isDark
                ? Colors.black.withValues(alpha: 0.25)
                : Colors.black.withValues(alpha: 0.03),
            blurRadius: 10,
            offset: const Offset(0, 3),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(18),
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: () {
              HapticFeedback.lightImpact();
              onTap();
            },
            borderRadius: BorderRadius.circular(18),
            child: Stack(
              children: [
                // Card contents
                Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    children: [
                      // Order Number Badge
                      Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: isLocked
                              ? (isDark ? Colors.white12 : Colors.grey.shade200)
                              : const Color(0xFF7C3AED).withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: isLocked
                                ? Colors.transparent
                                : const Color(0xFF7C3AED).withValues(alpha: 0.3),
                          ),
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          orderNumber,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w900,
                            color: isLocked ? colors.muted : const Color(0xFF7C3AED),
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),

                      // Title & Duration
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              title,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 13.5,
                                fontWeight: FontWeight.w800,
                                color: colors.ink,
                                height: 1.25,
                              ),
                            ),
                            const SizedBox(height: 5),
                            Row(
                              children: [
                                Icon(Icons.schedule_rounded, size: 13, color: colors.muted),
                                const SizedBox(width: 4),
                                Text(
                                  duration,
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: colors.muted,
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: isLocked
                                        ? Colors.grey.withValues(alpha: 0.15)
                                        : const Color(0xFF10B981).withValues(alpha: 0.15),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    status,
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w800,
                                      color: isLocked ? colors.muted : const Color(0xFF059669),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),

                      // Trailing Lock or Arrow icon
                      Container(
                        width: 34,
                        height: 34,
                        decoration: BoxDecoration(
                          color: isLocked
                              ? const Color(0xFFFFD700).withValues(alpha: 0.15)
                              : const Color(0xFF7C3AED).withValues(alpha: 0.12),
                          shape: BoxShape.circle,
                        ),
                        child: Icon(
                          isLocked ? Icons.lock_rounded : Icons.play_arrow_rounded,
                          size: 18,
                          color: isLocked ? const Color(0xFFD97706) : const Color(0xFF7C3AED),
                        ),
                      ),
                    ],
                  ),
                ),

                // Blur overlay if locked
                if (isLocked)
                  Positioned.fill(
                    child: BackdropFilter(
                      filter: ImageFilter.blur(sigmaX: 0.6, sigmaY: 0.6),
                      child: Container(
                        color: Colors.transparent,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

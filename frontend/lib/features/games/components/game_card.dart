import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../core/theme/app_theme.dart';

/// Professional 3D-styled Game Card for Math Games Hub
class GameCard extends StatefulWidget {
  final Map<String, dynamic> game;
  final bool isPro;
  final int remainingPlays;
  final int highScore;
  final VoidCallback onTap;

  const GameCard({
    super.key,
    required this.game,
    required this.isPro,
    required this.remainingPlays,
    this.highScore = 0,
    required this.onTap,
  });
  
  @override
  State<GameCard> createState() => _GameCardState();
}

class _GameCardState extends State<GameCard> {
  bool _isPressed = false;

  @override
  Widget build(BuildContext context) {
    final colors = AppThemeColors.of(context);
    final isDark = colors.isDark;

    final game = widget.game;
    final isAlwaysUnlimited = game['unlimitedAlways'] == true;
    final isUnlimited = widget.isPro || isAlwaysUnlimited;
    final isLimitReached = !isUnlimited && widget.remainingPlays <= 0;

    final title = game['title'] as String? ?? '';
    final desc = game['description'] as String? ?? '';
    final rewardBadge = game['rewardBadge'] as String? ?? '+20 coin';
    final players = game['players'] as String? ?? '1 o‘yinchi';
    final duration = game['duration'] as String? ?? '1 daqiqa';
    final stars = game['stars'] as int? ?? 1;
    final iconData = game['icon'] as IconData? ?? Icons.sports_esports_rounded;
    final List<Color> gradient = game['gradient'] as List<Color>? ??
        [const Color(0xFF6366F1), const Color(0xFF4F46E5)];

    return GestureDetector(
      onTapDown: (_) => setState(() => _isPressed = true),
      onTapUp: (_) {
        setState(() => _isPressed = false);
        HapticFeedback.lightImpact();
        widget.onTap();
      },
      onTapCancel: () => setState(() => _isPressed = false),
      child: AnimatedScale(
        scale: _isPressed ? 0.97 : 1.0,
        duration: const Duration(milliseconds: 150),
        curve: Curves.easeInOut,
        child: Container(
          decoration: BoxDecoration(
            color: isDark ? const Color(0xFF160E36) : colors.card,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(
              color: isLimitReached
                  ? colors.border.withValues(alpha: 0.5)
                  : (isDark ? gradient.first.withValues(alpha: 0.35) : colors.border),
              width: 1.2,
            ),
            boxShadow: [
              BoxShadow(
                color: isDark
                    ? Colors.black.withValues(alpha: 0.3)
                    : gradient.first.withValues(alpha: 0.06),
                blurRadius: 14,
                offset: const Offset(0, 5),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // 1. Top Illustration Header (Flat-3D with floating math symbols)
                Container(
                  height: 104,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      colors: isLimitReached
                          ? [Colors.grey.shade600, Colors.grey.shade700]
                          : gradient,
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                    ),
                  ),
                  child: Stack(
                    children: [
                      // Floating decorative symbols
                      Positioned.fill(
                        child: CustomPaint(
                          painter: _CardSymbolsPainter(),
                        ),
                      ),

                      // Glassmorphic Reward Pill (Top Left)
                      Positioned(
                        top: 8,
                        left: 8,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                          decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.25),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                              color: Colors.white.withValues(alpha: 0.25),
                              width: 0.8,
                            ),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                rewardBadge.contains('XP')
                                    ? Icons.bolt_rounded
                                    : Icons.monetization_on_rounded,
                                color: const Color(0xFFFFD700),
                                size: 12,
                              ),
                              const SizedBox(width: 3),
                              Text(
                                rewardBadge,
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 10,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),

                      // Difficulty Rating Stars (Top Right)
                      Positioned(
                        top: 8,
                        right: 8,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.25),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: List.generate(
                              3,
                              (i) => Icon(
                                Icons.star_rounded,
                                size: 11,
                                color: i < stars ? const Color(0xFFFFD700) : Colors.white30,
                              ),
                            ),
                          ),
                        ),
                      ),

                      // Center 3D-styled Icon with soft glow
                      Center(
                        child: Container(
                          width: 48,
                          height: 48,
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.2),
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: Colors.white.withValues(alpha: 0.4),
                              width: 1.5,
                            ),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.15),
                                blurRadius: 10,
                                offset: const Offset(0, 3),
                              ),
                            ],
                          ),
                          child: Icon(
                            iconData,
                            color: Colors.white,
                            size: 26,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),

                // 2. Card Content Body
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Title
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: FontWeight.w900,
                          color: colors.ink,
                          letterSpacing: -0.2,
                        ),
                      ),
                      const SizedBox(height: 3),

                      // Short Description
                      Text(
                        desc,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                          color: colors.muted,
                        ),
                      ),
                      const SizedBox(height: 6),

                      // Players & Duration Meta Line
                      Row(
                        children: [
                          Icon(Icons.people_alt_rounded, size: 12, color: colors.muted),
                          const SizedBox(width: 3),
                          Text(
                            players,
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w600,
                              color: colors.muted,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Text('•', style: TextStyle(color: colors.muted, fontSize: 10)),
                          const SizedBox(width: 6),
                          Icon(Icons.schedule_rounded, size: 12, color: colors.muted),
                          const SizedBox(width: 3),
                          Text(
                            duration,
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w600,
                              color: colors.muted,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),

                      // High Score Line
                      Row(
                        children: [
                          const Icon(Icons.emoji_events_rounded,
                              size: 13, color: Color(0xFFF59E0B)),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(
                              widget.highScore > 0
                                  ? 'Eng yaxshi: ${widget.highScore}'
                                  : 'Hali o‘ynalmagan',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                                color: widget.highScore > 0
                                    ? const Color(0xFFD97706)
                                    : colors.muted,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),

                      // Daily Limit Linear Progress Bar
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(
                                isUnlimited
                                    ? 'Kunlik limit: Cheksiz ∞'
                                    : (isLimitReached ? 'Kunlik limit: 0/1 (tugadi)' : 'Kunlik limit: 1/1'),
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: isUnlimited
                                      ? const Color(0xFF8B5CF6)
                                      : (isLimitReached ? const Color(0xFFDC2626) : const Color(0xFF059669)),
                                ),
                              ),
                              if (isLimitReached)
                                const Icon(Icons.lock_rounded, size: 12, color: Color(0xFFDC2626)),
                            ],
                          ),
                          const SizedBox(height: 4),
                          ClipRRect(
                            borderRadius: BorderRadius.circular(4),
                            child: LinearProgressIndicator(
                              value: isUnlimited ? 1.0 : (isLimitReached ? 0.0 : 1.0),
                              minHeight: 4,
                              backgroundColor: colors.border.withValues(alpha: 0.5),
                              valueColor: AlwaysStoppedAnimation<Color>(
                                isUnlimited
                                    ? const Color(0xFF8B5CF6)
                                    : (isLimitReached ? Colors.grey : const Color(0xFF10B981)),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),

                      // Action Button ("Boshlash" or "Ertaga qaytib keling")
                      SizedBox(
                        width: double.infinity,
                        height: 34,
                        child: ElevatedButton(
                          onPressed: widget.onTap,
                          style: ElevatedButton.styleFrom(
                            backgroundColor: isLimitReached
                                ? (isDark ? const Color(0xFF262040) : const Color(0xFFE2E8F0))
                                : gradient.first,
                            foregroundColor: isLimitReached ? colors.muted : Colors.white,
                            elevation: 0,
                            padding: EdgeInsets.zero,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(
                                  isLimitReached
                                      ? Icons.lock_outline_rounded
                                      : Icons.play_arrow_rounded,
                                  size: 16,
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  isLimitReached
                                      ? 'Ertaga qaytib keling'
                                      : 'Boshlash',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: isLimitReached ? colors.muted : Colors.white,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],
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

class _CardSymbolsPainter extends CustomPainter {
  static const List<String> symbols = ['+', '−', '×', '÷', '√', 'π'];

  @override
  void paint(Canvas canvas, Size size) {
    final tp = TextPainter(textDirection: TextDirection.ltr);

    final positions = [
      Offset(12, 14),
      Offset(size.width - 24, 20),
      Offset(24, size.height - 30),
      Offset(size.width - 36, size.height - 24),
    ];

    for (int i = 0; i < positions.length; i++) {
      tp.text = TextSpan(
        text: symbols[i % symbols.length],
        style: TextStyle(
          color: Colors.white.withValues(alpha: 0.14),
          fontSize: 18.0,
          fontWeight: FontWeight.w900,
        ),
      );
      tp.layout();
      tp.paint(canvas, positions[i]);
    }
  }

  @override
  bool shouldRepaint(covariant _CardSymbolsPainter oldDelegate) => false;
}

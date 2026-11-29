import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// "Bugungi o‘yin" Hero Banner for Games Hub
class GameHero extends StatefulWidget {
  final Map<String, dynamic> game;
  final VoidCallback onPlay;

  const GameHero({
    super.key,
    required this.game,
    required this.onPlay,
  });

  @override
  State<GameHero> createState() => _GameHeroState();
}

class _GameHeroState extends State<GameHero> with SingleTickerProviderStateMixin {
  late final AnimationController _floatController;

  @override
  void initState() {
    super.initState();
    _floatController = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 4),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _floatController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final title = widget.game['title'] as String? ?? 'Tezkor hisob';
    final desc = widget.game['description'] as String? ?? 'Miyangizni charxlang!';
    final reward = widget.game['rewardBadge'] as String? ?? '+20 coin';
    final List<Color> gradient = widget.game['gradient'] as List<Color>? ??
        [const Color(0xFF6366F1), const Color(0xFF8B5CF6)];

    return Container(
      width: double.infinity,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(24),
        gradient: LinearGradient(
          colors: gradient,
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        boxShadow: [
          BoxShadow(
            color: gradient.first.withValues(alpha: 0.35),
            blurRadius: 18,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(24),
        child: Stack(
          children: [
            // Floating Decorative Math Symbols (+ − × ÷ √ π)
            Positioned.fill(
              child: AnimatedBuilder(
                animation: _floatController,
                builder: (context, _) {
                  return CustomPaint(
                    painter: _FloatingSymbolsPainter(progress: _floatController.value),
                  );
                },
              ),
            ),

            Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Top Row: "Bugungi o'yin" Badge & Glassmorphism Reward
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.22),
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.4),
                            width: 1,
                          ),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.local_fire_department_rounded,
                                color: Color(0xFFFFD700), size: 15),
                            SizedBox(width: 5),
                            Text(
                              'BUGUNGI O‘YIN',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 10.5,
                                fontWeight: FontWeight.w900,
                                letterSpacing: 0.8,
                              ),
                            ),
                          ],
                        ),
                      ),

                      // Glassmorphism Reward Badge
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: Colors.black.withValues(alpha: 0.22),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.25),
                            width: 1,
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(Icons.monetization_on_rounded,
                                color: Color(0xFFFFD700), size: 16),
                            const SizedBox(width: 5),
                            Text(
                              reward,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 12,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),

                  // Title & Description
                  Text(
                    title,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w900,
                      letterSpacing: -0.3,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    desc,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.9),
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                      height: 1.3,
                    ),
                  ),
                  const SizedBox(height: 16),

                  // "O'ynash" CTA Button
                  ElevatedButton(
                    onPressed: () {
                      HapticFeedback.lightImpact();
                      widget.onPlay();
                    },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: gradient.first,
                      elevation: 0,
                      padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 11),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          'O‘ynash',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w900,
                            color: gradient.first,
                          ),
                        ),
                        const SizedBox(width: 6),
                        Icon(Icons.play_arrow_rounded, size: 20, color: gradient.first),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FloatingSymbolsPainter extends CustomPainter {
  final double progress;

  _FloatingSymbolsPainter({required this.progress});

  static const List<String> symbols = ['+', '−', '×', '÷', '√', 'π', 'x'];

  @override
  void paint(Canvas canvas, Size size) {
    final tp = TextPainter(textDirection: TextDirection.ltr);

    final positions = [
      Offset(size.width * 0.78, size.height * 0.25),
      Offset(size.width * 0.90, size.height * 0.65),
      Offset(size.width * 0.65, size.height * 0.75),
      Offset(size.width * 0.50, size.height * 0.20),
      Offset(size.width * 0.88, size.height * 0.15),
    ];

    for (int i = 0; i < positions.length; i++) {
      final base = positions[i];
      final dyOffset = math.sin((progress * 2 * math.pi) + i) * 6;
      final pos = Offset(base.dx, base.dy + dyOffset);

      tp.text = TextSpan(
        text: symbols[i % symbols.length],
        style: TextStyle(
          color: Colors.white.withValues(alpha: 0.18),
          fontSize: 22.0 + (i % 3) * 6,
          fontWeight: FontWeight.w900,
        ),
      );
      tp.layout();
      tp.paint(canvas, pos);
    }
  }

  @override
  bool shouldRepaint(covariant _FloatingSymbolsPainter oldDelegate) {
    return oldDelegate.progress != progress;
  }
}

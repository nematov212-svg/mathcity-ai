import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../../core/theme/games_pro_theme.dart';

/// "Bugungi o‘yin" Hero Banner for Math Games Hub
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

class _GameHeroState extends State<GameHero>
    with SingleTickerProviderStateMixin {
  late final AnimationController _floatController;
  late final Animation<double> _floatAnimation;

  @override
  void initState() {
    super.initState();
    _floatController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2500),
    )..repeat(reverse: true);

    _floatAnimation = Tween<double>(begin: -5.0, end: 5.0).animate(
      CurvedAnimation(parent: _floatController, curve: Curves.easeInOut),
    );
  }

  @override
  void dispose() {
    _floatController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final title = widget.game['title'] as String? ?? 'Tenglama tarozisi';
    final desc = widget.game['description'] as String? ?? 'Tarozi muvozanati • x ni top';
    final reward = widget.game['rewardBadge'] as String? ?? '+20 coin';
    final List<Color> gradient = widget.game['gradient'] as List<Color>? ??
        GamesProTheme.tenglamaTarozisiGradient;
    final String imageAsset = widget.game['imageAsset'] as String? ??
        GamesProTheme.tenglamaTarozisiAsset;
    final IconData icon = widget.game['icon'] as IconData? ?? Icons.balance_rounded;

    return LayoutBuilder(
      builder: (context, constraints) {
        final double maxWidth = constraints.maxWidth;
        final bool isSmall = maxWidth < 340;
        final double rightPadding = isSmall ? 84.0 : 110.0;
        final double imgSize = isSmall ? 96.0 : 124.0;

        return Container(
          constraints: const BoxConstraints(minHeight: 160, maxHeight: 180),
          width: double.infinity,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            gradient: LinearGradient(
              colors: gradient,
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            boxShadow: GamesProTheme.glowShadow(gradient.first, opacity: 0.35, blur: 18),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(24),
            child: Stack(
              children: [
                // Floating Decorative Math Symbols (+ − × ÷ √ π) in background
                Positioned.fill(
                  child: AnimatedBuilder(
                    animation: _floatController,
                    builder: (context, _) {
                      return CustomPaint(
                        painter: _FloatingHeroSymbolsPainter(progress: _floatController.value),
                      );
                    },
                  ),
                ),

                // Top Right "+20 coin" Glassmorphic Pill
                Positioned(
                  top: 12,
                  right: 12,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.25),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(
                        color: Colors.white.withValues(alpha: 0.28),
                        width: 1,
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.monetization_on_rounded,
                          color: Color(0xFFFFD700),
                          size: 14,
                        ),
                        const SizedBox(width: 4),
                        Text(
                          reward,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 11,
                            fontWeight: FontWeight.w900,
                            fontFamily: 'Nunito',
                          ),
                        ),
                      ],
                    ),
                  ),
                ),

                // Floating 3D Image on the right
                Positioned(
                  right: -6,
                  bottom: -6,
                  child: AnimatedBuilder(
                    animation: _floatAnimation,
                    builder: (context, child) {
                      return Transform.translate(
                        offset: Offset(0, _floatAnimation.value),
                        child: Transform.rotate(
                          angle: 0.08,
                          child: child,
                        ),
                      );
                    },
                    child: SizedBox(
                      width: imgSize,
                      height: imgSize,
                      child: SafeGameAssetImage(
                        assetPath: imageAsset,
                        gradient: gradient,
                        fallbackIcon: icon,
                        fit: BoxFit.contain,
                      ),
                    ),
                  ),
                ),

                // Left Side Content
                Padding(
                  padding: EdgeInsets.fromLTRB(16, 14, rightPadding, 14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      // "BUGUNGI O'YIN" Tag
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.24),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                              color: Colors.white.withValues(alpha: 0.4),
                              width: 0.8,
                            ),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                Icons.local_fire_department_rounded,
                                color: Color(0xFFFFD700),
                                size: 12,
                              ),
                              SizedBox(width: 3),
                              Text(
                                'BUGUNGI O‘YIN',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 9.5,
                                  fontWeight: FontWeight.w900,
                                  letterSpacing: 0.5,
                                  fontFamily: 'Nunito',
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),

                      // Game Title & Description
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: isSmall ? 18 : 21,
                              fontWeight: FontWeight.w900,
                              letterSpacing: -0.4,
                              fontFamily: 'Nunito',
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            desc,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: Colors.white.withValues(alpha: 0.92),
                              fontSize: isSmall ? 10.5 : 11.5,
                              fontWeight: FontWeight.w600,
                              fontFamily: 'Nunito',
                            ),
                          ),
                        ],
                      ),

                      // White "O'ynash" Button
                      ScaleTap(
                        onTap: widget.onPlay,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(14),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.12),
                                blurRadius: 8,
                                offset: const Offset(0, 3),
                              ),
                            ],
                          ),
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  'O‘ynash',
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w900,
                                    color: gradient.first,
                                    fontFamily: 'Nunito',
                                  ),
                                ),
                                const SizedBox(width: 4),
                                Icon(
                                  Icons.play_arrow_rounded,
                                  size: 17,
                                  color: gradient.first,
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
        );
      },
    );
  }
}

class _FloatingHeroSymbolsPainter extends CustomPainter {
  final double progress;

  _FloatingHeroSymbolsPainter({required this.progress});

  static const List<String> symbols = ['+', '−', '×', '÷', '√', 'π', 'x'];

  @override
  void paint(Canvas canvas, Size size) {
    final tp = TextPainter(textDirection: TextDirection.ltr);

    final positions = [
      Offset(size.width * 0.40, size.height * 0.20),
      Offset(size.width * 0.55, size.height * 0.70),
      Offset(size.width * 0.70, size.height * 0.25),
      Offset(size.width * 0.85, size.height * 0.65),
    ];

    for (int i = 0; i < positions.length; i++) {
      final base = positions[i];
      final dyOffset = math.sin((progress * 2 * math.pi) + i) * 5;
      final pos = Offset(base.dx, base.dy + dyOffset);

      tp.text = TextSpan(
        text: symbols[i % symbols.length],
        style: TextStyle(
          color: Colors.white.withValues(alpha: 0.16),
          fontSize: 20.0 + (i % 2) * 6,
          fontWeight: FontWeight.w900,
        ),
      );
      tp.layout();
      tp.paint(canvas, pos);
    }
  }

  @override
  bool shouldRepaint(covariant _FloatingHeroSymbolsPainter oldDelegate) {
    return oldDelegate.progress != progress;
  }
}

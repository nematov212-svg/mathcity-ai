import 'package:flutter/material.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../../core/theme/games_pro_theme.dart';

/// Professional Game Card for Math Games Hub (2-column grid)
class GameCard extends StatelessWidget {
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
  Widget build(BuildContext context) {
    final colors = AppThemeColors.of(context);
    final isDark = colors.isDark;

    final isAlwaysUnlimited = game['unlimitedAlways'] == true;
    final isUnlimited = isPro || isAlwaysUnlimited;
    final isLimitReached = !isUnlimited && remainingPlays <= 0;

    final title = game['title'] as String? ?? '';
    final desc = game['description'] as String? ?? '';
    final rewardBadge = game['rewardBadge'] as String? ?? '+20 coin';
    final players = game['players'] as String? ?? '1 o‘yinchi';
    final duration = game['duration'] as String? ?? '1 daqiqa';
    final stars = game['stars'] as int? ?? 1;
    final iconData = game['icon'] as IconData? ?? Icons.sports_esports_rounded;
    final String? imageAsset = game['imageAsset'] as String?;
    final List<Color> gradient = game['gradient'] as List<Color>? ??
        GamesProTheme.tenglamaTarozisiGradient;

    final cardColor = isDark ? const Color(0xFF1E1F2B) : Colors.white;
    final borderColor = isDark
        ? Colors.white.withValues(alpha: 0.08)
        : const Color(0xFFE2E5EF);

    return LayoutBuilder(
      builder: (context, constraints) {
        final bool hasFiniteHeight = constraints.maxHeight.isFinite;
        final double topHeight = hasFiniteHeight
            ? (constraints.maxHeight * 0.44).clamp(70.0, 120.0)
            : 90.0;

        return ScaleTap(
          onTap: onTap,
          scaleDown: 0.97,
          child: AnimatedOpacity(
            duration: const Duration(milliseconds: 250),
            opacity: isLimitReached ? 0.88 : 1.0,
            child: Container(
              decoration: BoxDecoration(
                color: cardColor,
                borderRadius: BorderRadius.circular(22),
                border: Border.all(
                  color: isLimitReached
                      ? borderColor.withValues(alpha: 0.6)
                      : borderColor,
                  width: 1.0,
                ),
                boxShadow: GamesProTheme.softShadow(isDark),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(22),
                child: Column(
                  mainAxisSize: hasFiniteHeight ? MainAxisSize.max : MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // 1. Top Section (~48% height) with Image/Illustration & Gradient Overlay
                    SizedBox(
                      height: topHeight,
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          // Full image or fallback gradient with icon
                          SafeGameAssetImage(
                            assetPath: imageAsset,
                            gradient: isLimitReached
                                ? [Colors.grey.shade600, Colors.grey.shade700]
                                : gradient,
                            fallbackIcon: iconData,
                            fit: BoxFit.cover,
                          ),

                          // Soft Bottom Gradient Overlay
                          Positioned(
                            bottom: 0,
                            left: 0,
                            right: 0,
                            height: 34,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  begin: Alignment.topCenter,
                                  end: Alignment.bottomCenter,
                                  colors: [
                                    Colors.transparent,
                                    Colors.black.withValues(alpha: 0.45),
                                  ],
                                ),
                              ),
                            ),
                          ),

                          // Top Left: Glassmorphic Reward Pill
                          Positioned(
                            top: 6,
                            left: 6,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                              decoration: BoxDecoration(
                                color: Colors.black.withValues(alpha: 0.35),
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(
                                  color: Colors.white.withValues(alpha: 0.3),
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
                                    size: 10,
                                  ),
                                  const SizedBox(width: 3),
                                  Text(
                                    rewardBadge,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 9,
                                      fontWeight: FontWeight.w900,
                                      fontFamily: 'Nunito',
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),

                          // Top Right: Difficulty Rating Stars
                          Positioned(
                            top: 6,
                            right: 6,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                              decoration: BoxDecoration(
                                color: Colors.black.withValues(alpha: 0.35),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: List.generate(
                                  3,
                                  (i) => Icon(
                                    Icons.star_rounded,
                                    size: 9.5,
                                    color: i < stars ? const Color(0xFFFFD700) : Colors.white30,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),

                    // 2. Bottom Content Section (~52% height, dense and clean)
                    hasFiniteHeight
                        ? Expanded(
                            child: _buildBottomContent(
                              isDark: isDark,
                              title: title,
                              desc: desc,
                              players: players,
                              duration: duration,
                              highScore: highScore,
                              isUnlimited: isUnlimited,
                              isLimitReached: isLimitReached,
                              gradient: gradient,
                            ),
                          )
                        : _buildBottomContent(
                            isDark: isDark,
                            title: title,
                            desc: desc,
                            players: players,
                            duration: duration,
                            highScore: highScore,
                            isUnlimited: isUnlimited,
                            isLimitReached: isLimitReached,
                            gradient: gradient,
                          ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildBottomContent({
    required bool isDark,
    required String title,
    required String desc,
    required String players,
    required String duration,
    required int highScore,
    required bool isUnlimited,
    required bool isLimitReached,
    required List<Color> gradient,
  }) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 4, 8, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          // Title & Description
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w900,
                  color: GamesProTheme.textInk(isDark),
                  letterSpacing: -0.2,
                  fontFamily: 'Nunito',
                ),
              ),
              Text(
                desc,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w500,
                  color: GamesProTheme.textMuted(isDark),
                  fontFamily: 'Nunito',
                ),
              ),
            ],
          ),

          // Meta Row: Players & Duration
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Row(
              children: [
                Icon(Icons.people_alt_rounded, size: 10, color: GamesProTheme.textMuted(isDark)),
                const SizedBox(width: 2.5),
                Text(
                  players,
                  style: TextStyle(
                    fontSize: 9,
                    fontWeight: FontWeight.w600,
                    color: GamesProTheme.textMuted(isDark),
                    fontFamily: 'Nunito',
                  ),
                ),
                const SizedBox(width: 3),
                Text('•', style: TextStyle(color: GamesProTheme.textMuted(isDark), fontSize: 8.5)),
                const SizedBox(width: 3),
                Icon(Icons.schedule_rounded, size: 10, color: GamesProTheme.textMuted(isDark)),
                const SizedBox(width: 2.5),
                Text(
                  duration,
                  style: TextStyle(
                    fontSize: 9,
                    fontWeight: FontWeight.w600,
                    color: GamesProTheme.textMuted(isDark),
                    fontFamily: 'Nunito',
                  ),
                ),
              ],
            ),
          ),

          // High Score
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Row(
              children: [
                const Icon(Icons.emoji_events_rounded,
                    size: 11, color: Color(0xFFF59E0B)),
                const SizedBox(width: 3),
                Text(
                  highScore > 0 ? 'Eng yaxshi: $highScore' : 'Hali o‘ynalmagan',
                  style: TextStyle(
                    fontSize: 9,
                    fontWeight: FontWeight.w700,
                    color: highScore > 0 ? const Color(0xFFD97706) : GamesProTheme.textMuted(isDark),
                    fontFamily: 'Nunito',
                  ),
                ),
              ],
            ),
          ),

          // Daily Limit Linear Progress Bar
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Row(
                  children: [
                    Text(
                      isUnlimited
                          ? 'Kunlik limit: Cheksiz ∞'
                          : (isLimitReached ? 'Kunlik limit: 0/1 (tugadi)' : 'Kunlik limit: 1/1'),
                      style: TextStyle(
                        fontSize: 8.5,
                        fontWeight: FontWeight.w800,
                        fontFamily: 'Nunito',
                        color: isUnlimited
                            ? const Color(0xFF8B5CF6)
                            : (isLimitReached ? const Color(0xFFDC2626) : const Color(0xFF059669)),
                      ),
                    ),
                    const SizedBox(width: 4),
                    if (isLimitReached)
                      const Icon(Icons.lock_rounded, size: 9, color: Color(0xFFDC2626))
                    else if (isUnlimited)
                      const Icon(Icons.all_inclusive_rounded, size: 10, color: Color(0xFF8B5CF6)),
                  ],
                ),
              ),
              const SizedBox(height: 2),
              ClipRRect(
                borderRadius: BorderRadius.circular(3),
                child: LinearProgressIndicator(
                  value: isUnlimited ? 1.0 : (isLimitReached ? 0.0 : 1.0),
                  minHeight: 3,
                  backgroundColor: isDark
                      ? Colors.white.withValues(alpha: 0.1)
                      : const Color(0xFFE2E5EF),
                  valueColor: AlwaysStoppedAnimation<Color>(
                    isUnlimited
                        ? const Color(0xFF8B5CF6)
                        : (isLimitReached ? Colors.grey : const Color(0xFF10B981)),
                  ),
                ),
              ),
            ],
          ),

          // Button ("Boshlash" or "Ertaga qaytib keling")
          Container(
            width: double.infinity,
            height: 28,
            decoration: BoxDecoration(
              gradient: isLimitReached
                  ? null
                  : LinearGradient(
                      colors: gradient,
                      begin: Alignment.centerLeft,
                      end: Alignment.centerRight,
                    ),
              color: isLimitReached
                  ? (isDark ? const Color(0xFF262038) : const Color(0xFFE2E8F0))
                  : null,
              borderRadius: BorderRadius.circular(12),
              boxShadow: isLimitReached
                  ? null
                  : [
                      BoxShadow(
                        color: gradient.first.withValues(alpha: 0.25),
                        blurRadius: 5,
                        offset: const Offset(0, 2),
                      ),
                    ],
            ),
            alignment: Alignment.center,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      isLimitReached
                          ? Icons.lock_outline_rounded
                          : Icons.play_arrow_rounded,
                      size: 13,
                      color: isLimitReached
                          ? GamesProTheme.textMuted(isDark)
                          : Colors.white,
                    ),
                    const SizedBox(width: 3),
                    Text(
                      isLimitReached
                          ? 'Ertaga qaytib keling'
                          : 'Boshlash',
                      style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w800,
                        fontFamily: 'Nunito',
                        color: isLimitReached
                          ? GamesProTheme.textMuted(isDark)
                          : Colors.white,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

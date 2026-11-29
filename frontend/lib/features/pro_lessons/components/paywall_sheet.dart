import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import '../../../core/theme/app_theme.dart';

/// Modal Paywall Bottom Sheet when tapping a locked Pro Lesson
class PaywallSheet extends StatefulWidget {
  final String? lessonTitle;

  const PaywallSheet({
    super.key,
    this.lessonTitle,
  });

  static Future<void> show(BuildContext context, {String? lessonTitle}) {
    return showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => PaywallSheet(lessonTitle: lessonTitle),
    );
  }

  @override
  State<PaywallSheet> createState() => _PaywallSheetState();
}

class _PaywallSheetState extends State<PaywallSheet> {
  int _selectedPlanIndex = 1; // 0: monthly, 1: yearly (recommended)

  @override
  Widget build(BuildContext context) {
    final colors = AppThemeColors.of(context);
    final isDark = colors.isDark;

    return Container(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF130E26) : Colors.white,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(32)),
        border: Border.all(
          color: const Color(0xFFFFD700).withValues(alpha: 0.35),
          width: 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.4),
            blurRadius: 24,
            offset: const Offset(0, -6),
          ),
        ],
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
          // Drag handle
          Center(
            child: Container(
              width: 44,
              height: 5,
              decoration: BoxDecoration(
                color: colors.border,
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ),
          const SizedBox(height: 18),

          // Crown Header & Badge
          Center(
            child: Container(
              width: 60,
              height: 60,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [Color(0xFFFFD700), Color(0xFFFFA500)],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                shape: BoxShape.circle,
                boxShadow: [
                  BoxShadow(
                    color: const Color(0xFFFFD700).withValues(alpha: 0.4),
                    blurRadius: 16,
                    offset: const Offset(0, 4),
                  ),
                ],
              ),
              child: const Center(
                child: Text('👑', style: TextStyle(fontSize: 28)),
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Title & Subtitle
          Text(
            'MathCity Pro ga ulaning',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w900,
              color: colors.ink,
              letterSpacing: -0.3,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            widget.lessonTitle != null
                ? '«${widget.lessonTitle}» darsini va barcha Pro imtiyozlarni oching'
                : 'SAT tayyorlov, Mental arifmetika va barcha premium imkoniyatlar',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w500,
              color: colors.muted,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 18),

          // Benefits List
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: isDark ? const Color(0xFF1F183D) : const Color(0xFFF8FAFC),
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: colors.border),
            ),
            child: Column(
              children: [
                _buildBenefitRow('🎓', 'SAT Math to‘liq kursi va adaptiv mock testlar', colors),
                const SizedBox(height: 10),
                _buildBenefitRow('🧠', 'Mental arifmetika: Flash Anzan va ko‘paytirish triklari', colors),
                const SizedBox(height: 10),
                _buildBenefitRow('♾️', 'Barcha matematik o‘yinlarda cheksiz urinishlar', colors),
                const SizedBox(height: 10),
                _buildBenefitRow('🏆', 'Pro sertifikatlar va 2x ko‘proq XP hamda coin', colors),
              ],
            ),
          ),
          const SizedBox(height: 18),

          // Plans Selection (Monthly vs Yearly)
          Row(
            children: [
              // Monthly Plan
              Expanded(
                child: _buildPlanCard(
                  index: 0,
                  title: 'Oylik',
                  price: '29 000 so‘m',
                  subtext: '/oyiga',
                  isBadge: false,
                  colors: colors,
                  isDark: isDark,
                ),
              ),
              const SizedBox(width: 12),

              // Yearly Plan (Best Value)
              Expanded(
                child: _buildPlanCard(
                  index: 1,
                  title: 'Yillik',
                  price: '250 000 so‘m',
                  subtext: '20 800 so‘m/oy',
                  isBadge: true,
                  badgeText: 'Eng foydali -30%',
                  colors: colors,
                  isDark: isDark,
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),

          // CTA Button
          ElevatedButton(
            onPressed: () {
              HapticFeedback.mediumImpact();
              Navigator.of(context).pop();
              context.push('/kids/pro');
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFF7C3AED),
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(vertical: 14),
              elevation: 4,
              shadowColor: const Color(0xFF7C3AED).withValues(alpha: 0.5),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
              ),
            ),
            child: const Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(Icons.stars_rounded, color: Color(0xFFFFD700), size: 22),
                SizedBox(width: 8),
                Text(
                  'Pro sotib olish',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 8),

          // Close button
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: Text(
              'Keyinroq',
              style: TextStyle(
                color: colors.muted,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    ),
  );
  }

  Widget _buildBenefitRow(String emoji, String text, AppThemeColors colors) {
    return Row(
      children: [
        Text(emoji, style: const TextStyle(fontSize: 16)),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w600,
              color: colors.ink,
              height: 1.25,
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildPlanCard({
    required int index,
    required String title,
    required String price,
    required String subtext,
    required bool isBadge,
    String? badgeText,
    required AppThemeColors colors,
    required bool isDark,
  }) {
    final isSelected = _selectedPlanIndex == index;

    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        setState(() => _selectedPlanIndex = index);
      },
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: isSelected
              ? (isDark ? const Color(0xFF281E4E) : const Color(0xFFF3E8FF))
              : (isDark ? const Color(0xFF1A1433) : colors.card),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
            color: isSelected ? const Color(0xFF8B5CF6) : colors.border,
            width: isSelected ? 2.0 : 1.2,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (isBadge)
              Container(
                margin: const EdgeInsets.only(bottom: 6),
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [Color(0xFFFFD700), Color(0xFFF59E0B)],
                  ),
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Text(
                  badgeText ?? '',
                  style: const TextStyle(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w900,
                    color: Color(0xFF4C1D95),
                  ),
                ),
              )
            else
              const SizedBox(height: 19),
            Text(
              title,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w800,
                color: colors.ink,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              price,
              style: const TextStyle(
                fontSize: 14.5,
                fontWeight: FontWeight.w900,
                color: Color(0xFF7C3AED),
              ),
            ),
            Text(
              subtext,
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w600,
                color: colors.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

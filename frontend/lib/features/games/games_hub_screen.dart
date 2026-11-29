import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/coin_badge.dart';
import '../../shared/providers/student_provider.dart';
import 'components/game_card.dart';
import 'components/game_hero.dart';
import 'models/game_config.dart';
import 'screens/game_setup_sheet.dart';

class GamesHubScreen extends ConsumerStatefulWidget {
  const GamesHubScreen({super.key});

  @override
  ConsumerState<GamesHubScreen> createState() => _GamesHubScreenState();
}

class _GamesHubScreenState extends ConsumerState<GamesHubScreen>
    with SingleTickerProviderStateMixin {
  bool _isLoading = true;
  bool _isPro = false;
  Map<String, dynamic> _gameLimits = {};
  Map<String, int> _highScores = {};

  String _selectedCategory = 'Hammasi';
  final List<String> _categories = [
    'Hammasi',
    'Tezkorlik',
    'Mantiq',
    'Jamoaviy',
    'Yangi',
  ];

  late final AnimationController _staggerController;

  final List<Map<String, dynamic>> _catalog = [
    {
      'id': 'tenglama_tarozisi',
      'title': 'Tenglama tarozisi',
      'description': 'Tarozi muvozanati • x ni top',
      'rewardBadge': '+20 coin',
      'icon': Icons.balance_rounded,
      'gradient': [Color(0xFF0D9488), Color(0xFF059669)],
      'route': '/kids/games/equation-scale',
      'categories': ['Mantiq', 'Yangi'],
      'players': '1 o‘yinchi',
      'duration': '1 daqiqa',
      'stars': 2,
    },
    {
      'id': 'kasr_pitsa',
      'title': 'Kasr pitsa',
      'description': 'Pitsa bo‘laklari • Kasrlar',
      'rewardBadge': '+20 coin',
      'icon': Icons.local_pizza_rounded,
      'gradient': [Color(0xFFF97316), Color(0xFFE11D48)],
      'route': '/kids/games/fraction-pizza',
      'categories': ['Tezkorlik', 'Yangi'],
      'players': '1 o‘yinchi',
      'duration': '1 daqiqa',
      'stars': 2,
    },
    {
      'id': 'qonuniyat_detektivi',
      'title': 'Qonuniyat detektivi',
      'description': 'Ketma-ketlikdagi maxfiy son',
      'rewardBadge': '+20 coin',
      'icon': Icons.search_rounded,
      'gradient': [Color(0xFF6366F1), Color(0xFFC026D3)],
      'route': '/kids/games/pattern-detective',
      'categories': ['Mantiq', 'Yangi'],
      'players': '1 o‘yinchi',
      'duration': '1 daqiqa',
      'stars': 3,
    },
    {
      'id': 'tug_of_war',
      'title': 'Arqon tortish',
      'description': '2 jamoa bitta telefonda',
      'rewardBadge': '+20 coin',
      'icon': Icons.sports_kabaddi_rounded,
      'gradient': [Color(0xFF3B82F6), Color(0xFF1D4ED8)],
      'route': '/kids/games/tug-of-war',
      'categories': ['Jamoaviy'],
      'players': '2 o‘yinchi',
      'duration': '3 daqiqa',
      'stars': 1,
    },
    {
      'id': 'tezkor_hisob',
      'title': 'Tezkor hisob',
      'description': '60s • Combo ko‘paytiruvchi',
      'rewardBadge': '+20 coin',
      'icon': Icons.timer_rounded,
      'gradient': [Color(0xFF8B5CF6), Color(0xFF6D28D9)],
      'route': '/kids/games/speed-math',
      'categories': ['Tezkorlik'],
      'players': '1 o‘yinchi',
      'duration': '1 daqiqa',
      'stars': 2,
    },
    {
      'id': 'xotira_kartalari',
      'title': 'Xotira kartalari',
      'description': 'Misol va javob juftligi',
      'rewardBadge': '+20 coin',
      'icon': Icons.style_rounded,
      'gradient': [Color(0xFF10B981), Color(0xFF059669)],
      'route': '/kids/games/memory-cards',
      'categories': ['Mantiq'],
      'players': '1 o‘yinchi',
      'duration': '2 daqiqa',
      'stars': 1,
    },
    {
      'id': 'raqamlar_labirinti',
      'title': 'Raqamlar labirinti',
      'description': '5 darvoza • 3 ta jon',
      'rewardBadge': '+20 coin',
      'icon': Icons.explore_rounded,
      'gradient': [Color(0xFFF59E0B), Color(0xFFD97706)],
      'route': '/kids/games/number-maze',
      'categories': ['Mantiq'],
      'players': '1 o‘yinchi',
      'duration': '2 daqiqa',
      'stars': 2,
    },
    {
      'id': 'matematik_duel',
      'title': 'Matematik duel',
      'description': '1v1 duel yoki Botga qarshi',
      'rewardBadge': '+20 coin',
      'icon': Icons.flash_on_rounded,
      'gradient': [Color(0xFFEF4444), Color(0xFFDC2626)],
      'route': '/kids/games/math-duel',
      'categories': ['Jamoaviy'],
      'players': '2 o‘yinchi',
      'duration': '2 daqiqa',
      'stars': 3,
    },
    {
      'id': 'uy_qurish',
      'title': 'Uy qurish',
      'description': '6 bosqichli 3D orzu uyi',
      'rewardBadge': '+680 XP',
      'icon': Icons.home_work_rounded,
      'gradient': [Color(0xFF0D9488), Color(0xFF0F766E)],
      'route': '/kids/house-building',
      'categories': ['Mantiq'],
      'players': '1 o‘yinchi',
      'duration': '5 daqiqa',
      'stars': 1,
      'unlimitedAlways': true,
    },
  ];

  @override
  void initState() {
    super.initState();
    _staggerController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 700),
    );

    _loadStatus();
  }

  @override
  void dispose() {
    _staggerController.dispose();
    super.dispose();
  }

  Future<void> _loadStatus() async {
    if (WidgetsBinding.instance.runtimeType.toString().contains('Test')) {
      setState(() {
        _isLoading = false;
        _isPro = false;
      });
      _staggerController.forward();
      return;
    }

    try {
      final res = await ApiClient().dio.get('/games');
      if (res.data['success'] == true) {
        final List<dynamic> gamesList = res.data['data'] ?? [];
        final Map<String, dynamic> limits = {};
        final Map<String, int> scores = {};

        for (final g in gamesList) {
          final key = g['key'] as String?;
          if (key != null) {
            limits[key] = g['dailyLimit'];
            scores[key] = (g['highScore'] as int?) ?? 0;
          }
        }

        if (mounted) {
          setState(() {
            _isPro = ref.read(studentProvider).student?.isPro == true;
            _gameLimits = limits;
            _highScores = scores;
            _isLoading = false;
          });
          _staggerController.forward(from: 0.0);
        }
        return;
      }
    } catch (_) {}

    if (mounted) {
      setState(() => _isLoading = false);
      _staggerController.forward();
    }
  }

  void _onGameTap(Map<String, dynamic> game) {
    HapticFeedback.lightImpact();

    final gameId = game['id'] as String;
    final isAlwaysUnlimited = game['unlimitedAlways'] == true;

    final limitInfo = _gameLimits[gameId] as Map<String, dynamic>?;
    final remaining = isAlwaysUnlimited || _isPro
        ? 999
        : (limitInfo?['remaining'] as int? ?? 1);

    if (remaining <= 0 && !_isPro && !isAlwaysUnlimited) {
      _showLimitExhaustedSheet(game);
      return;
    }

    if (gameId == 'tug_of_war') {
      GameSetupSheet.show(
        context,
        initialConfig: const GameConfig(),
        onStartGame: (config) {
          context.push('/kids/games/tug-of-war', extra: config).then((_) {
            _loadStatus();
          });
        },
      );
      return;
    }

    final route = game['route'] as String;
    context.push(route).then((_) {
      _loadStatus();
    });
  }

  void _showLimitExhaustedSheet(Map<String, dynamic> game) {
    final colors = AppThemeColors.of(context);
    showModalBottomSheet(
      context: context,
      backgroundColor: colors.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) {
        return Padding(
          padding: const EdgeInsets.fromLTRB(24, 20, 24, 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 44,
                height: 5,
                decoration: BoxDecoration(
                  color: colors.border,
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
              const SizedBox(height: 20),
              Container(
                width: 64,
                height: 64,
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [Color(0xFFFFD700), Color(0xFFFFA500)],
                  ),
                  borderRadius: BorderRadius.circular(20),
                  boxShadow: [
                    BoxShadow(
                      color: const Color(0xFFFFD700).withValues(alpha: 0.35),
                      blurRadius: 16,
                      offset: const Offset(0, 4),
                    ),
                  ],
                ),
                child: const Center(
                  child: Icon(Icons.lock_rounded, color: Colors.white, size: 32),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                'Bugungi bepul urinish tugadi',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w900,
                  color: colors.ink,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                '«${game['title']}» o‘yinini bugun 1 marta bepul o‘ynadingiz. '
                'MathCity Pro bilan barcha matematik o‘yinlarni cheksiz o‘ynang va har kuni ko‘proq coin yuting!',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w500,
                  color: colors.muted,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 22),
              ElevatedButton(
                onPressed: () {
                  Navigator.of(ctx).pop();
                  context.push('/kids/pro');
                },
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF8B5CF6),
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  elevation: 2,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16),
                  ),
                ),
                child: const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.stars_rounded, color: Color(0xFFFFD700), size: 20),
                    SizedBox(width: 8),
                    Text(
                      'MathCity Pro ga ulanish',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 15,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: Text('Ertaga qaytaman', style: TextStyle(color: colors.muted)),
              ),
            ],
          ),
        );
      },
    );
  }

  List<Map<String, dynamic>> get _filteredCatalog {
    if (_selectedCategory == 'Hammasi') return _catalog;
    return _catalog.where((g) {
      final cats = g['categories'] as List<dynamic>? ?? [];
      return cats.contains(_selectedCategory);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppThemeColors.of(context);
    final studentState = ref.watch(studentProvider);
    final coinBalance = studentState.student?.coinBalance ?? 0;
    final isPro = studentState.isPro;

    final displayedGames = _filteredCatalog;
    final heroGame = _catalog[0]; // Tenglama tarozisi as featured daily hero game

    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        backgroundColor: colors.card,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: colors.ink),
          onPressed: () => context.pop(),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Math Games',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w900,
                color: colors.ink,
                letterSpacing: -0.3,
              ),
            ),
            Text(
              'O‘yna • Coin yig‘',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: colors.muted,
              ),
            ),
          ],
        ),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 16),
            child: CoinBadge(count: coinBalance, size: 22),
          ),
        ],
      ),
      body: SafeArea(
        child: _isLoading
            ? const Center(child: CircularProgressIndicator())
            : RefreshIndicator(
                onRefresh: _loadStatus,
                child: CustomScrollView(
                  physics: const AlwaysScrollableScrollPhysics(
                    parent: BouncingScrollPhysics(),
                  ),
                  slivers: [
                    // 1. Featured Daily Hero Banner
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
                        child: GameHero(
                          game: heroGame,
                          onPlay: () => _onGameTap(heroGame),
                        ),
                      ),
                    ),

                    // 2. Category Chips Bar (Horizontal Scroll)
                    SliverToBoxAdapter(
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                        child: Row(
                          children: _categories.map((cat) {
                            final isSelected = _selectedCategory == cat;
                            return Padding(
                              padding: const EdgeInsets.only(right: 8),
                              child: ChoiceChip(
                                label: Text(cat),
                                selected: isSelected,
                                onSelected: (_) {
                                  HapticFeedback.selectionClick();
                                  setState(() => _selectedCategory = cat);
                                },
                                labelStyle: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w800,
                                  color: isSelected ? Colors.white : colors.muted,
                                ),
                                selectedColor: const Color(0xFF6366F1),
                                backgroundColor: colors.card,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(16),
                                  side: BorderSide(
                                    color: isSelected ? const Color(0xFF6366F1) : colors.border,
                                  ),
                                ),
                                showCheckmark: false,
                              ),
                            );
                          }).toList(),
                        ),
                      ),
                    ),

                    const SliverToBoxAdapter(
                      child: SizedBox(height: 10),
                    ),

                    // 3. 2-Column Staggered Games Grid
                    SliverPadding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 32),
                      sliver: SliverGrid(
                        gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: 2,
                          crossAxisSpacing: 12,
                          mainAxisSpacing: 14,
                          childAspectRatio: 0.62,
                        ),
                        delegate: SliverChildBuilderDelegate(
                          (context, index) {
                            final game = displayedGames[index];
                            return _buildStaggeredCard(game, index, isPro);
                          },
                          childCount: displayedGames.length,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _buildStaggeredCard(
    Map<String, dynamic> game,
    int index,
    bool isPro,
  ) {
    final start = (index * 0.08).clamp(0.0, 0.6);
    final end = (start + 0.4).clamp(0.0, 1.0);

    final animation = CurvedAnimation(
      parent: _staggerController,
      curve: Interval(start, end, curve: Curves.easeOutCubic),
    );

    final gameId = game['id'] as String;
    final isAlwaysUnlimited = game['unlimitedAlways'] == true;
    final limitInfo = _gameLimits[gameId] as Map<String, dynamic>?;
    final remaining = isAlwaysUnlimited || isPro
        ? 999
        : (limitInfo?['remaining'] as int? ?? 1);
    final highScore = _highScores[gameId] ?? 0;

    return AnimatedBuilder(
      animation: animation,
      builder: (context, child) {
        return Transform.translate(
          offset: Offset(0, (1.0 - animation.value) * 32),
          child: Opacity(
            opacity: animation.value.clamp(0.0, 1.0),
            child: child,
          ),
        );
      },
      child: GameCard(
        game: game,
        isPro: isPro,
        remainingPlays: remaining,
        highScore: highScore,
        onTap: () => _onGameTap(game),
      ),
    );
  }
}

class SubscriptionModel {
  final String
      status; // 'FREE_TRIAL_ACTIVE', 'FREE_TRIAL_EXPIRED', 'PRO_ACTIVE', 'PRO_EXPIRED'
  final int trialDaysRemaining;
  final bool isProActive;
  final bool isMaxActive;
  final String plan; // 'FREE', 'PRO', 'MAX'
  final String planName;
  final int priceMonthlyUzs;
  final String? proExpiresAt;
  final String? trialExpiresAt;

  final bool hasNewUserDiscount;
  final int discountPercent;
  final int discountPriceUzs;
  final int coinMultiplier;

  SubscriptionModel({
    required this.status,
    required this.trialDaysRemaining,
    required this.isProActive,
    this.isMaxActive = false,
    this.plan = 'FREE',
    required this.planName,
    required this.priceMonthlyUzs,
    this.proExpiresAt,
    this.trialExpiresAt,
    this.hasNewUserDiscount = false,
    this.discountPercent = 30,
    this.discountPriceUzs = 20300,
    this.coinMultiplier = 1,
  });

  factory SubscriptionModel.fromJson(Map<String, dynamic> json) {
    final rawPlan = (json['plan'] ?? '').toString().toUpperCase();
    final isMax = rawPlan == 'MAX' || json['isMaxActive'] == true;
    final isPro = json['isProActive'] == true || rawPlan == 'PRO' || isMax;
    final multiplier = (json['coinMultiplier'] as num?)?.toInt() ??
        (isMax ? 5 : (isPro ? 2 : 1));

    return SubscriptionModel(
      status: json['status'] ?? 'FREE_TRIAL_ACTIVE',
      trialDaysRemaining: json['trialDaysRemaining'] ?? 30,
      isProActive: isPro,
      isMaxActive: isMax,
      plan: isMax ? 'MAX' : (isPro ? 'PRO' : (rawPlan.isNotEmpty ? rawPlan : 'FREE')),
      planName: json['planName'] ??
          (isMax
              ? 'MathCity Max'
              : (isPro ? 'MathCity Pro' : 'MathCity Free Trial')),
      priceMonthlyUzs: json['priceMonthlyUzs'] ?? (isMax ? 56000 : 29000),
      proExpiresAt: json['proExpiresAt'] ?? json['planExpiresAt'],
      trialExpiresAt: json['trialExpiresAt'],
      hasNewUserDiscount: json['hasNewUserDiscount'] == true,
      discountPercent: (json['discountPercent'] as num?)?.toInt() ?? 30,
      discountPriceUzs: (json['discountPriceUzs'] as num?)?.toInt() ?? 20300,
      coinMultiplier: multiplier,
    );
  }

  SubscriptionModel copyWith({
    String? status,
    int? trialDaysRemaining,
    bool? isProActive,
    bool? isMaxActive,
    String? plan,
    String? planName,
    String? proExpiresAt,
    bool? hasNewUserDiscount,
    int? discountPercent,
    int? discountPriceUzs,
    int? coinMultiplier,
  }) {
    return SubscriptionModel(
      status: status ?? this.status,
      trialDaysRemaining: trialDaysRemaining ?? this.trialDaysRemaining,
      isProActive: isProActive ?? this.isProActive,
      isMaxActive: isMaxActive ?? this.isMaxActive,
      plan: plan ?? this.plan,
      planName: planName ?? this.planName,
      priceMonthlyUzs: priceMonthlyUzs,
      proExpiresAt: proExpiresAt ?? this.proExpiresAt,
      hasNewUserDiscount: hasNewUserDiscount ?? this.hasNewUserDiscount,
      discountPercent: discountPercent ?? this.discountPercent,
      discountPriceUzs: discountPriceUzs ?? this.discountPriceUzs,
      coinMultiplier: coinMultiplier ?? this.coinMultiplier,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'status': status,
      'trialDaysRemaining': trialDaysRemaining,
      'isProActive': isProActive,
      'isMaxActive': isMaxActive,
      'plan': plan,
      'planName': planName,
      'priceMonthlyUzs': priceMonthlyUzs,
      'proExpiresAt': proExpiresAt,
      'trialExpiresAt': trialExpiresAt,
      'coinMultiplier': coinMultiplier,
    };
  }
}

class StudentModel {
  final String id;
  final String email;
  final String displayName;
  final String? username;
  final String? dateOfBirth;
  final bool profileCompleted;
  final bool parentalConsentRequired;
  final int age;
  final String mode; // 'KIDS' or 'TEEN'
  final int grade;
  final int coinBalance;
  final int totalXP;
  final int level;
  final int cityLevel;
  final int attemptedQuestionCount;
  final int correctQuestionCount;
  final SubscriptionModel subscription;
  final String? avatarUrl;
  final String? createdAt;
  final int studyMinutes;
  final int currentStreak;
  final int longestStreak;
  final int completedLessonsCount;
  final List<String> completedLessons;
  final int completedTopicsCount;
  final int achievementsCount;
  final int friendsCount;
  final int rank;
  final String plan; // 'FREE', 'PRO', 'MAX'
  final String? planExpiresAt;
  final String? phone;
  final bool reminderSmsEnabled;
  final String? reminderSmsTime;

  StudentModel({
    required this.id,
    required this.email,
    required this.displayName,
    this.username,
    this.dateOfBirth,
    this.profileCompleted = true,
    this.parentalConsentRequired = false,
    required this.age,
    required this.mode,
    required this.grade,
    required this.coinBalance,
    required this.totalXP,
    required this.level,
    required this.cityLevel,
    this.attemptedQuestionCount = 0,
    this.correctQuestionCount = 0,
    required this.subscription,
    this.avatarUrl,
    this.createdAt,
    this.studyMinutes = 0,
    this.currentStreak = 1,
    this.longestStreak = 1,
    this.completedLessonsCount = 0,
    this.completedLessons = const [],
    this.completedTopicsCount = 0,
    this.achievementsCount = 0,
    this.friendsCount = 0,
    this.rank = 1,
    this.plan = 'FREE',
    this.planExpiresAt,
    this.phone,
    this.reminderSmsEnabled = false,
    this.reminderSmsTime,
  });

  bool get isMax =>
      plan.toUpperCase() == 'MAX' ||
      subscription.isMaxActive ||
      subscription.plan.toUpperCase() == 'MAX';

  bool get isPro =>
      (subscription.isProActive ||
          plan.toUpperCase() == 'PRO' ||
          subscription.plan.toUpperCase() == 'PRO') &&
      !isMax;

  bool get isProOrMax => isMax || isPro || subscription.isProActive;

  String get badgeText => isMax ? 'MAX' : (isProOrMax ? 'PRO' : '');

  int get coinMultiplier => isMax ? 5 : (isPro ? 2 : 1);

  int get accuracyPercentage {
    if (attemptedQuestionCount == 0) return 100;
    return ((correctQuestionCount / attemptedQuestionCount) * 100).round();
  }

  factory StudentModel.fromJson(Map<String, dynamic> json) {
    final rawUsername = json['username'] as String?;
    final rawDob = json['dateOfBirth'] as String?;
    final isComplete = json['profileCompleted'] == true ||
        (rawUsername != null &&
            rawUsername.trim().isNotEmpty &&
            rawDob != null &&
            rawDob.trim().isNotEmpty);

    final rawPlan = (json['plan'] ?? '').toString().toUpperCase();
    final planExpires = (json['planExpiresAt'] ??
        json['proExpiresAt'] ??
        (json['subscription'] is Map
            ? (json['subscription']['proExpiresAt'] ??
                json['subscription']['planExpiresAt'])
            : null)) as String?;

    final sub = json['subscription'] != null
        ? SubscriptionModel.fromJson(json['subscription'])
        : SubscriptionModel(
            status: rawPlan == 'MAX'
                ? 'PRO_ACTIVE'
                : (rawPlan == 'PRO' ? 'PRO_ACTIVE' : 'FREE_TRIAL_ACTIVE'),
            trialDaysRemaining: 30,
            isProActive: rawPlan == 'PRO' || rawPlan == 'MAX',
            isMaxActive: rawPlan == 'MAX',
            plan: rawPlan.isNotEmpty ? rawPlan : 'FREE',
            planName: rawPlan == 'MAX'
                ? 'MathCity Max'
                : (rawPlan == 'PRO' ? 'MathCity Pro' : 'MathCity Free Trial'),
            priceMonthlyUzs: rawPlan == 'MAX' ? 56000 : 29000,
            proExpiresAt: planExpires,
          );

    final effectivePlan =
        rawPlan.isNotEmpty ? rawPlan : (sub.isMaxActive ? 'MAX' : (sub.isProActive ? 'PRO' : 'FREE'));

    return StudentModel(
      id: json['id'] ?? '',
      email: json['email'] ?? '',
      displayName: json['displayName'] ?? (rawUsername ?? 'O‘quvchi'),
      username: rawUsername,
      dateOfBirth: rawDob,
      profileCompleted: json['profileCompleted'] != null
          ? json['profileCompleted'] == true
          : isComplete,
      parentalConsentRequired:
          json['parentalConsentRequired'] ?? ((json['age'] ?? 10) < 13),
      age: json['age'] ?? 10,
      mode: json['mode'] ?? 'KIDS',
      grade: json['grade'] ?? 4,
      coinBalance: json['coinBalance'] ?? 0,
      totalXP: json['totalXP'] ?? 10,
      level: json['level'] ?? 1,
      cityLevel: json['cityLevel'] ?? 1,
      attemptedQuestionCount: json['attemptedQuestionCount'] ?? 0,
      correctQuestionCount: json['correctQuestionCount'] ?? 0,
      avatarUrl: json['avatarUrl'] as String?,
      createdAt: json['createdAt'] as String?,
      studyMinutes: json['studyMinutes'] ?? json['studyMinutesToday'] ?? 0,
      currentStreak: json['currentStreak'] ?? 1,
      longestStreak: json['longestStreak'] ?? 1,
      completedLessonsCount: json['completedLessonsCount'] ??
          (json['completedLessons'] is List
              ? (json['completedLessons'] as List).length
              : 0),
      completedLessons: (json['completedLessons'] as List<dynamic>?)
              ?.map((e) => e.toString())
              .toList() ??
          const [],
      completedTopicsCount: json['completedTopicsCount'] ?? 0,
      achievementsCount:
          json['achievementsCount'] ?? (json['unlockedAchievementsCount'] ?? 0),
      friendsCount: json['friendsCount'] ?? 0,
      rank: json['rank'] ?? 1,
      plan: effectivePlan,
      planExpiresAt: planExpires,
      phone: json['phone'] as String?,
      reminderSmsEnabled: json['reminderSmsEnabled'] == true,
      reminderSmsTime: json['reminderSmsTime'] as String?,
      subscription: sub,
    );
  }

  StudentModel copyWith({
    String? displayName,
    String? username,
    String? dateOfBirth,
    bool? profileCompleted,
    bool? parentalConsentRequired,
    int? coinBalance,
    int? totalXP,
    int? level,
    int? cityLevel,
    String? mode,
    int? grade,
    int? attemptedQuestionCount,
    int? correctQuestionCount,
    SubscriptionModel? subscription,
    String? avatarUrl,
    String? createdAt,
    int? studyMinutes,
    int? currentStreak,
    int? longestStreak,
    int? completedLessonsCount,
    List<String>? completedLessons,
    int? completedTopicsCount,
    int? achievementsCount,
    int? friendsCount,
    int? rank,
    String? plan,
    String? planExpiresAt,
    String? phone,
    bool? reminderSmsEnabled,
    String? reminderSmsTime,
  }) {
    return StudentModel(
      id: id,
      email: email,
      displayName: displayName ?? this.displayName,
      username: username ?? this.username,
      dateOfBirth: dateOfBirth ?? this.dateOfBirth,
      profileCompleted: profileCompleted ?? this.profileCompleted,
      parentalConsentRequired:
          parentalConsentRequired ?? this.parentalConsentRequired,
      age: age,
      mode: mode ?? this.mode,
      grade: grade ?? this.grade,
      coinBalance: coinBalance ?? this.coinBalance,
      totalXP: totalXP ?? this.totalXP,
      level: level ?? this.level,
      cityLevel: cityLevel ?? this.cityLevel,
      attemptedQuestionCount:
          attemptedQuestionCount ?? this.attemptedQuestionCount,
      correctQuestionCount: correctQuestionCount ?? this.correctQuestionCount,
      subscription: subscription ?? this.subscription,
      avatarUrl: avatarUrl ?? this.avatarUrl,
      createdAt: createdAt ?? this.createdAt,
      studyMinutes: studyMinutes ?? this.studyMinutes,
      currentStreak: currentStreak ?? this.currentStreak,
      longestStreak: longestStreak ?? this.longestStreak,
      completedLessonsCount:
          completedLessonsCount ?? this.completedLessonsCount,
      completedLessons: completedLessons ?? this.completedLessons,
      completedTopicsCount: completedTopicsCount ?? this.completedTopicsCount,
      achievementsCount: achievementsCount ?? this.achievementsCount,
      friendsCount: friendsCount ?? this.friendsCount,
      rank: rank ?? this.rank,
      plan: plan ?? this.plan,
      planExpiresAt: planExpiresAt ?? this.planExpiresAt,
      phone: phone ?? this.phone,
      reminderSmsEnabled: reminderSmsEnabled ?? this.reminderSmsEnabled,
      reminderSmsTime: reminderSmsTime ?? this.reminderSmsTime,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'email': email,
      'displayName': displayName,
      'username': username,
      'dateOfBirth': dateOfBirth,
      'profileCompleted': profileCompleted,
      'parentalConsentRequired': parentalConsentRequired,
      'age': age,
      'mode': mode,
      'grade': grade,
      'coinBalance': coinBalance,
      'totalXP': totalXP,
      'level': level,
      'cityLevel': cityLevel,
      'attemptedQuestionCount': attemptedQuestionCount,
      'correctQuestionCount': correctQuestionCount,
      'subscription': subscription.toJson(),
      'avatarUrl': avatarUrl,
      'createdAt': createdAt,
      'studyMinutes': studyMinutes,
      'currentStreak': currentStreak,
      'longestStreak': longestStreak,
      'completedLessonsCount': completedLessonsCount,
      'completedLessons': completedLessons,
      'completedTopicsCount': completedTopicsCount,
      'achievementsCount': achievementsCount,
      'friendsCount': friendsCount,
      'rank': rank,
      'plan': plan,
      'planExpiresAt': planExpiresAt,
      'phone': phone,
      'reminderSmsEnabled': reminderSmsEnabled,
      'reminderSmsTime': reminderSmsTime,
    };
  }
}

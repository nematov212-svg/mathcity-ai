import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mathcity_ai/core/widgets/plan_widgets.dart';
import 'package:mathcity_ai/features/games/models/store_item.dart';
import 'package:mathcity_ai/features/games/screens/store_sheet.dart';
import 'package:mathcity_ai/features/games/widgets/store_item_detail_sheet.dart';
import 'package:mathcity_ai/shared/models/student_model.dart';

void main() {
  group('House Store Live API Model & Widget Tests', () {
    test('StoreItem.fromJson parses backend fields including roofs category & discount', () {
      final item = StoreItem.fromJson({
        'id': 'solar_villa_roof',
        'name': 'Quyosh panelli villa tomi',
        'category': 'roofs',
        'stageNumber': 3,
        'price': 200,
        'effectivePrice': 160,
        'discountPercent': 20,
        'description': 'Ekologik quyosh energiyali tom',
        'dependencyLabel': 'Talab: Devorlar (2-bosqich) sotib olingan bo‘lishi kerak',
        'tierRestriction': 'PRO',
        'modelUrl': 'https://cdn.example.com/solar_roof.glb',
        'thumbnailUrl': 'https://cdn.example.com/solar_roof.png',
        'scale': 1.2,
        'posY': 0.4,
        'rotY': 90,
        'isLocked': true,
        'lockReason': 'Faqat PRO yoki MAX tarifi uchun ochiq',
      });

      expect(item.id, 'solar_villa_roof');
      expect(item.category, StoreCategory.roof);
      expect(item.unlockStage, 3);
      expect(item.price, 200);
      expect(item.finalPrice, 160);
      expect(item.hasDiscount, isTrue);
      expect(item.tierRestriction, 'PRO');
      expect(item.modelUrl, 'https://cdn.example.com/solar_roof.glb');
      expect(item.scale, 1.2);
      expect(item.isLockedByServer, isTrue);
    });

    testWidgets('StoreSheet renders live backend catalog instead of hardcoded fallback when provided', (tester) async {
      final liveItems = [
        const StoreItem(
          id: 'custom_live_item',
          name: 'Jonli Katalog Buyumi',
          description: 'Backenddan kelgan 3D model',
          category: StoreCategory.roof,
          price: 120,
          unlockStage: 1,
          icon: Icons.roofing_rounded,
          accentColor: Color(0xFF6366F1),
          modelUrl: 'https://cdn.example.com/model.glb',
        ),
      ];

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StoreSheet(
              userCoins: 500,
              currentStage: 6,
              ownedItemIds: const {},
              placedItemIds: const {},
              catalog: liveItems,
              onPurchaseItem: (_) {},
              onTogglePlacement: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Jonli Katalog Buyumi'), findsOneWidget);
    });

    testWidgets('StoreItemDetailSheet shows "Misol yechib coin yig‘ing" CTA when coins are insufficient', (tester) async {
      const expensiveItem = StoreItem(
        id: 'expensive_villa',
        name: 'Hashamatli favvora',
        description: 'Katta bog‘ favvorasi',
        category: StoreCategory.yard,
        price: 350,
        unlockStage: 1,
        icon: Icons.park_rounded,
        accentColor: Color(0xFF16A34A),
      );

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StoreItemDetailSheet(
              item: expensiveItem,
              userCoins: 40,
              currentStage: 6,
              onBuy: () {},
              onTogglePlacement: () {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Misol yechib coin yig‘ing'), findsOneWidget);
    });
  });

  group('Tariff 30-Day Progress, Expiry & PlanStatusCard Tests', () {
    test('StudentModel calculates 30-day monthly base accurately and auto-expires to FREE', () {
      final exp30 = DateTime.now().add(const Duration(days: 30)).toIso8601String();
      final maxStudent = StudentModel.fromJson({
        'id': 'u1',
        'email': 'u1@example.com',
        'displayName': 'Max User',
        'age': 12,
        'mode': 'KIDS',
        'grade': 5,
        'coinBalance': 100,
        'totalXP': 200,
        'level': 2,
        'cityLevel': 1,
        'plan': 'MAX',
        'planExpiresAt': exp30,
        'subscription': {
          'plan': 'MAX',
          'planName': 'MathCity Max 1 Oylik',
          'planPeriod': 'MONTHLY',
          'totalDays': 30,
          'status': 'PRO_ACTIVE',
          'isProActive': true,
          'isMaxActive': true,
          'proExpiresAt': exp30,
        },
      });

      expect(maxStudent.effectivePlan, 'MAX');
      expect(maxStudent.proDaysRemaining, 30);
      expect(maxStudent.planTotalDays, 30);

      // Expired tariff automatically reverts to FREE in UI model
      final pastExp = DateTime.now().subtract(const Duration(minutes: 5)).toIso8601String();
      final expiredStudent = StudentModel.fromJson({
        'id': 'u2',
        'email': 'u2@example.com',
        'displayName': 'Expired Max',
        'age': 12,
        'mode': 'KIDS',
        'grade': 5,
        'coinBalance': 100,
        'totalXP': 200,
        'level': 2,
        'cityLevel': 1,
        'plan': 'MAX',
        'planExpiresAt': pastExp,
        'subscription': {
          'plan': 'MAX',
          'status': 'PRO_ACTIVE',
          'isProActive': true,
          'isMaxActive': true,
          'proExpiresAt': pastExp,
        },
      });

      expect(expiredStudent.effectivePlan, 'FREE');
      expect(expiredStudent.isMax, isFalse);
      expect(expiredStudent.proDaysRemaining, 0);
    });

    testWidgets('PlanStatusCard renders "MathCity Max faol" with 30 kun qoldi on 30-day base', (tester) async {
      final exp30 = DateTime.now().add(const Duration(days: 30)).toIso8601String();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: PlanStatusCard(
              plan: 'MAX',
              planName: 'MathCity Max 1 Oylik',
              expiresAt: exp30,
              daysRemaining: 30,
              totalDays: 30,
            ),
          ),
        ),
      );
      // Max badge uses a repeating shimmer animation, so pump a bounded frame
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.text('MathCity Max faol'), findsOneWidget);
      expect(find.textContaining('30 kun qoldi'), findsWidgets);
      final progressBar = tester.widget<LinearProgressIndicator>(
        find.byType(LinearProgressIndicator),
      );
      expect(progressBar.value, closeTo(1.0, 0.01));
    });
  });
}

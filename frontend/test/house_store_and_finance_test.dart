import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mathcity_ai/features/games/models/store_item.dart';
import 'package:mathcity_ai/features/games/screens/store_sheet.dart';
import 'package:mathcity_ai/features/games/widgets/store_item_detail_sheet.dart';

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
}

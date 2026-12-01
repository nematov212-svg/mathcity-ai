import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mathcity_ai/features/support/support_screen.dart';

void main() {
  setUp(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  test('SupportMessageItem.fromJson supports text/message and imageUrl/attachmentUrl', () {
    final msg = SupportMessageItem.fromJson({
      'id': 'm1',
      'senderType': 'ADMIN',
      'text': 'Sizga admin tomonidan Max (30 kun) sovg‘a qilindi',
      'type': 'system',
      'imageUrl': '/uploads/test.png',
      'status': 'READ',
      'createdAt': '2026-12-01T12:00:00.000Z',
    });

    expect(msg.id, 'm1');
    expect(msg.isAdmin, isTrue);
    expect(msg.type, 'system');
    expect(msg.text, contains('Max'));
    expect(msg.attachmentUrl, '/uploads/test.png');
    expect(msg.status, 'READ');
  });

  testWidgets('SupportScreen renders on narrow mobile (320x640) with zero overflow',
      (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    await tester.pumpWidget(
      const ProviderScope(
        child: MaterialApp(
          home: SupportScreen(),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.text('MathCity Support'), findsOneWidget);
    expect(find.text('Savolim bor'), findsOneWidget);
    expect(find.text('Muammo yuz berdi'), findsOneWidget);
    expect(find.text('Rahmat!'), findsOneWidget);
    expect(find.text('Xabaringizni yozing...'), findsOneWidget);
    expect(find.byIcon(Icons.add_photo_alternate_outlined), findsOneWidget);
    expect(find.byIcon(Icons.send_rounded), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}


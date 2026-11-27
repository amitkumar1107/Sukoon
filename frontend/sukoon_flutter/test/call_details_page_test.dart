import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sukoon_flutter/call_details_page.dart';
import 'package:sukoon_flutter/prd_auth_api.dart';

class _FeedbackApi extends PrdAuthApi {
  _FeedbackApi() : super('http://127.0.0.1');

  final submissions = <Map<String, Object?>>[];

  @override
  Future<Map<String, dynamic>> request(String method, String path,
      {Map<String, Object?>? body, String? token}) async {
    expect(method, 'POST');
    expect(token, 'demo-call-session');
    submissions.add({'path': path, ...?body});
    return {};
  }
}

Future<void> _show(WidgetTester tester, _FeedbackApi api) async {
  tester.view.physicalSize = const Size(900, 1300);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(MaterialApp(
    home: CallDetailsPage(api: api, token: 'demo-call-session', call: const {
      'id': 'test-call',
      'outgoing': true,
      'peerName': 'Demo Listener',
      'status': 'completed',
      'canReport': true,
      'durationSeconds': 69,
      'ratePaise': 500,
      'grossPaise': '1000',
      'transactionId': '321',
    }),
  ));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
      'call details show the charge and require a star selection for a review',
      (tester) async {
    final api = _FeedbackApi();
    await _show(tester, api);
    expect(find.text('321'), findsOneWidget);
    await tester.tap(find.text('Rate listener'));
    await tester.pumpAndSettle();
    final submit = find.widgetWithText(FilledButton, 'Submit review');
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.tap(find.byTooltip('5 stars'));
    await tester.tap(find.text('Friendly'));
    await tester.pumpAndSettle();
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(api.submissions.single, {
      'path': '/safety/calls/test-call/review',
      'rating': 5,
      'tags': ['Friendly'],
      'text': ''
    });
    expect(
        find.widgetWithText(FilledButton, 'Review submitted'), findsOneWidget);
  });

  testWidgets('other reports require a description before submission',
      (tester) async {
    final api = _FeedbackApi();
    await _show(tester, api);
    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Other'));
    await tester.pumpAndSettle();
    final submit = find.widgetWithText(FilledButton, 'Submit report');
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.enterText(find.byType(TextField), 'Demo report details.');
    await tester.pumpAndSettle();
    await tester.tap(submit);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    expect(api.submissions.single, {
      'path': '/safety/calls/test-call/report',
      'reason': 'other',
      'description': 'Demo report details.'
    });
    expect(find.text('Report submitted · Block options'), findsOneWidget);
  });
}

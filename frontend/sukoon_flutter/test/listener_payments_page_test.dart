import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sukoon_flutter/listener_payments_page.dart';
import 'package:sukoon_flutter/prd_auth_api.dart';

class _PaymentsApi extends PrdAuthApi {
  _PaymentsApi() : super('http://127.0.0.1');

  Map<String, Object?>? requestBody;

  @override
  Future<Map<String, dynamic>> request(String method, String path,
      {Map<String, Object?>? body, String? token}) async {
    expect(path, '/withdrawals');
    expect(token, 'fictional-listener-session');
    if (method == 'POST') {
      requestBody = body;
      return {'status': 'pending'};
    }
    return {
      'active': true,
      'availablePaise': requestBody == null ? '120000' : '20000',
      'minimumPaise': 50000,
      'feeBps': 250,
      'bank': {'bankLastFour': '1234', 'bankRevision': 'fictional-bank'},
      'calls': [],
      'withdrawals': [
        if (requestBody != null)
          {
            'bankLastFour': '1234',
            'amountPaise': '100000',
            'status': 'pending'
          },
      ],
    };
  }
}

void main() {
  testWidgets('listener confirms a withdrawal and sees it in history',
      (tester) async {
    final api = _PaymentsApi();
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
      body: ListenerPaymentsPage(
          api: api,
          token: 'fictional-listener-session',
          openVerification: () {}),
    )));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('₹1,000'));
    await tester.pumpAndSettle();
    expect(find.text('₹25.00'), findsOneWidget);
    expect(find.text('₹975.00'), findsOneWidget);
    await tester.ensureVisible(find.text('Review withdrawal'));
    await tester.tap(find.text('Review withdrawal'));
    await tester.pumpAndSettle();
    expect(find.textContaining('1234'), findsOneWidget);
    expect(api.requestBody, isNull);
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm withdrawal'));
    await tester.pumpAndSettle();
    expect(api.requestBody, containsPair('amountPaise', 100000));
    expect(api.requestBody, containsPair('feePaise', 2500));
    expect(api.requestBody, containsPair('bankRevision', 'fictional-bank'));
    await tester.tap(find.text('Back to payments'));
    await tester.pumpAndSettle();
    expect(find.text('₹200.00'), findsOneWidget);
    await tester.scrollUntilVisible(find.textContaining('1234'), 150);
    expect(find.textContaining('Pending'), findsOneWidget);
  });
}

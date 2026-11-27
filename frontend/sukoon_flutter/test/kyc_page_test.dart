import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sukoon_flutter/kyc_page.dart';
import 'package:sukoon_flutter/prd_auth_api.dart';

class _KycApi extends PrdAuthApi {
  _KycApi() : super('http://127.0.0.1');

  @override
  Future<Map<String, dynamic>> request(String method, String path,
      {Map<String, Object?>? body, String? token}) async {
    expect(token, 'listener-session');
    final documents = {'status': 'verified'};
    if (method == 'GET' && path == '/kyc/status') {
      return {
        'documents': documents,
        'bank': {
          'status': 'rejected',
          'rejectionReason': 'Confirm your account details.'
        },
        'accountStatus': 'inactive',
      };
    }
    expect(method, 'POST');
    expect(path, '/kyc/submit');
    expect(body, {
      'bank': {
        'accountHolder': 'Test Listener',
        'accountNumber': '1234567890',
        'ifsc': 'TEST0123456'
      },
    });
    return {
      'documents': documents,
      'bank': {'status': 'under_review', 'accountLastFour': '7890'},
    };
  }
}

void main() {
  testWidgets(
      'a listener resubmits the rejected bank group without replacing approved documents',
      (tester) async {
    tester.view.physicalSize = const Size(800, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
        MaterialApp(home: KycPage(api: _KycApi(), token: 'listener-session')));
    await tester.pumpAndSettle();
    expect(find.text('Confirm your account details.'), findsOneWidget);
    expect(find.text('Upload'), findsNothing);
    await tester.enterText(find.byType(TextField).at(0), 'Test Listener');
    await tester.enterText(find.byType(TextField).at(1), '1234567890');
    await tester.enterText(find.byType(TextField).at(2), 'TEST0123456');
    await tester.tap(find.text('Submit for review'));
    await tester.pumpAndSettle();
    expect(find.text('Verified'), findsOneWidget);
    expect(find.text('Under review'), findsOneWidget);
    expect(find.text('Account ending in 7890'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
  });
}

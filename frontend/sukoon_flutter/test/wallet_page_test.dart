import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sukoon_flutter/prd_auth_api.dart';
import 'package:sukoon_flutter/wallet_page.dart';

class _WalletApi extends PrdAuthApi {
  _WalletApi() : super('http://127.0.0.1');

  bool credited = false;
  int confirmations = 0;

  @override
  Future<Map<String, dynamic>> request(String method, String path,
      {Map<String, Object?>? body, String? token}) async {
    expect(token, 'seeker-session');
    if (method == 'GET') {
      expect(path, '/wallet');
      return {
        'balancePaise': credited ? '10000' : '0',
        'transactions': [
          if (credited)
            {'kind': 'topup', 'amountPaise': '10000', 'status': 'successful'}
        ],
      };
    }
    if (path == '/wallet/topup/initiate') {
      expect(body?['amountPaise'], 10000);
      expect(body?['method'], 'upi');
      expect(body?['requestId'], isA<String>());
      return {'topupId': 'topup-test'};
    }
    expect(path, '/wallet/topup/confirm');
    expect(body, {
      'topupId': 'topup-test',
      'paymentId': 'pay_test',
      'signature': 'test-signature'
    });
    confirmations++;
    if (confirmations == 1) {
      throw const AuthApiError('The payment has not been captured yet.',
          code: 'PAYMENT_NOT_CAPTURED');
    }
    credited = true;
    return {'amountPaise': '10000', 'balancePaise': '10000'};
  }
}

void main() {
  testWidgets(
      'a wallet top-up needs confirmation and can check a pending payment without paying again',
      (tester) async {
    final api = _WalletApi();
    int checkouts = 0;
    await tester.pumpWidget(MaterialApp(
        home: WalletPage(
            api: api,
            token: 'seeker-session',
            checkout: (_) async {
              checkouts++;
              return {'paymentId': 'pay_test', 'signature': 'test-signature'};
            })));
    await tester.pumpAndSettle();
    expect(find.text('Your wallet is empty'), findsOneWidget);
    await tester.tap(find.text('Add money'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('₹100'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Pay ₹100.00'));
    await tester.pumpAndSettle();
    expect(find.text('Pay ₹100.00?'), findsOneWidget);
    expect(checkouts, 0);
    await tester.tap(find.descendant(
        of: find.byType(AlertDialog), matching: find.text('Pay ₹100.00')));
    await tester.pumpAndSettle();
    expect(find.text('Payment confirmation is pending.'), findsOneWidget);
    await tester.tap(find.text('Check payment'));
    await tester.pumpAndSettle();
    expect(find.text('₹100.00 was added to your wallet.'), findsOneWidget);
    expect(checkouts, 1);
    expect(api.confirmations, 2);
  });
}

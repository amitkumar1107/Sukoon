import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sukoon_flutter/prd_auth_api.dart';
import 'package:sukoon_flutter/prd_auth_page.dart';

class _AuthApi extends PrdAuthApi {
  _AuthApi({this.phoneOtpRequired = false}) : super('http://127.0.0.1');

  final calls = <String>[];
  final bool phoneOtpRequired;

  @override
  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, Object?>? body,
    String? token,
  }) async {
    calls.add('$method $path');
    if (path == 'signup/user/step1') {
      return {'draftId': 'test-draft', 'phoneOtpRequired': phoneOtpRequired};
    }
    if (path == 'otp/send') {
      throw const AuthApiError('SMS verification is temporarily unavailable.');
    }
    if (path == 'login') {
      if (body?['role'] == null) {
        throw const AuthApiError('Choose your account role.',
            code: 'LOGIN_ROLE_REQUIRED');
      }
      expect(body?['role'], 'listener');
      return {
        'token': 'example-session',
        'user': {
          'id': 'listener-1',
          'fullName': 'Test Listener',
          'role': 'listener',
          'status': 'inactive'
        },
      };
    }
    if (path == '/platform/dashboard') return {'status': 'inactive'};
    if (path == '/calls/current') return {'enabled': false, 'call': null};
    if (path == '/platform/notifications') {
      return {
        'notifications': [
          {
            'id': 'notification-fixture',
            'kind': 'verification',
            'message': 'Your verification status changed.',
            'createdAt': '2026-09-12T10:20:00Z',
            'read': false,
          },
        ],
      };
    }
    if (path == '/platform/notifications/notification-fixture') {
      expect(method, 'PATCH');
      return {};
    }
    if (path == '/kyc/status') return {};
    expect(path, 'logout');
    expect(token, 'example-session');
    return {};
  }
}

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  testWidgets(
      'login requests an account role when needed, stores a session and signs out',
      (tester) async {
    final api = _AuthApi();
    await tester.pumpWidget(MaterialApp(home: PrdAuthPage(api: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(OutlinedButton, 'Log in'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.byType(TextField).at(0), 'listener@example.com');
    await tester.enterText(find.byType(TextField).at(1), 'test-password-123');
    await tester.pump();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Log in'));
    await tester.pumpAndSettle();
    expect(find.text('Choose your account role.'), findsOneWidget);

    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Listener').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Log in'));
    await tester.pumpAndSettle();
    expect(find.text('Test'), findsOneWidget);
    expect(
        find.text('Identity and bank verification required.'), findsOneWidget);
    expect(await const FlutterSecureStorage().read(key: 'sukoon-prd-session'),
        'example-session');

    await tester.tap(find.text('Profile'));
    await tester.pumpAndSettle();
    expect(find.text('Test Listener'), findsOneWidget);
    await tester.scrollUntilVisible(
        find.widgetWithText(OutlinedButton, 'Log out'), 150);
    await tester.tap(find.widgetWithText(OutlinedButton, 'Log out'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Log out'));
    await tester.pumpAndSettle();
    expect(find.text('Sign up'), findsOneWidget);
    expect(await const FlutterSecureStorage().read(key: 'sukoon-prd-session'),
        isNull);
    expect(api.calls, [
      'POST login',
      'POST login',
      'GET /platform/dashboard',
      'GET /calls/current',
      'POST logout'
    ]);
  });

  testWidgets('listener signup requires profile details before calling the API',
      (tester) async {
    tester.view.physicalSize = const Size(800, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = _AuthApi();
    await tester.pumpWidget(MaterialApp(home: PrdAuthPage(api: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sign up'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('I’m a Listener'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Continue'));
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(find.text('Add a profile photo to continue.'), findsOneWidget);
    expect(api.calls, isEmpty);
  });

  testWidgets('API-backed notification can be opened on a small screen',
      (tester) async {
    tester.view.physicalSize = const Size(392, 780);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = _AuthApi();
    await tester.pumpWidget(MaterialApp(home: PrdAuthPage(api: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(OutlinedButton, 'Log in'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.byType(TextField).at(0), 'listener@example.com');
    await tester.enterText(find.byType(TextField).at(1), 'test-password-123');
    await tester.pump();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Log in'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Listener').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Log in'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Notifications'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Unread'), findsOneWidget);
    await tester.tap(find.text('Your verification status changed.'));
    await tester.pumpAndSettle();
    expect(
        api.calls,
        containsAllInOrder([
          'GET /platform/notifications',
          'PATCH /platform/notifications/notification-fixture',
          'GET /kyc/status',
        ]));
    expect(tester.takeException(), isNull);
  });

  for (final phoneOtpRequired in [false, true]) {
    testWidgets(
        'seeker signup shows the server policy (OTP required: $phoneOtpRequired)',
        (tester) async {
      tester.view.physicalSize = const Size(800, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = _AuthApi(phoneOtpRequired: phoneOtpRequired);
      await tester.pumpWidget(MaterialApp(home: PrdAuthPage(api: api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sign up'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('a Seeker'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).at(0), 'Fictional Tester');
      await tester.enterText(
          find.byType(TextField).at(1), 'seeker@example.com');
      await tester.enterText(find.byType(TextField).at(2), '9876543249');
      await tester.tap(find.text('Date of birth'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Other').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Continue'));
      await tester.pumpAndSettle();
      if (phoneOtpRequired) {
        expect(find.text('Verify your phone'), findsOneWidget);
        expect(find.text('Skip'), findsNothing);
        expect(api.calls, ['POST signup/user/step1', 'POST otp/send']);
        return;
      }
      expect(find.text('Phone verification (optional)'), findsOneWidget);
      expect(find.text('Send code'), findsNothing);
      await tester.tap(find.text('Skip'));
      await tester.pumpAndSettle();
      expect(find.text('Set your password'), findsOneWidget);
      expect(api.calls, ['POST signup/user/step1']);
    });
  }

  testWidgets(
      'API welcome and role selection fit a small phone with large text',
      (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = _AuthApi();
    await tester.pumpWidget(MaterialApp(
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: const TextScaler.linear(2)),
        child: child!,
      ),
      home: PrdAuthPage(api: api),
    ));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Sign up'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sign up'));
    await tester.pumpAndSettle();
    expect(find.text('Get started'), findsOneWidget);
    await tester.ensureVisible(find.text('I’m a Seeker'));
    await tester.tap(find.text('I’m a Seeker'));
    await tester.pumpAndSettle();
    expect(find.text('Personal information'), findsOneWidget);
    expect(tester.takeException(), isNull);
    expect(api.calls, isEmpty);
  });
}

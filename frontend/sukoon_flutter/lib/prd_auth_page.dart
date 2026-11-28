import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:image_picker/image_picker.dart';

import 'prd_auth_api.dart';
import 'prd_dashboard.dart';

enum _Step {
  welcome,
  role,
  personal,
  profile,
  otp,
  password,
  commission,
  login,
  success,
  account
}

class PrdAuthPage extends StatefulWidget {
  const PrdAuthPage({super.key, required this.api});

  final PrdAuthApi api;

  @override
  State<PrdAuthPage> createState() => _PrdAuthPageState();
}

class _PrdAuthPageState extends State<PrdAuthPage> {
  static const _storage = FlutterSecureStorage();
  static const _sessionKey = 'sukoon-prd-session';
  static const _genders = {
    'female': 'Female',
    'male': 'Male',
    'other': 'Other',
    'prefer_not_to_say': 'Prefer not to say'
  };
  static const _languages = [
    'Hindi',
    'English',
    'Bengali',
    'Gujarati',
    'Kannada',
    'Malayalam',
    'Marathi',
    'Odia',
    'Punjabi',
    'Tamil',
    'Telugu',
    'Urdu'
  ];
  static const _topics = [
    'Friendship',
    'Career',
    'Studies',
    'Family',
    'Relationship',
    'Loneliness',
    'General Conversation',
    'Life Experiences'
  ];

  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _about = TextEditingController();
  final _price = TextEditingController();
  final _otp = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _identifier = TextEditingController();
  final _loginPassword = TextEditingController();
  final _selectedLanguages = <String>{};
  final _selectedTopics = <String>{};
  final _imagePicker = ImagePicker();

  _Step _step = _Step.welcome;
  bool _loading = false;
  bool _restoring = true;
  bool _listener = false;
  bool _codeSent = false;
  bool _accepted = false;
  bool _loginRoleRequired = false;
  int _commissionRate = 0;
  String? _loginRole;
  String? _draftId;
  bool _phoneOtpRequired = true;
  String? _gender;
  String? _token;
  String? _error;
  DateTime? _birthDate;
  DateTime? _retryAt;
  Timer? _timer;
  Uint8List? _photo;
  String? _photoType;
  Map<String, dynamic>? _account;
  Map<String, String> _errors = {};

  @override
  void initState() {
    super.initState();
    unawaited(_restore());
  }

  @override
  void dispose() {
    _timer?.cancel();
    for (final controller in [
      _name,
      _email,
      _phone,
      _about,
      _price,
      _otp,
      _password,
      _confirm,
      _identifier,
      _loginPassword
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _restore() async {
    try {
      final token = await _storage.read(key: _sessionKey);
      if (token != null) {
        final result = await widget.api.request('GET', 'me', token: token);
        if (!mounted) return;
        _token = token;
        _account = result['user'] as Map<String, dynamic>;
        _step = _Step.account;
      }
    } on AuthApiError catch (error) {
      if (error.code == 'SESSION_EXPIRED') {
        await _forgetSession();
      } else if (mounted) {
        _error = error.message;
      }
    } on PlatformException {
      if (mounted) {
        _error = 'Could not restore your saved session. Log in again.';
      }
    } on MissingPluginException {
      // Session storage may be unavailable on a development target.
    } finally {
      if (mounted) setState(() => _restoring = false);
    }
  }

  Future<void> _forgetSession() async {
    try {
      await _storage.delete(key: _sessionKey);
    } on PlatformException {
      // The server can still revoke the session.
    } on MissingPluginException {
      // No persistent session was stored on this device.
    }
  }

  void _show(_Step step) {
    _step = step;
    _error = null;
    _errors = {};
  }

  Future<void> _run(Future<void> Function() operation) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _errors = {};
      _error = null;
    });
    try {
      await operation();
    } on AuthApiError catch (error) {
      if (!mounted) return;
      setState(() {
        _errors = error.fields;
        _error = error.message;
        if (error.code == 'LOGIN_ROLE_REQUIRED') _loginRoleRequired = true;
        if (error.retryAfter != null && _step == _Step.otp) {
          _startTimer(error.retryAfter!);
        }
        if (error.code == 'INCORRECT_CODE' || error.code == 'OTP_LOCKED') {
          _otp.clear();
        }
        if (error.code == 'OTP_REQUIRED') _codeSent = false;
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickDate() async {
    final today = DateTime.now();
    final date = await showDatePicker(
      context: context,
      initialDate: _birthDate ?? DateTime(today.year - 18, today.month, 1),
      firstDate: DateTime(1900),
      lastDate: today,
      helpText: 'Select your date of birth',
    );
    if (date != null && mounted) setState(() => _birthDate = date);
  }

  Future<void> _pickPhoto(ImageSource source) async {
    await _run(() async {
      XFile? file;
      try {
        file = await _imagePicker.pickImage(
            source: source,
            maxWidth: 1024,
            maxHeight: 1024,
            imageQuality: 76,
            requestFullMetadata: false);
      } on PlatformException {
        throw const AuthApiError(
            'Could not open the photo picker. Check your camera or photo access and try again.');
      }
      if (file == null || !mounted) return;
      if (await file.length() > 1024 * 1024) {
        throw const AuthApiError('Choose a profile photo smaller than 1 MB.');
      }
      final bytes = await file.readAsBytes();
      final type = _imageType(bytes);
      if (type == null) {
        throw const AuthApiError('Choose a JPEG, PNG, or WebP photo.');
      }
      if (mounted) {
        setState(() {
          _photo = bytes;
          _photoType = type;
        });
      }
    });
  }

  String? _imageType(Uint8List bytes) {
    if (bytes.length >= 3 &&
        bytes[0] == 255 &&
        bytes[1] == 216 &&
        bytes[2] == 255) {
      return 'image/jpeg';
    }
    if (bytes.length >= 8 &&
        listEquals(bytes.sublist(0, 8), [137, 80, 78, 71, 13, 10, 26, 10])) {
      return 'image/png';
    }
    if (bytes.length >= 12 &&
        String.fromCharCodes(bytes.sublist(0, 4)) == 'RIFF' &&
        String.fromCharCodes(bytes.sublist(8, 12)) == 'WEBP') {
      return 'image/webp';
    }
    return null;
  }

  Future<void> _personal() => _run(() async {
        final date = _birthDate;
        final today = DateTime.now();
        final errors = <String, String>{};
        if (_name.text.trim().length < 2) {
          errors['fullName'] = 'Enter your full name.';
        }
        if (!RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
            .hasMatch(_email.text.trim())) {
          errors['email'] = 'Enter a valid email address.';
        }
        if (!RegExp(r'^[6-9]\d{9}$').hasMatch(_phone.text.trim())) {
          errors['phone'] = 'Enter a valid Indian mobile number.';
        }
        if (date == null) {
          errors['dateOfBirth'] = 'Select your date of birth.';
        } else if (date.year + 18 > today.year ||
            (date.year + 18 == today.year &&
                date.month * 100 + date.day > today.month * 100 + today.day)) {
          errors['dateOfBirth'] = 'You must be 18 or older to use Sukoon.';
        }
        if (_gender == null) errors['gender'] = 'Select a gender option.';
        if (_listener && _photo == null) {
          errors['photo'] = 'Add a profile photo to continue.';
        }
        if (errors.isNotEmpty || date == null) {
          throw AuthApiError('Review your information.', fields: errors);
        }
        final result = await widget.api.request(
            'POST', 'signup/${_listener ? 'listener' : 'user'}/step1',
            body: {
              'fullName': _name.text.trim(),
              'email': _email.text.trim(),
              'phone': '+91${_phone.text.trim()}',
              'dateOfBirth': date.toIso8601String().split('T').first,
              'gender': _gender,
              if (_photo != null)
                'photo': {
                  'contentType': _photoType,
                  'base64': base64Encode(_photo!)
                },
            });
        if (!mounted) return;
        _draftId = result['draftId'] as String;
        _phoneOtpRequired = result['phoneOtpRequired'] != false;
        _codeSent = false;
        _retryAt = null;
        _otp.clear();
        setState(() => _show(_listener ? _Step.profile : _Step.otp));
        if (_listener) {
          try {
            final policy =
                await widget.api.request('GET', '/platform/call-billing');
            if (mounted && _step == _Step.profile && _price.text.isEmpty) {
              _price.text = '${policy['defaultPriceRupees']}';
            }
          } on AuthApiError {
            // A listener can enter their own price if the suggestion is unavailable.
          }
        } else if (_phoneOtpRequired) {
          await _sendCode();
        }
      });

  Future<void> _saveProfile() => _run(() async {
        await widget.api.request('PATCH', 'signup/listener/step2', body: {
          'draftId': _draftId,
          'languages': _selectedLanguages.toList(),
          'about': _about.text.trim(),
          'topics': _selectedTopics.toList(),
          'pricePerMinute': int.tryParse(_price.text.trim()),
        });
        if (!mounted) return;
        setState(() => _show(_Step.otp));
        if (_phoneOtpRequired) await _sendCode();
      });

  int get _wait =>
      (_retryAt?.difference(DateTime.now()).inMilliseconds ?? 0)
          .clamp(0, 3600000)
          .toInt() ~/
      1000;

  void _startTimer(int seconds) {
    _timer?.cancel();
    _retryAt =
        DateTime.now().add(Duration(seconds: seconds, milliseconds: 999));
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted || _wait == 0) timer.cancel();
      if (mounted && _step == _Step.otp) setState(() {});
    });
  }

  Future<void> _sendCode({bool resend = false}) async {
    final result = await widget.api.request(
        'POST', 'otp/${resend ? 'resend' : 'send'}',
        body: {'draftId': _draftId});
    if (!mounted) return;
    setState(() {
      if (result['verified'] == true) {
        _show(_Step.password);
      } else {
        _codeSent = true;
        _startTimer(result['retryAfter'] as int? ?? 30);
      }
    });
  }

  Future<void> _verify() => _run(() async {
        await widget.api.request('POST', 'otp/verify',
            body: {'draftId': _draftId, 'code': _otp.text});
        if (mounted) setState(() => _show(_Step.password));
      });

  bool get _canSetPassword =>
      _password.text.length >= 8 &&
      RegExp(r'\d').hasMatch(_password.text) &&
      _password.text == _confirm.text;

  Future<void> _setPassword() => _run(() async {
        final result = await widget.api.request('POST',
            'signup/${_listener ? 'listener/password' : 'user/complete'}',
            body: {
              'draftId': _draftId,
              'password': _password.text,
              'confirmPassword': _confirm.text,
            });
        if (!mounted) return;
        if (_listener) {
          await _loadCommission();
          if (mounted) setState(() => _show(_Step.commission));
        } else {
          await _signedIn(result, _Step.success);
        }
      });

  Future<void> _loadCommission() async {
    final result =
        await widget.api.request('GET', 'signup/listener/commission');
    if (!mounted) return;
    setState(() {
      _commissionRate = result['commissionRateBps'] as int;
      _accepted = false;
    });
  }

  Future<void> _agree() => _run(() async {
        try {
          final result = await widget.api
              .request('POST', 'signup/listener/agree-commission', body: {
            'draftId': _draftId,
            'accepted': _accepted,
            'commissionRateBps': _commissionRate,
          });
          await _signedIn(result, _Step.account);
        } on AuthApiError catch (error) {
          if (error.code == 'COMMISSION_CHANGED') await _loadCommission();
          rethrow;
        }
      });

  Future<void> _login() => _run(() async {
        final identifier = _identifier.text.trim();
        final result = await widget.api.request('POST', 'login', body: {
          'identifier': RegExp(r'^[6-9]\d{9}$').hasMatch(identifier)
              ? '+91$identifier'
              : identifier,
          'password': _loginPassword.text,
          if (_loginRoleRequired) 'role': _loginRole,
        });
        await _signedIn(result, _Step.account);
      });

  Future<void> _signedIn(Map<String, dynamic> result, _Step next) async {
    if (!mounted) return;
    final token = result['token'] as String;
    try {
      await _storage.write(key: _sessionKey, value: token);
    } on PlatformException {
      // Keep this authenticated session in memory if secure storage is unavailable.
    } on MissingPluginException {
      // Development targets can still use an in-memory session.
    }
    if (!mounted) return;
    setState(() {
      _token = token;
      _account = result['user'] as Map<String, dynamic>;
      _step = next;
      for (final controller in [
        _name,
        _email,
        _phone,
        _about,
        _price,
        _otp,
        _password,
        _confirm,
        _identifier,
        _loginPassword
      ]) {
        controller.clear();
      }
      _draftId = null;
      _photo = null;
      _photoType = null;
      _birthDate = null;
      _gender = null;
      _loginRoleRequired = false;
      _loginRole = null;
      _selectedLanguages.clear();
      _selectedTopics.clear();
    });
  }

  Future<void> _logout() async {
    final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              title: const Text('Log out?'),
              content: const Text(
                  'You will need to log in again to use this account.'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Log out')),
              ],
            ));
    if (!mounted || accepted != true) return;
    await _run(() async {
      await widget.api.request('POST', 'logout', token: _token);
      await _forgetSession();
      if (!mounted) return;
      setState(() {
        _token = null;
        _account = null;
        _show(_Step.welcome);
      });
    });
  }

  _Step? get _previous => switch (_step) {
        _Step.role || _Step.login => _Step.welcome,
        _Step.personal => _Step.role,
        _Step.profile => _Step.personal,
        _Step.otp => _listener ? _Step.profile : _Step.personal,
        _Step.password => _Step.otp,
        _Step.commission => _Step.password,
        _ => null,
      };

  @override
  Widget build(BuildContext context) {
    if (_restoring) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_step == _Step.account && _token != null && _account != null) {
      return PrdDashboard(
          api: widget.api,
          token: _token!,
          account: _account!,
          onLogout: _logout,
          authError: _error);
    }
    if (_step == _Step.welcome) return _welcome();
    final previous = _previous;
    final title = switch (_step) {
      _Step.welcome => 'Sukoon',
      _Step.role => 'Get started',
      _Step.personal => 'Personal information',
      _Step.profile => 'Listener profile',
      _Step.otp => _phoneOtpRequired
          ? 'Verify your phone'
          : 'Phone verification (optional)',
      _Step.password => 'Set your password',
      _Step.commission => 'Commission agreement',
      _Step.login => 'Log in',
      _Step.success => 'Account created',
      _Step.account => 'Your account',
    };
    return PopScope(
        canPop: previous == null,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop && previous != null && !_loading) {
            setState(() => _show(previous));
          }
        },
        child: Scaffold(
          appBar: AppBar(
              title: Text(title),
              leading: previous == null
                  ? null
                  : BackButton(
                      onPressed: _loading
                          ? () {}
                          : () => setState(() => _show(previous)),
                    )),
          body: SafeArea(
              child: Center(
                  child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 460),
                      child: ListView(
                        keyboardDismissBehavior:
                            ScrollViewKeyboardDismissBehavior.onDrag,
                        padding: const EdgeInsets.all(24),
                        children: [
                          if (_error != null) ...[
                            Text(_error!,
                                style: TextStyle(
                                    color:
                                        Theme.of(context).colorScheme.error)),
                            const SizedBox(height: 12)
                          ],
                          ..._content(),
                        ],
                      )))),
        ));
  }

  Widget _welcome() {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return Scaffold(
      body: SafeArea(
        child: LayoutBuilder(
            builder: (context, viewport) => Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 460),
                    child: SingleChildScrollView(
                      padding: EdgeInsets.fromLTRB(
                          20, 24, 20, viewport.maxHeight >= 720 ? 52 : 16),
                      child: ConstrainedBox(
                        constraints: BoxConstraints(
                            minHeight: (viewport.maxHeight -
                                    (viewport.maxHeight >= 720 ? 76 : 40))
                                .clamp(0.0, double.infinity)),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Padding(
                              padding: EdgeInsets.only(
                                  top: viewport.maxHeight >= 720 ? 104 : 20),
                              child: Center(
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Container(
                                      width: 96,
                                      height: 96,
                                      decoration: BoxDecoration(
                                        borderRadius: BorderRadius.circular(28),
                                        gradient: LinearGradient(
                                          begin: Alignment.topLeft,
                                          end: Alignment.bottomRight,
                                          colors: [
                                            colors.primary,
                                            Color.lerp(colors.primary,
                                                Colors.black, .32)!,
                                          ],
                                        ),
                                      ),
                                      child: const Icon(
                                          Icons.headset_mic_outlined,
                                          color: Colors.white,
                                          size: 44),
                                    ),
                                    const SizedBox(height: 28),
                                    Text('Talk. Listen.\nFeel Heard.',
                                        textAlign: TextAlign.center,
                                        style: theme.textTheme.headlineLarge
                                            ?.copyWith(
                                                fontSize: 26,
                                                height: 1.2,
                                                fontWeight: FontWeight.w700)),
                                    const SizedBox(height: 12),
                                    ConstrainedBox(
                                      constraints:
                                          const BoxConstraints(maxWidth: 270),
                                      child: const Text(
                                        'Connect with a caring, verified listener whenever you need someone in your corner.',
                                        textAlign: TextAlign.center,
                                      ),
                                    ),
                                    const SizedBox(height: 16),
                                    const Wrap(
                                      alignment: WrapAlignment.center,
                                      spacing: 8,
                                      runSpacing: 4,
                                      children: [
                                        Chip(
                                          avatar: Icon(
                                              Icons.verified_user_outlined,
                                              size: 15),
                                          label: Text('Verified listeners'),
                                          visualDensity: VisualDensity.compact,
                                        ),
                                        Chip(
                                          avatar: Icon(Icons.lock_outline,
                                              size: 15),
                                          label: Text('Recording by consent'),
                                          visualDensity: VisualDensity.compact,
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 20),
                                  ],
                                ),
                              ),
                            ),
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                if (_error case final message?)
                                  Padding(
                                    padding: const EdgeInsets.only(bottom: 12),
                                    child: Text(message,
                                        style: TextStyle(color: colors.error)),
                                  ),
                                _primary('Sign up',
                                    () => setState(() => _show(_Step.role))),
                                const SizedBox(height: 8),
                                OutlinedButton(
                                  onPressed: () =>
                                      setState(() => _show(_Step.login)),
                                  child: const Text('Log in'),
                                ),
                                const SizedBox(height: 12),
                                Text(
                                    'Peer listening does not replace professional care.',
                                    textAlign: TextAlign.center,
                                    style: theme.textTheme.bodySmall),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                )),
      ),
    );
  }

  Widget _roleCard({
    required bool listener,
    required IconData icon,
    required String title,
    required String subtitle,
  }) {
    final colors = Theme.of(context).colorScheme;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        minVerticalPadding: 14,
        leading: Container(
          width: 52,
          height: 52,
          decoration: BoxDecoration(
            color: listener
                ? const Color(0xFFFBF2DE)
                : colors.primary.withAlpha(28),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Icon(icon,
              color: listener ? const Color(0xFF805B11) : colors.primary),
        ),
        title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text(subtitle),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => setState(() {
          _listener = listener;
          _show(_Step.personal);
        }),
      ),
    );
  }

  List<Widget> _content() => switch (_step) {
        _Step.welcome => const [],
        _Step.role => [
            const Text('How would you like to use the app?'),
            const SizedBox(height: 16),
            _roleCard(
                listener: false,
                icon: Icons.person_outline,
                title: 'I’m a Seeker',
                subtitle: 'Find someone to talk to'),
            const SizedBox(height: 8),
            _roleCard(
                listener: true,
                icon: Icons.headset_mic_outlined,
                title: 'I’m a Listener',
                subtitle: 'Listen and earn by helping people feel heard'),
            const SizedBox(height: 20),
            const Card(
              color: Color(0xFFEAF2FC),
              child: ListTile(
                leading: Icon(Icons.info_outline),
                title: Text(
                    'Listeners complete identity and bank verification before accepting paid calls.'),
              ),
            ),
          ],
        _Step.personal => [
            _field(_name, 'Full name', key: 'fullName'),
            _field(_email, 'Email address',
                key: 'email', type: TextInputType.emailAddress),
            _field(_phone, 'Mobile number',
                key: 'phone', type: TextInputType.phone, prefix: '+91 '),
            ListTile(
                title: Text(_birthDate == null
                    ? 'Date of birth'
                    : MaterialLocalizations.of(context)
                        .formatMediumDate(_birthDate!)),
                subtitle: _errorText('dateOfBirth'),
                trailing: const Icon(Icons.calendar_today_outlined),
                onTap: _loading ? null : _pickDate),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
                initialValue: _gender,
                isExpanded: true,
                decoration: InputDecoration(
                    labelText: 'Gender', errorText: _errors['gender']),
                items: _genders.entries
                    .map((entry) => DropdownMenuItem(
                        value: entry.key, child: Text(entry.value)))
                    .toList(),
                onChanged: _loading
                    ? null
                    : (value) => setState(() => _gender = value)),
            const SizedBox(height: 12),
            if (_photo != null)
              Center(
                  child: CircleAvatar(
                      radius: 36, backgroundImage: MemoryImage(_photo!))),
            OutlinedButton(
                onPressed:
                    _loading ? null : () => _pickPhoto(ImageSource.gallery),
                child: Text(_photo == null
                    ? 'Choose profile photo'
                    : 'Change profile photo')),
            if (!kIsWeb &&
                [TargetPlatform.android, TargetPlatform.iOS]
                    .contains(defaultTargetPlatform))
              TextButton(
                  onPressed:
                      _loading ? null : () => _pickPhoto(ImageSource.camera),
                  child: const Text('Take a photo')),
            if (_errorText('photo') case final error?) error,
            const SizedBox(height: 12),
            _primary('Continue', _personal),
          ],
        _Step.profile => [
            _choices('Languages', 'languages', _languages, _selectedLanguages),
            _field(_about, 'About me', key: 'about', maxLength: 500, lines: 4),
            _choices('Topics', 'topics', _topics, _selectedTopics),
            _field(_price, 'Price per minute',
                key: 'pricePerMinute', type: TextInputType.number, prefix: '₹'),
            _primary('Continue', _saveProfile),
          ],
        _Step.otp when !_phoneOtpRequired => [
            const Text(
                'You can skip SMS verification and use your email to log in.'),
            const SizedBox(height: 16),
            _primary('Skip', () => setState(() => _show(_Step.password))),
          ],
        _Step.otp => [
            Text(_codeSent
                ? 'Enter the six-digit code sent to +91${_phone.text.trim()}.'
                : 'Request a verification code for +91${_phone.text.trim()}.'),
            const SizedBox(height: 16),
            TextField(
                controller: _otp,
                enabled: !_loading && _codeSent,
                keyboardType: TextInputType.number,
                autofillHints: const [AutofillHints.oneTimeCode],
                maxLength: 6,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration:
                    const InputDecoration(labelText: 'Verification code'),
                onChanged: (value) {
                  setState(() {});
                  if (value.length == 6) unawaited(_verify());
                }),
            if (_codeSent) ...[
              _primary('Verify', _otp.text.length == 6 ? _verify : null),
              TextButton(
                  onPressed: _loading || _wait > 0
                      ? null
                      : () => _run(() => _sendCode(resend: true)),
                  child:
                      Text(_wait > 0 ? 'Resend in ${_wait}s' : 'Resend code')),
            ] else
              _primary(_wait > 0 ? 'Try again in ${_wait}s' : 'Send code',
                  _wait > 0 ? null : () => _run(_sendCode)),
          ],
        _Step.password => [
            _field(_password, 'Password', key: 'password', secret: true),
            _field(_confirm, 'Confirm password',
                key: 'confirmPassword', secret: true),
            const Text('Use at least 8 characters, including a number.'),
            const SizedBox(height: 16),
            _primary(_listener ? 'Continue' : 'Create account',
                _canSetPassword ? _setPassword : null),
          ],
        _Step.commission => [
            const ListTile(
                title: Text('Example call earnings'), trailing: Text('₹100')),
            ListTile(
                title: Text('Platform commission (${_commissionRate / 100}%)'),
                trailing:
                    Text('−₹${(_commissionRate / 100).toStringAsFixed(2)}')),
            ListTile(
                title: const Text('Your earnings'),
                trailing: Text(
                    '₹${(100 - _commissionRate / 100).toStringAsFixed(2)}')),
            CheckboxListTile(
                value: _accepted,
                onChanged: _loading
                    ? null
                    : (value) => setState(() => _accepted = value ?? false),
                title: const Text('I agree to the commission structure.')),
            _primary('Create listener account', _accepted ? _agree : null),
          ],
        _Step.login => [
            _field(_identifier, 'Email address or mobile number'),
            _field(_loginPassword, 'Password', secret: true),
            if (_loginRoleRequired) ...[
              DropdownButtonFormField<String>(
                  initialValue: _loginRole,
                  decoration: const InputDecoration(labelText: 'Account role'),
                  items: const [
                    DropdownMenuItem(value: 'user', child: Text('Seeker')),
                    DropdownMenuItem(value: 'listener', child: Text('Listener'))
                  ],
                  onChanged: _loading
                      ? null
                      : (value) => setState(() => _loginRole = value)),
              const SizedBox(height: 12),
            ],
            _primary(
                'Log in',
                _identifier.text.trim().isNotEmpty &&
                        _loginPassword.text.isNotEmpty &&
                        (!_loginRoleRequired || _loginRole != null)
                    ? _login
                    : null),
          ],
        _Step.success => [
            _primary('Continue to account',
                () => setState(() => _show(_Step.account)))
          ],
        _Step.account => [],
      };

  Widget _field(
    TextEditingController controller,
    String label, {
    String? key,
    TextInputType? type,
    String? prefix,
    bool secret = false,
    int? maxLength,
    int lines = 1,
  }) =>
      Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextField(
            controller: controller,
            enabled: !_loading,
            obscureText: secret,
            keyboardType: type,
            maxLength: maxLength,
            maxLines: lines,
            autocorrect: !secret,
            enableSuggestions: !secret,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
                labelText: label, prefixText: prefix, errorText: _errors[key]),
          ));

  Widget _choices(
          String title, String key, List<String> all, Set<String> selected) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: Theme.of(context).textTheme.titleMedium),
          Wrap(spacing: 8, children: [
            for (final item in all)
              FilterChip(
                  label: Text(item),
                  selected: selected.contains(item),
                  onSelected: _loading
                      ? null
                      : (checked) => setState(() {
                            if (checked) {
                              selected.add(item);
                            } else {
                              selected.remove(item);
                            }
                          }))
          ]),
          if (_errorText(key) case final error?) error,
        ]),
      );

  Widget? _errorText(String key) {
    final message = _errors[key];
    return message == null
        ? null
        : Text(message,
            style: TextStyle(color: Theme.of(context).colorScheme.error));
  }

  Widget _primary(String label, VoidCallback? action) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: ElevatedButton(
            onPressed: _loading ? null : action,
            child: _loading
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : Text(label)),
      );
}

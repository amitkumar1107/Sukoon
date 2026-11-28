import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'call_details_page.dart';
import 'guidelines_page.dart';
import 'kyc_page.dart';
import 'listener_payments_page.dart';
import 'live_call_page.dart';
import 'prd_auth_api.dart';
import 'wallet_page.dart';

class PrdDashboard extends StatefulWidget {
  const PrdDashboard(
      {super.key,
      required this.api,
      required this.token,
      required this.account,
      required this.onLogout,
      this.authError});

  final PrdAuthApi api;
  final String token;
  final Map<String, dynamic> account;
  final Future<void> Function() onLogout;
  final String? authError;

  @override
  State<PrdDashboard> createState() => _PrdDashboardState();
}

class _PrdDashboardState extends State<PrdDashboard> {
  final _search = TextEditingController();
  late Map<String, dynamic> _account = {...widget.account};
  late Future<Map<String, dynamic>> _summary;
  late Future<Map<String, dynamic>> _directory;
  late Future<Map<String, dynamic>> _recommended;
  Timer? _debounce;
  Timer? _callTimer;
  Map<String, dynamic>? _incoming;
  Future<Map<String, dynamic>>? _callHistory;
  bool _voiceEnabled = false;
  bool _recordingEnabled = false;
  bool _checkingCalls = false;
  bool _openingCall = false;
  String _historyFilter = 'all';
  int _tab = 0;
  bool _onlineOnly = false;
  bool _changingPresence = false;
  String _sort = '';
  String _language = '';
  String _gender = '';
  String _maxPrice = '';
  String _minRating = '';

  bool get _listener => _account['role'] == 'listener';

  @override
  void initState() {
    super.initState();
    _summary = _get('/platform/dashboard');
    if (!_listener) {
      _recommended = _get('/platform/listeners');
      _directory = _recommended;
    }
    _callTimer = Timer.periodic(
        const Duration(seconds: 2), (_) => unawaited(_checkCalls()));
    unawaited(_checkCalls());
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _callTimer?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<Map<String, dynamic>> _get(String path) =>
      widget.api.request('GET', path, token: widget.token);

  Future<void> _checkCalls() async {
    if (!mounted || _checkingCalls || _openingCall) return;
    _checkingCalls = true;
    try {
      final result = await _get('/calls/current');
      if (!mounted) return;
      final next = result['call'] as Map<String, dynamic>?;
      final enabled = result['enabled'] == true;
      final recordingEnabled = result['recordingEnabled'] == true;
      if (enabled != _voiceEnabled ||
          recordingEnabled != _recordingEnabled ||
          next?['id'] != _incoming?['id'] ||
          next?['status'] != _incoming?['status']) {
        setState(() {
          _voiceEnabled = enabled;
          _recordingEnabled = recordingEnabled;
          _incoming = next;
        });
      }
    } on AuthApiError {
      // Keep the dashboard accessible during a polling interruption.
    } finally {
      _checkingCalls = false;
    }
  }

  Future<void> _showCall(Map<String, dynamic> call) async {
    if (_openingCall || !mounted) return;
    _openingCall = true;
    try {
      await Navigator.of(context).push<void>(MaterialPageRoute(
          builder: (_) =>
              LiveCallPage(api: widget.api, token: widget.token, call: call)));
    } finally {
      _openingCall = false;
      if (mounted) {
        setState(() {
          _incoming = null;
          _callHistory = null;
        });
        unawaited(_checkCalls());
        if (_tab == 0) unawaited(_refresh());
        if (!_listener) {
          _reloadRecommended();
          if (_tab == 1) _loadDirectory();
        }
      }
    }
  }

  Future<void> _dial(Map<String, dynamic> listener) async {
    if (_openingCall || !_voiceEnabled) return;
    _openingCall = true;
    late final int interval;
    try {
      final billing = await _get('/platform/call-billing');
      interval = billing['intervalSeconds'] as int;
    } on AuthApiError catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
      return;
    } finally {
      _openingCall = false;
    }
    if (!mounted) return;
    final rate = listener['pricePaise'] as int;
    final price = (rate * interval + 59) ~/ 60;
    final unit = interval == 30 ? '30 seconds' : 'minute';
    var recordingConsent = false;
    final allowed = await showDialog<bool>(
        context: context,
        builder: (context) => StatefulBuilder(
            builder: (context, update) => AlertDialog(
                  title: Text('Call ${listener['fullName']}?'),
                  content: Column(mainAxisSize: MainAxisSize.min, children: [
                    Text(
                        '${_money(price)} per started $unit after audio connects. This call uses your microphone.'),
                    if (_recordingEnabled &&
                        (kIsWeb ||
                            defaultTargetPlatform == TargetPlatform.android))
                      CheckboxListTile(
                        value: recordingConsent,
                        onChanged: (value) =>
                            update(() => recordingConsent = value == true),
                        title: const Text('I agree to record this call'),
                        subtitle: const Text(
                            'Both people must agree. Authorized Super Admins can access the recording. Audio is retained for up to 90 days.'),
                      ),
                  ]),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context, false),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () => Navigator.pop(context, true),
                        child: const Text('Call'))
                  ],
                )));
    if (allowed != true || !mounted || _openingCall) return;
    _openingCall = true;
    try {
      final result = await widget.api
          .request('POST', '/calls', token: widget.token, body: {
        'listenerId': listener['id'],
        'ratePaise': listener['pricePaise'],
        'billingIntervalSeconds': interval,
        'consent': true,
        'recordingConsent': recordingConsent,
      });
      _openingCall = false;
      await _showCall(result['call'] as Map<String, dynamic>);
    } on AuthApiError catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      _openingCall = false;
    }
  }

  Widget _history() {
    if (!_voiceEnabled) {
      return _page([
        _empty(Icons.history, 'Call history',
            'Voice calling is currently unavailable.')
      ]);
    }
    final future = _callHistory ??= _get('/calls/history');
    return _page([
      Wrap(spacing: 8, children: [
        for (final filter in [
          'all',
          'completed',
          'cancelled',
          'failed',
          if (_listener) 'missed'
        ])
          ChoiceChip(
              label: Text('${filter[0].toUpperCase()}${filter.substring(1)}'),
              selected: _historyFilter == filter,
              onSelected: (_) => setState(() => _historyFilter = filter)),
      ]),
      const SizedBox(height: 12),
      _feed(future, (data) {
        final calls = (data['calls'] as List? ?? [])
            .cast<Map<String, dynamic>>()
            .where((call) =>
                _historyFilter == 'all' || call['status'] == _historyFilter)
            .toList();
        if (calls.isEmpty) {
          return _empty(Icons.history, 'No calls yet',
              'Your call history will appear here.');
        }
        return Column(children: [
          for (final call in calls)
            Card(
                child: ListTile(
              leading: const Icon(Icons.call_outlined),
              title: Text('${call['peerName'] ?? 'Sukoon'}'),
              subtitle: Text(
                  '${call['status']} · ${call['durationSeconds']} seconds'),
              trailing: Text(_money(
                  _listener ? call['earningPaise'] : call['grossPaise'])),
              onTap: () => _showDetails(call),
            ))
        ]);
      }, _refreshCallHistory)
    ]);
  }

  void _refreshCallHistory() {
    setState(() {
      _callHistory = _get('/calls/history');
    });
  }

  Future<void> _showDetails(Map<String, dynamic> call) async {
    await Navigator.of(context).push<bool>(MaterialPageRoute(
        builder: (_) =>
            CallDetailsPage(api: widget.api, token: widget.token, call: call)));
    if (!mounted) return;
    setState(() {
      _callHistory = null;
    });
    if (!_listener) {
      _reloadRecommended();
      _loadDirectory();
    }
  }

  void _reloadRecommended() =>
      setState(() => _recommended = _get('/platform/listeners'));

  void _loadDirectory() {
    final query = Uri(queryParameters: {
      'q': _search.text,
      'online': '$_onlineOnly',
      'sort': _sort,
      'language': _language,
      'gender': _gender,
      if (_maxPrice.isNotEmpty) 'maxPricePaise': _maxPrice,
      if (_minRating.isNotEmpty) 'minRating': _minRating,
    }).query;
    setState(() {
      _directory = _get('/platform/listeners?$query');
    });
  }

  Future<void> _refresh() async {
    final future = _get('/platform/dashboard');
    setState(() {
      _summary = future;
    });
    try {
      await future;
    } on AuthApiError {/* The screen shows the error and a retry control. */}
  }

  void _switch(int index) {
    if (_tab == index) return;
    setState(() => _tab = index);
    if (index == 0) unawaited(_refresh());
    if (!_listener && index == 1) _loadDirectory();
  }

  Future<void> _openKyc() async {
    await Navigator.of(context).push<void>(MaterialPageRoute(
        builder: (_) => KycPage(api: widget.api, token: widget.token)));
    if (mounted) await _refresh();
  }

  Future<void> _presence(bool online) async {
    setState(() => _changingPresence = true);
    try {
      await widget.api.request('PATCH', '/platform/presence',
          body: {'online': online}, token: widget.token);
      if (mounted) await _refresh();
    } on AuthApiError catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _changingPresence = false);
    }
  }

  Widget _feed(Future<Map<String, dynamic>> future,
      Widget Function(Map<String, dynamic>) ready, VoidCallback retry) {
    return FutureBuilder<Map<String, dynamic>>(
        future: future,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Padding(
                padding: EdgeInsets.all(24), child: LinearProgressIndicator());
          }
          if (snapshot.hasError || !snapshot.hasData) {
            return Column(children: [
              const SizedBox(height: 20),
              const Text('Could not load this information.'),
              TextButton(onPressed: retry, child: const Text('Retry'))
            ]);
          }
          return ready(snapshot.data!);
        });
  }

  String _money(Object? paise) {
    final amount = int.tryParse('${paise ?? 0}') ?? 0;
    return '₹${(amount / 100).toStringAsFixed(amount % 100 == 0 ? 0 : 2)}';
  }

  String get _firstName =>
      (_account['fullName'] as String? ?? 'Sukoon').trim().split(' ').first;

  Widget _page(List<Widget> children) =>
      ListView(padding: const EdgeInsets.all(20), children: children);

  Widget _highlight(
      String title, String detail, IconData icon, VoidCallback onTap) {
    final theme = Theme.of(context);
    return Card(
        color: theme.colorScheme.primary,
        clipBehavior: Clip.antiAlias,
        child: ListTile(
            onTap: onTap,
            minVerticalPadding: 20,
            title: Text(title,
                style: theme.textTheme.titleLarge
                    ?.copyWith(color: theme.colorScheme.onPrimary)),
            subtitle: Text(detail,
                style: TextStyle(color: theme.colorScheme.onPrimary)),
            trailing: Icon(icon, color: theme.colorScheme.onPrimary)));
  }

  Widget _empty(IconData icon, String title, String detail) => Card(
      child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(children: [
            Icon(icon, color: Theme.of(context).colorScheme.primary, size: 30),
            const SizedBox(height: 10),
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 5),
            Text(detail, textAlign: TextAlign.center),
          ])));

  Widget _greeting() => Row(children: [
        Expanded(
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Hello', style: Theme.of(context).textTheme.labelLarge),
            Text(_firstName, style: Theme.of(context).textTheme.headlineMedium),
          ]),
        ),
        IconButton.outlined(
          onPressed: _notifications,
          tooltip: 'Notifications',
          icon: const Icon(Icons.notifications_outlined),
        ),
      ]);

  Future<void> _addMoney() async {
    await Navigator.of(context).push<void>(MaterialPageRoute(
      builder: (_) =>
          WalletPage(api: widget.api, token: widget.token, startAdding: true),
    ));
    if (mounted) await _refresh();
  }

  Widget _walletSummary(Object? balance) {
    final colors = Theme.of(context).colorScheme;
    final dark = Color.lerp(colors.primary, Colors.black, .32)!;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        gradient: LinearGradient(colors: [colors.primary, dark]),
      ),
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 12,
          runSpacing: 8,
          children: [
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Wallet balance', style: TextStyle(color: colors.onPrimary)),
              Text(_money(balance),
                  style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.w700, color: colors.onPrimary)),
            ]),
            FilledButton.icon(
              style: FilledButton.styleFrom(
                minimumSize: const Size(48, 48),
                backgroundColor: Colors.white,
                foregroundColor: dark,
              ),
              onPressed: _addMoney,
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Add money'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _home() => _page([
        _greeting(),
        const SizedBox(height: 14),
        _feed(
            _summary,
            (data) => Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _walletSummary(data['balancePaise']),
                      const SizedBox(height: 8),
                      _highlight(
                          'Find someone to talk',
                          '${data['onlineListeners'] ?? 0} listeners available now',
                          Icons.search,
                          () => _switch(1)),
                    ]),
            _refresh),
        const SizedBox(height: 20),
        Row(children: [
          Expanded(
              child: Text('Top rated listeners',
                  style: Theme.of(context).textTheme.titleLarge)),
          TextButton(onPressed: () => _switch(1), child: const Text('See all'))
        ]),
        _feed(_recommended, (data) => _listenerCards(data, limit: 3),
            _reloadRecommended),
      ]);

  Widget _listenerCards(Map<String, dynamic> data, {int? limit}) {
    final listeners =
        (data['listeners'] as List? ?? []).cast<Map<String, dynamic>>();
    if (listeners.isEmpty) {
      return _empty(Icons.headset_mic_outlined, 'No listeners found',
          'Try a different search or change the filters.');
    }
    return Column(children: [
      for (final listener in listeners.take(limit ?? listeners.length))
        Card(
            clipBehavior: Clip.antiAlias,
            child: ListTile(
              leading: CircleAvatar(
                  child: Text((listener['fullName'] as String? ?? '?')
                      .characters
                      .first)),
              title: Text(listener['fullName'] as String? ?? 'Listener',
                  style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text((listener['languages'] as List? ?? []).join(' · ')),
                    Text(_availability(listener)),
                    if (listener['rating'] != null)
                      Text(
                          '★ ${listener['rating']} (${listener['reviewCount']})'),
                    Text('${_money(listener['pricePaise'])}/min',
                        style: const TextStyle(fontWeight: FontWeight.w700)),
                  ]),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _listenerDetails(listener),
            ))
    ]);
  }

  String _availability(Map<String, dynamic> listener) =>
      listener['busy'] == true
          ? 'In a call'
          : listener['online'] == true
              ? 'Available now'
              : 'Offline';

  void _listenerDetails(Map<String, dynamic> listener) {
    final reviews = _get('/safety/listeners/${listener['id']}/reviews');
    Navigator.of(context).push<void>(MaterialPageRoute(
        builder: (context) => Scaffold(
            appBar: AppBar(title: Text('${listener['fullName']}')),
            body: _page([
              ListTile(
                  leading: const Icon(Icons.verified_outlined),
                  title: const Text('Verified listener'),
                  subtitle: Text(_availability(listener))),
              ListTile(
                  leading: const Icon(Icons.payments_outlined),
                  title: Text('${_money(listener['pricePaise'])} per minute')),
              if (listener['rating'] != null)
                ListTile(
                    leading: const Icon(Icons.star_outline),
                    title: Text(
                        '${listener['rating']} · ${listener['reviewCount']} reviews')),
              const SizedBox(height: 12),
              Text('${listener['about'] ?? ''}'),
              const SizedBox(height: 12),
              Wrap(spacing: 8, children: [
                for (final item in [
                  ...(listener['languages'] as List? ?? []),
                  ...(listener['topics'] as List? ?? [])
                ])
                  Chip(label: Text('$item'))
              ]),
              const SizedBox(height: 12),
              FilledButton.icon(
                  onPressed: listener['online'] == true &&
                          listener['busy'] != true &&
                          _voiceEnabled
                      ? () => _dial(listener)
                      : null,
                  icon: const Icon(Icons.call_outlined),
                  label:
                      Text(_voiceEnabled ? 'Call now' : 'Calls unavailable')),
              const SizedBox(height: 18),
              Text('Reviews', style: Theme.of(context).textTheme.titleLarge),
              FutureBuilder<Map<String, dynamic>>(
                  future: reviews,
                  builder: (context, snapshot) {
                    if (snapshot.connectionState == ConnectionState.waiting) {
                      return const LinearProgressIndicator();
                    }
                    if (snapshot.hasError) {
                      return const Text('Reviews could not be loaded.');
                    }
                    final items = (snapshot.data?['reviews'] as List? ?? [])
                        .cast<Map<String, dynamic>>();
                    if (items.isEmpty) return const Text('No reviews yet.');
                    return Column(children: [
                      for (final review in items)
                        Card(
                            child: ListTile(
                          title: Text(
                              '${review['firstName']} · ★ ${review['rating']}'),
                          subtitle: Text([
                            if ('${review['text']}'.isNotEmpty) review['text'],
                            ...(review['tags'] as List? ?? [])
                          ].join(' · ')),
                        ))
                    ]);
                  }),
            ]))));
  }

  Future<void> _filters() async {
    final language = TextEditingController(text: _language);
    var gender = _gender;
    var price = _maxPrice;
    var rating = _minRating;
    try {
      final accepted = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
                  title: const Text('Discovery filters'),
                  scrollable: true,
                  content: Column(mainAxisSize: MainAxisSize.min, children: [
                    TextField(
                        controller: language,
                        decoration:
                            const InputDecoration(labelText: 'Language')),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String>(
                        initialValue: gender,
                        decoration: const InputDecoration(labelText: 'Gender'),
                        items: const [
                          DropdownMenuItem(value: '', child: Text('Any')),
                          DropdownMenuItem(
                              value: 'female', child: Text('Female')),
                          DropdownMenuItem(value: 'male', child: Text('Male')),
                          DropdownMenuItem(
                              value: 'other', child: Text('Other')),
                        ],
                        onChanged: (value) => gender = value ?? ''),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String>(
                        initialValue: price,
                        decoration:
                            const InputDecoration(labelText: 'Maximum price'),
                        items: const [
                          DropdownMenuItem(value: '', child: Text('Any')),
                          DropdownMenuItem(
                              value: '1000', child: Text('₹10/min')),
                          DropdownMenuItem(
                              value: '2500', child: Text('₹25/min')),
                          DropdownMenuItem(
                              value: '5000', child: Text('₹50/min')),
                        ],
                        onChanged: (value) => price = value ?? ''),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String>(
                        initialValue: rating,
                        decoration:
                            const InputDecoration(labelText: 'Minimum rating'),
                        items: const [
                          DropdownMenuItem(value: '', child: Text('Any')),
                          DropdownMenuItem(value: '3', child: Text('3 stars')),
                          DropdownMenuItem(value: '4', child: Text('4 stars')),
                          DropdownMenuItem(
                              value: '4.5', child: Text('4.5 stars')),
                        ],
                        onChanged: (value) => rating = value ?? ''),
                  ]),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context, false),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () => Navigator.pop(context, true),
                        child: const Text('Apply'))
                  ]));
      if (accepted != true || !mounted) return;
      _language = language.text.trim();
      _gender = gender;
      _maxPrice = price;
      _minRating = rating;
      _loadDirectory();
    } finally {
      language.dispose();
    }
  }

  Widget _discover() => _page([
        TextField(
            controller: _search,
            decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Search by name or topic'),
            onChanged: (_) {
              _debounce?.cancel();
              _debounce =
                  Timer(const Duration(milliseconds: 300), _loadDirectory);
            }),
        const SizedBox(height: 8),
        Wrap(
            spacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              ActionChip(
                  avatar: const Icon(Icons.tune, size: 18),
                  label: const Text('Filters'),
                  onPressed: _filters),
              FilterChip(
                  label: const Text('Available now'),
                  selected: _onlineOnly,
                  onSelected: (value) {
                    _onlineOnly = value;
                    _loadDirectory();
                  }),
              TextButton(
                  onPressed: () {
                    _search.clear();
                    _language = _gender = _maxPrice = _minRating = _sort = '';
                    _onlineOnly = false;
                    _loadDirectory();
                  },
                  child: const Text('Reset')),
            ]),
        const SizedBox(height: 8),
        DropdownButtonFormField<String>(
            key: ValueKey(_sort),
            initialValue: _sort,
            decoration: const InputDecoration(labelText: 'Sort'),
            items: const [
              DropdownMenuItem(value: '', child: Text('Top rated')),
              DropdownMenuItem(
                  value: 'available', child: Text('Available first')),
              DropdownMenuItem(
                  value: 'experience', child: Text('Most reviewed')),
              DropdownMenuItem(value: 'low', child: Text('Price: low to high')),
              DropdownMenuItem(
                  value: 'high', child: Text('Price: high to low')),
            ],
            onChanged: (value) {
              _sort = value ?? '';
              _loadDirectory();
            }),
        const SizedBox(height: 12),
        _feed(_directory, _listenerCards, _loadDirectory),
      ]);

  Widget _listenerHome() => _page([
        _greeting(),
        const SizedBox(height: 14),
        _feed(_summary, (data) {
          final active = data['status'] == 'active';
          final online = data['online'] == true;
          return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (active)
                  Card(
                      child: SwitchListTile(
                          title: Text(online
                              ? 'You’re online'
                              : 'You’re currently offline'),
                          subtitle: Text(online
                              ? 'Visible in Available now'
                              : 'Go online to appear in Available now'),
                          value: online,
                          onChanged: _changingPresence ? null : _presence))
                else
                  Card(
                      child: ListTile(
                          leading: const Icon(Icons.lock_outline),
                          title: const Text(
                              'Identity and bank verification required.'),
                          subtitle: const Text('View KYC status'),
                          onTap: _openKyc)),
                const SizedBox(height: 12),
                Card(
                    child: ListTile(
                        leading: const Icon(Icons.payments_outlined),
                        title: Text(_money(data['availablePaise'])),
                        subtitle: const Text('Available earnings'),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: () => _switch(2))),
                Row(children: [
                  Expanded(
                      child: Card(
                          child: ListTile(
                              title: Text('${_money(data['pricePaise'])}/min'),
                              subtitle: const Text('Your rate')))),
                  Expanded(
                      child: Card(
                          child: ListTile(
                              title: Text(
                                  '${((data['commissionRateBps'] as num? ?? 0) / 100)}%'),
                              subtitle: const Text('Commission'))))
                ]),
              ]);
        }, _refresh),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(
              child: Text('Recent calls',
                  style: Theme.of(context).textTheme.titleLarge)),
          TextButton(onPressed: () => _switch(1), child: const Text('See all'))
        ]),
        if (_voiceEnabled)
          _feed(_callHistory ??= _get('/calls/history'), (data) {
            final calls = (data['calls'] as List? ?? [])
                .cast<Map<String, dynamic>>()
                .take(3);
            if (calls.isEmpty) {
              return _empty(Icons.history, 'No recent calls',
                  'Completed calls will appear here.');
            }
            return Column(children: [
              for (final call in calls)
                Card(
                    child: ListTile(
                        leading: const Icon(Icons.call_outlined),
                        title: Text('${call['peerName'] ?? 'Sukoon'}'),
                        subtitle: Text('${call['status']}'),
                        trailing: Text(_money(call['earningPaise'])),
                        onTap: () => _showDetails(call))),
            ]);
          }, _refreshCallHistory),
      ]);

  Future<void> _editName() async {
    final input = TextEditingController(text: _account['fullName'] as String?);
    try {
      final name = await showDialog<String>(
          context: context,
          builder: (context) => AlertDialog(
                  title: const Text('Personal information'),
                  content: TextField(
                      controller: input,
                      decoration:
                          const InputDecoration(labelText: 'Full name')),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () => Navigator.pop(context, input.text),
                        child: const Text('Save'))
                  ]));
      if (name == null || !mounted) return;
      try {
        final profile = await widget.api.request('PATCH', '/platform/profile',
            body: {'fullName': name}, token: widget.token);
        if (mounted) setState(() => _account = {..._account, ...profile});
      } on AuthApiError catch (error) {
        if (mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(error.message)));
        }
      }
    } finally {
      input.dispose();
    }
  }

  void _notifications() {
    Navigator.of(context).push<void>(MaterialPageRoute(
        builder: (_) => _Notifications(
            api: widget.api,
            token: widget.token,
            open: (kind) {
              if (kind == 'verification') unawaited(_openKyc());
              if (kind == 'payment' && !_listener) _switch(3);
              if (kind == 'withdrawal' && _listener) _switch(2);
              if (kind == 'call' || kind == 'review') {
                _switch(_listener ? 1 : 2);
              }
            })));
  }

  void _openGuidelines() {
    Navigator.of(context).push<void>(MaterialPageRoute(
        builder: (_) =>
            GuidelinesPage(load: () => _get('/platform/guidelines'))));
  }

  Future<void> _editPrice() async {
    try {
      final summary = await _summary;
      if (!mounted) return;
      final current = (summary['pricePaise'] as int) ~/ 100;
      final ceiling = summary['priceCeiling'] as int;
      final price = await showDialog<int>(
        context: context,
        builder: (_) =>
            _ListenerPriceDialog(current: current, ceiling: ceiling),
      );
      if (price == null || !mounted || price == current) return;
      await widget.api.request('PATCH', '/platform/listener-price',
          token: widget.token, body: {'pricePerMinute': price});
      if (!mounted) return;
      await _refresh();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Price saved for new calls.')));
      }
    } on AuthApiError catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    }
  }

  Widget _profile() => _page([
        Center(
            child: CircleAvatar(
                radius: 34, child: Text(_firstName.characters.first))),
        const SizedBox(height: 10),
        Center(
            child: Text('${_account['fullName']}',
                style: Theme.of(context).textTheme.titleLarge)),
        Center(child: Text('${_account['email']}')),
        const SizedBox(height: 12),
        Card(
            child: Column(children: [
          ListTile(
              leading: const Icon(Icons.person_outline),
              title: const Text('Personal information'),
              trailing: const Icon(Icons.chevron_right),
              onTap: _editName),
          if (!_listener)
            ListTile(
                leading: const Icon(Icons.account_balance_wallet_outlined),
                title: const Text('Wallet'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => _switch(3)),
          ListTile(
              leading: const Icon(Icons.history),
              title: const Text('Call history'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _switch(_listener ? 1 : 2)),
          if (_listener)
            ListTile(
                leading: const Icon(Icons.verified_user_outlined),
                title: const Text('Identity and bank verification'),
                onTap: _openKyc),
          if (_listener)
            ListTile(
                leading: const Icon(Icons.payments_outlined),
                title: const Text('Pricing'),
                trailing: const Icon(Icons.chevron_right),
                onTap: _editPrice),
          ListTile(
              leading: const Icon(Icons.notifications_outlined),
              title: const Text('Notifications'),
              onTap: _notifications),
          ListTile(
              leading: const Icon(Icons.shield_outlined),
              title: const Text('Safety & guidelines'),
              onTap: _openGuidelines),
        ])),
        const SizedBox(height: 12),
        OutlinedButton(
            onPressed: widget.onLogout, child: const Text('Log out')),
      ]);

  @override
  Widget build(BuildContext context) {
    final labels = _listener
        ? ['Dashboard', 'History', 'Payments', 'Profile']
        : ['Home', 'Discover', 'Calls', 'Wallet', 'Profile'];
    final icons = _listener
        ? [
            Icons.dashboard_outlined,
            Icons.history,
            Icons.payments_outlined,
            Icons.person_outline
          ]
        : [
            Icons.home_outlined,
            Icons.explore_outlined,
            Icons.call_outlined,
            Icons.account_balance_wallet_outlined,
            Icons.person_outline
          ];
    final wallet = !_listener && _tab == 3;
    final body = _listener
        ? switch (_tab) {
            0 => _listenerHome(),
            1 => _history(),
            2 => ListenerPaymentsPage(
                api: widget.api,
                token: widget.token,
                openVerification: _openKyc),
            _ => _profile(),
          }
        : switch (_tab) {
            0 => _home(),
            1 => _discover(),
            2 => _history(),
            3 => WalletPage(api: widget.api, token: widget.token),
            _ => _profile(),
          };
    return Scaffold(
      appBar: wallet || _tab == 0
          ? null
          : AppBar(title: Text(labels[_tab]), actions: [
              IconButton(
                  onPressed: _notifications,
                  tooltip: 'Notifications',
                  icon: const Icon(Icons.notifications_outlined)),
            ]),
      body: SafeArea(
          child: Column(children: [
        if (widget.authError != null)
          Text(widget.authError!,
              style: TextStyle(color: Theme.of(context).colorScheme.error)),
        if (_incoming case final call?)
          Card(
              child: ListTile(
                  leading: const Icon(Icons.call_outlined),
                  title: Text(
                      call['status'] == 'ringing' && call['outgoing'] != true
                          ? 'Incoming call'
                          : 'Open call'),
                  subtitle: Text('${call['peerName'] ?? 'Sukoon'}'),
                  onTap: () => _showCall(call))),
        Expanded(
            child: Center(
                child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 560),
                    child: _tab == 0
                        ? RefreshIndicator(
                            onRefresh: () async {
                              if (!_listener) _reloadRecommended();
                              await _refresh();
                            },
                            child: body)
                        : body))),
      ])),
      bottomNavigationBar: NavigationBar(
          selectedIndex: _tab,
          onDestinationSelected: _switch,
          destinations: [
            for (var index = 0; index < labels.length; index++)
              NavigationDestination(
                  icon: Icon(icons[index]), label: labels[index])
          ]),
    );
  }
}

class _ListenerPriceDialog extends StatefulWidget {
  const _ListenerPriceDialog({required this.current, required this.ceiling});
  final int current;
  final int ceiling;

  @override
  State<_ListenerPriceDialog> createState() => _ListenerPriceDialogState();
}

class _ListenerPriceDialogState extends State<_ListenerPriceDialog> {
  late int? _price = widget.current;

  @override
  Widget build(BuildContext context) {
    final price = _price;
    return AlertDialog(
      title: const Text('Pricing'),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        TextFormField(
          initialValue: '${widget.current}',
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(
              labelText: 'Price per minute', prefixText: '₹'),
          onChanged: (value) =>
              setState(() => _price = int.tryParse(value.trim())),
        ),
        Text(
            'Enter ₹5 to ₹${widget.ceiling}. Your price applies to new calls.'),
      ]),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel')),
        FilledButton(
          onPressed: price != null && price >= 5 && price <= widget.ceiling
              ? () => Navigator.pop(context, price)
              : null,
          child: const Text('Save'),
        ),
      ],
    );
  }
}

class _Notifications extends StatefulWidget {
  const _Notifications(
      {required this.api, required this.token, required this.open});
  final PrdAuthApi api;
  final String token;
  final void Function(String) open;
  @override
  State<_Notifications> createState() => _NotificationsState();
}

class _NotificationsState extends State<_Notifications> {
  late Future<Map<String, dynamic>> _items = _load();
  bool _opening = false;

  Future<Map<String, dynamic>> _load() =>
      widget.api.request('GET', '/platform/notifications', token: widget.token);

  Future<void> _refresh() async {
    final request = _load();
    setState(() => _items = request);
    try {
      await request;
    } on AuthApiError {
      // FutureBuilder displays the error and retry action.
    }
  }

  IconData _icon(String kind) => switch (kind) {
        'call' => Icons.phone_outlined,
        'payment' => Icons.account_balance_wallet_outlined,
        'verification' => Icons.verified_user_outlined,
        'withdrawal' => Icons.account_balance_outlined,
        'review' => Icons.star_outline,
        'moderation' => Icons.shield_outlined,
        _ => Icons.notifications_outlined,
      };

  Future<void> _open(Map<String, dynamic> item) async {
    final kind = '${item['kind']}';
    setState(() => _opening = true);
    try {
      if (item['read'] != true) {
        await widget.api.request(
            'PATCH', '/platform/notifications/${item['id']}',
            token: widget.token);
      }
      if (!mounted) return;
      if (kind == 'moderation') {
        await _refresh();
        return;
      }
      Navigator.pop(context);
      widget.open(kind);
    } on AuthApiError catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Notifications')),
      body: FutureBuilder<Map<String, dynamic>>(
        future: _items,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError) {
            return Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Text('Notifications could not be loaded.'),
              TextButton(onPressed: _refresh, child: const Text('Retry')),
            ]));
          }
          final items = (snapshot.data?['notifications'] as List? ?? [])
              .cast<Map<String, dynamic>>();
          final localizations = MaterialLocalizations.of(context);
          return RefreshIndicator(
            onRefresh: _refresh,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [
                if (items.isEmpty)
                  const Center(child: Text('No notifications yet')),
                for (final item in items)
                  Card(
                    child: ListTile(
                      leading:
                          CircleAvatar(child: Icon(_icon('${item['kind']}'))),
                      title: Text('${item['message']}'),
                      subtitle: Text([
                        if (item['read'] != true) 'Unread',
                        if (DateTime.tryParse('${item['createdAt']}')
                            case final date?)
                          localizations.formatShortDate(date.toLocal()),
                      ].join(' · ')),
                      onTap: _opening ? null : () => _open(item),
                    ),
                  ),
              ],
            ),
          );
        },
      ));
}

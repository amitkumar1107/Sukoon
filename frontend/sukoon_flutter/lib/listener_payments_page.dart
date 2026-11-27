import 'package:flutter/material.dart';

import 'prd_auth_api.dart';
import 'request_id.dart';

class ListenerPaymentsPage extends StatefulWidget {
  const ListenerPaymentsPage(
      {super.key,
      required this.api,
      required this.token,
      required this.openVerification});
  final PrdAuthApi api;
  final String token;
  final VoidCallback openVerification;

  @override
  State<ListenerPaymentsPage> createState() => _ListenerPaymentsPageState();
}

class _ListenerPaymentsPageState extends State<ListenerPaymentsPage> {
  late Future<Map<String, dynamic>> _payments = _fetch();
  bool _showWithdrawals = false;

  Future<Map<String, dynamic>> _fetch() =>
      widget.api.request('GET', '/withdrawals', token: widget.token);

  Future<void> _refresh() async {
    setState(() {
      _payments = _fetch();
    });
    await _payments.then<void>((_) {}, onError: (Object _) {});
  }

  Future<void> _withdraw(Map<String, dynamic> data) async {
    final submitted = await Navigator.push<bool>(
        context,
        MaterialPageRoute(
          builder: (_) =>
              _WithdrawPage(api: widget.api, token: widget.token, data: data),
        ));
    if (!mounted) return;
    if (submitted == true) setState(() => _showWithdrawals = true);
    await _refresh();
  }

  void _showEarning(Map<String, dynamic> call) {
    final duration = _paise(call['durationSeconds']);
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.all(20),
            children: [
              Text(call['seekerName'] as String? ?? 'Completed call',
                  style: Theme.of(context).textTheme.titleLarge),
              Text(_date(context, call['endedAt'])),
              for (final (label, value) in [
                ('Duration', '${duration ~/ 60} min ${duration % 60} sec'),
                ('Gross amount', _money(_paise(call['grossPaise']))),
                (
                  'Commission (${_paise(call['commissionBps']) / 100}%)',
                  _money(_paise(call['commissionPaise']))
                ),
                ('Your earnings', _money(_paise(call['earningPaise']))),
              ])
                ListTile(title: Text(label), trailing: Text(value)),
            ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => FutureBuilder(
        future: _payments,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          final data = snapshot.data;
          if (data == null) {
            final error = snapshot.error;
            return Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text(error is AuthApiError
                  ? error.message
                  : 'Payments could not be loaded.'),
              TextButton(onPressed: _refresh, child: const Text('Retry')),
            ]));
          }
          final available = _paise(data['availablePaise']);
          final minimum = _paise(data['minimumPaise']);
          final verified = data['bank'] != null;
          final entries =
              (data[_showWithdrawals ? 'withdrawals' : 'calls'] as List)
                  .cast<Map<String, dynamic>>();
          return RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(20),
                children: [
                  Card(
                      child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const Text('Available earnings'),
                              Text(_money(available),
                                  style: Theme.of(context)
                                      .textTheme
                                      .headlineMedium),
                              FilledButton(
                                onPressed: data['active'] == true &&
                                        verified &&
                                        available >= minimum
                                    ? () => _withdraw(data)
                                    : null,
                                child: const Text('Withdraw'),
                              ),
                              if (!verified)
                                TextButton(
                                    onPressed: widget.openVerification,
                                    child: const Text('Verify bank details')),
                              if (available < minimum)
                                Text('Minimum withdrawal ${_money(minimum)}'),
                            ],
                          ))),
                  Card(
                      child: Column(children: [
                    for (final (label, field) in [
                      ('Today', 'todayPaise'),
                      ('This week', 'weekPaise'),
                      ('This month', 'monthPaise')
                    ])
                      ListTile(
                          title: Text(label),
                          trailing: Text(_money(_paise(data[field])))),
                  ])),
                  const SizedBox(height: 16),
                  SegmentedButton<bool>(
                    segments: const [
                      ButtonSegment(value: false, label: Text('Call earnings')),
                      ButtonSegment(value: true, label: Text('Withdrawals')),
                    ],
                    selected: {_showWithdrawals},
                    onSelectionChanged: (items) =>
                        setState(() => _showWithdrawals = items.single),
                  ),
                  if (entries.isEmpty)
                    ListTile(
                        title: Text(_showWithdrawals
                            ? 'No withdrawals yet'
                            : 'No paid calls yet')),
                  for (final item in entries)
                    ListTile(
                      leading: Icon(_showWithdrawals
                          ? Icons.account_balance_outlined
                          : Icons.call_outlined),
                      title: Text(_showWithdrawals
                          ? 'Bank account •••• ${item['bankLastFour']}'
                          : item['seekerName'] as String? ?? 'Completed call'),
                      onTap: _showWithdrawals ? null : () => _showEarning(item),
                      subtitle: Text([
                        _date(context,
                            item[_showWithdrawals ? 'createdAt' : 'endedAt']),
                        if (_showWithdrawals) _status(item['status']),
                        if (item['rejectionReason'] case final String reason)
                          reason,
                        if (item['bankReference'] case final String reference)
                          'Reference $reference',
                      ].join(' · ')),
                      trailing: Text(_money(_paise(item[
                          _showWithdrawals ? 'amountPaise' : 'earningPaise']))),
                    ),
                ],
              ));
        },
      );
}

class _WithdrawPage extends StatefulWidget {
  const _WithdrawPage(
      {required this.api, required this.token, required this.data});
  final PrdAuthApi api;
  final String token;
  final Map<String, dynamic> data;

  @override
  State<_WithdrawPage> createState() => _WithdrawPageState();
}

class _WithdrawPageState extends State<_WithdrawPage> {
  late final _input = TextEditingController(
      text: _decimal(_paise(widget.data['availablePaise'])));
  Map<String, Object?>? _request;
  bool _busy = false;
  bool _submitted = false;
  String? _error;

  int get _amount {
    final match =
        RegExp(r'^(\d{1,10})(?:\.(\d{1,2}))?$').firstMatch(_input.text.trim());
    if (match == null) return 0;
    return int.parse(match[1]!) * 100 +
        int.parse((match[2] ?? '').padRight(2, '0'));
  }

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.request('POST', '/withdrawals',
          token: widget.token, body: _request!);
      if (mounted) setState(() => _submitted = true);
    } on AuthApiError catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final available = _paise(widget.data['availablePaise']);
    final minimum = _paise(widget.data['minimumPaise']);
    final bank = widget.data['bank'] as Map<String, dynamic>;
    final amount = _amount;
    final fee = (amount * _paise(widget.data['feeBps']) + 5000) ~/ 10000;
    final reviewing = _request != null;
    return Scaffold(
      appBar: AppBar(
          title: Text(_submitted
              ? 'Withdrawal requested'
              : reviewing
                  ? 'Confirm withdrawal'
                  : 'Withdraw earnings')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (_submitted) ...[
          const Icon(Icons.check_circle_outline, size: 56),
          const ListTile(
              title: Text('Pending'),
              subtitle: Text(
                  'You’ll receive a notification when your request is reviewed.')),
          FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Back to payments')),
        ] else ...[
          Text('Bank account •••• ${bank['bankLastFour']}',
              style: Theme.of(context).textTheme.titleMedium),
          if (!reviewing) ...[
            Text('Available ${_money(available)} · Minimum ${_money(minimum)}'),
            const SizedBox(height: 12),
            TextField(
              controller: _input,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(
                  labelText: 'Withdrawal amount', prefixText: '₹'),
              onChanged: (_) => setState(() {}),
            ),
            Wrap(spacing: 8, children: [
              for (final (label, value) in [
                ('₹1,000', 100000),
                ('₹2,500', 250000),
                ('₹5,000', 500000),
                ('Max', available)
              ])
                ActionChip(
                    label: Text(label),
                    onPressed: value >= minimum && value <= available
                        ? () => setState(() => _input.text = _decimal(value))
                        : null),
            ]),
          ],
          ListTile(
              title: const Text('Requested amount'),
              trailing: Text(_money(amount))),
          ListTile(
              title: const Text('Platform fee'), trailing: Text(_money(fee))),
          ListTile(
              title: const Text('You will receive'),
              trailing: Text(_money(amount - fee))),
          if (_error != null)
            Text(_error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
          if (reviewing)
            FilledButton(
                onPressed: _busy ? null : _submit,
                child: Text(_busy ? 'Submitting…' : 'Confirm withdrawal'))
          else
            FilledButton(
              onPressed: amount >= minimum && amount <= available
                  ? () => setState(() => _request = {
                        'requestId': newRequestId(),
                        'amountPaise': amount,
                        'feePaise': fee,
                        'bankRevision': bank['bankRevision'],
                      })
                  : null,
              child: const Text('Review withdrawal'),
            ),
        ],
      ]),
    );
  }
}

int _paise(Object? value) => int.tryParse('$value') ?? 0;
String _decimal(int paise) =>
    '${paise ~/ 100}.${(paise % 100).toString().padLeft(2, '0')}';
String _money(int paise) => '₹${_decimal(paise)}';

String _status(Object? value) => switch (value) {
      'processing' => 'Processing',
      'completed' => 'Processed',
      'rejected' => 'Rejected',
      _ => 'Pending',
    };

String _date(BuildContext context, Object? value) {
  final date = DateTime.tryParse('$value')?.toLocal();
  return date == null
      ? ''
      : MaterialLocalizations.of(context).formatShortDate(date);
}

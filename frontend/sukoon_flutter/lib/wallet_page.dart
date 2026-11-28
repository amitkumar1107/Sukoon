import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';

import 'prd_auth_api.dart';
import 'request_id.dart';

class WalletPage extends StatefulWidget {
  const WalletPage(
      {super.key,
      required this.api,
      required this.token,
      this.checkout,
      this.startAdding = false});

  final PrdAuthApi api;
  final String token;
  final bool startAdding;
  final Future<Map<String, String>> Function(Map<String, dynamic> order)?
      checkout;

  @override
  State<WalletPage> createState() => _WalletPageState();
}

class _WalletPageState extends State<WalletPage> {
  final _amount = TextEditingController();
  Map<String, dynamic>? _wallet;
  Map<String, Object?>? _confirmation;
  bool _busy = false;
  late bool _adding = widget.startAdding;
  String? _error;
  String? _notice;
  String? _requestId;
  String _method = 'upi';

  @override
  void initState() {
    super.initState();
    unawaited(_run(_load));
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } on AuthApiError catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _load() async {
    final data =
        await widget.api.request('GET', '/wallet', token: widget.token);
    if (mounted) setState(() => _wallet = data);
  }

  Future<void> _loadMore() async {
    final previous = _wallet!;
    final page = (previous['page'] as int? ?? 1) + 1;
    final data = await widget.api
        .request('GET', '/wallet?page=$page', token: widget.token);
    if (!mounted) return;
    setState(() => _wallet = {
          ...data,
          'transactions': [
            ...previous['transactions'] as List<dynamic>,
            ...data['transactions'] as List<dynamic>,
          ]
        });
  }

  String _format(Object? raw) {
    final amount = BigInt.tryParse(raw.toString()) ?? BigInt.zero;
    final paise = amount.abs();
    final hundred = BigInt.from(100);
    return '${amount.isNegative ? '−' : ''}₹${paise ~/ hundred}.${(paise % hundred).toString().padLeft(2, '0')}';
  }

  int? get _paise {
    final match =
        RegExp(r'^(\d{1,10})(?:\.(\d{1,2}))?$').firstMatch(_amount.text.trim());
    if (match == null) return null;
    final value = int.parse(match[1]!) * 100 +
        int.parse((match[2] ?? '').padRight(2, '0'));
    return value >= 5000 ? value : null;
  }

  bool get _canCheckout =>
      widget.checkout != null ||
      (!kIsWeb &&
          [TargetPlatform.android, TargetPlatform.iOS]
              .contains(defaultTargetPlatform));

  Future<Map<String, String>> _nativeCheckout(
      Map<String, dynamic> order) async {
    final razorpay = Razorpay();
    final outcome = Completer<Map<String, String>>();
    razorpay.on(Razorpay.EVENT_PAYMENT_SUCCESS,
        (PaymentSuccessResponse response) {
      if (outcome.isCompleted) return;
      final paymentId = response.paymentId;
      final signature = response.signature;
      if (paymentId == null ||
          signature == null ||
          response.orderId != order['orderId']) {
        outcome.completeError(const AuthApiError(
            'Checkout returned incomplete payment details. Refresh your wallet to check the status.'));
      } else {
        outcome.complete({'paymentId': paymentId, 'signature': signature});
      }
    });
    razorpay.on(Razorpay.EVENT_PAYMENT_ERROR,
        (PaymentFailureResponse response) {
      if (outcome.isCompleted) return;
      final message = response.code == Razorpay.PAYMENT_CANCELLED
          ? 'Checkout was cancelled.'
          : 'Checkout could not confirm the payment. Refresh your wallet before trying again.';
      outcome.completeError(AuthApiError(message));
    });
    try {
      razorpay.open({
        'key': order['keyId'],
        'order_id': order['orderId'],
        'amount': order['amountPaise'],
        'currency': order['currency'],
        'name': 'Sukoon',
        'description': 'Wallet top-up',
        'config': {
          'display': {
            'blocks': {
              'selected': {
                'name': _methodLabel,
                'instruments': [
                  {'method': order['method']}
                ]
              }
            },
            'sequence': ['block.selected'],
            'preferences': {'show_default_blocks': false},
          },
        },
      });
      return await outcome.future.timeout(const Duration(minutes: 10));
    } on TimeoutException {
      throw const AuthApiError(
          'Checkout timed out. Refresh your wallet to check the payment status.');
    } finally {
      razorpay.clear();
    }
  }

  Future<void> _pay() async {
    final paise = _paise;
    if (paise == null || _busy || !_canCheckout) return;
    final approved = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              title: Text('Pay ${_format(paise)}?'),
              content: Text(
                  'Payment method: $_methodLabel\nTotal charged: ${_format(paise)}\nAdded to wallet: ${_format(paise)}'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: Text('Pay ${_format(paise)}')),
              ],
            ));
    if (!mounted || approved != true) return;
    await _run(() async {
      _notice = null;
      final order = await widget.api.request('POST', '/wallet/topup/initiate',
          token: widget.token,
          body: {
            'requestId': _requestId ??= newRequestId(),
            'amountPaise': paise,
            'method': _method,
          });
      final proof = await (widget.checkout ?? _nativeCheckout)(order);
      if (!mounted) return;
      setState(() => _confirmation = {'topupId': order['topupId'], ...proof});
      await _confirmPayment();
    });
  }

  Future<void> _confirmPayment() async {
    final result = await widget.api.request('POST', '/wallet/topup/confirm',
        token: widget.token, body: _confirmation);
    if (!mounted) return;
    setState(() {
      _confirmation = null;
      _requestId = null;
      _adding = false;
      _amount.clear();
      _notice = '${_format(result['amountPaise'])} was added to your wallet.';
      _wallet = {...?_wallet, 'balancePaise': result['balancePaise']};
    });
    await _load();
  }

  String get _methodLabel => const {
        'upi': 'UPI',
        'card': 'Card',
        'netbanking': 'Net banking'
      }[_method]!;

  String _transactionDetails(Map<String, dynamic> item) {
    final status = item['status'] == 'pending' ? 'Pending' : 'Successful';
    final date =
        DateTime.tryParse(item['createdAt']?.toString() ?? '')?.toLocal();
    return date == null
        ? status
        : '$status · ${MaterialLocalizations.of(context).formatMediumDate(date)}';
  }

  @override
  Widget build(BuildContext context) {
    final transactions = (_wallet?['transactions'] as List<dynamic>?) ?? [];
    return Scaffold(
      appBar: AppBar(title: Text(_adding ? 'Add money' : 'Wallet'), actions: [
        IconButton(
            tooltip: 'Refresh wallet',
            onPressed: _busy ? null : () => _run(_load),
            icon: const Icon(Icons.refresh)),
      ]),
      body: SafeArea(
          child: Center(
              child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 460),
                  child: ListView(
                    padding: const EdgeInsets.all(24),
                    children: [
                      if (_busy) const LinearProgressIndicator(),
                      if (_error != null)
                        Text(_error!,
                            style: TextStyle(
                                color: Theme.of(context).colorScheme.error)),
                      if (_notice != null) Text(_notice!),
                      if (_confirmation != null) ...[
                        const Text('Payment confirmation is pending.'),
                        FilledButton(
                            onPressed:
                                _busy ? null : () => _run(_confirmPayment),
                            child: const Text('Check payment')),
                      ] else if (_adding) ...[
                        Wrap(spacing: 8, children: [
                          for (final rupees in [100, 200, 500, 1000, 2000])
                            ChoiceChip(
                                label: Text('₹$rupees'),
                                selected: _paise == rupees * 100,
                                onSelected: _busy
                                    ? null
                                    : (_) => setState(() {
                                          _amount.text = '$rupees';
                                          _requestId = null;
                                        }))
                        ]),
                        const SizedBox(height: 12),
                        TextField(
                            controller: _amount,
                            enabled: !_busy,
                            keyboardType: const TextInputType.numberWithOptions(
                                decimal: true),
                            decoration: const InputDecoration(
                                labelText: 'Amount',
                                prefixText: '₹',
                                helperText: 'Minimum ₹50'),
                            onChanged: (_) =>
                                setState(() => _requestId = null)),
                        const SizedBox(height: 12),
                        DropdownButtonFormField<String>(
                            initialValue: _method,
                            decoration: const InputDecoration(
                                labelText: 'Payment method'),
                            items: const [
                              DropdownMenuItem(
                                  value: 'upi', child: Text('UPI')),
                              DropdownMenuItem(
                                  value: 'card', child: Text('Card')),
                              DropdownMenuItem(
                                  value: 'netbanking',
                                  child: Text('Net banking'))
                            ],
                            onChanged: _busy
                                ? null
                                : (value) => setState(() {
                                      _method = value ?? _method;
                                      _requestId = null;
                                    })),
                        const SizedBox(height: 12),
                        if (!_canCheckout)
                          const Text(
                              'Checkout is available in the Android and iOS apps.'),
                        FilledButton(
                            onPressed: _busy || !_canCheckout || _paise == null
                                ? null
                                : _pay,
                            child: Text(_paise == null
                                ? 'Pay'
                                : 'Pay ${_format(_paise)}')),
                        OutlinedButton(
                            onPressed: _busy
                                ? null
                                : () => setState(() {
                                      _adding = false;
                                      _error = null;
                                    }),
                            child: const Text('View wallet')),
                      ] else if (_wallet != null) ...[
                        const Text('Current balance'),
                        Text(_format(_wallet!['balancePaise']),
                            style: Theme.of(context).textTheme.headlineLarge),
                        const SizedBox(height: 16),
                        FilledButton(
                            onPressed: _busy
                                ? null
                                : () => setState(() {
                                      _adding = true;
                                      _notice = null;
                                    }),
                            child: const Text('Add money')),
                        const SizedBox(height: 16),
                        if (transactions.isEmpty)
                          const ListTile(
                              leading:
                                  Icon(Icons.account_balance_wallet_outlined),
                              title: Text('Your wallet is empty')),
                        for (final item
                            in transactions.cast<Map<String, dynamic>>())
                          ListTile(
                            title: Text(switch (item['kind']) {
                              'topup' => 'Wallet top-up',
                              'admin_credit' => 'Admin credit',
                              'call_charge' => 'Call charge',
                              _ => 'Refund'
                            }),
                            subtitle: Text(_transactionDetails(item)),
                            trailing: Text(_format(item['amountPaise'])),
                          ),
                        if (_wallet?['hasMore'] == true)
                          OutlinedButton(
                              onPressed: _busy ? null : () => _run(_loadMore),
                              child: const Text('Load more')),
                      ] else if (!_busy)
                        FilledButton(
                            onPressed: () => _run(_load),
                            child: const Text('Retry')),
                    ],
                  )))),
    );
  }
}

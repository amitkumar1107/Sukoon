import 'package:flutter/material.dart';

import 'prd_auth_api.dart';

String callMoney(Object? value) =>
    '₹${((int.tryParse('$value') ?? 0) / 100).toStringAsFixed(2)}';

class CallDetailsPage extends StatefulWidget {
  const CallDetailsPage(
      {super.key, required this.api, required this.token, required this.call});

  final PrdAuthApi api;
  final String token;
  final Map<String, dynamic> call;

  @override
  State<CallDetailsPage> createState() => _CallDetailsPageState();
}

class _CallDetailsPageState extends State<CallDetailsPage> {
  late bool _reviewed = widget.call['reviewed'] == true;
  late bool _reported = widget.call['reported'] == true;

  Future<void> _feedback(bool review) async {
    final result = await Navigator.push<String>(
        context,
        MaterialPageRoute(
            builder: (_) => _FeedbackPage(
                  api: widget.api,
                  token: widget.token,
                  call: {...widget.call, 'reported': _reported},
                  review: review,
                )));
    if (!mounted || result == null) return;
    if (result == 'blocked') {
      Navigator.pop(context, true);
      return;
    }
    setState(() {
      if (review) {
        _reviewed = true;
      } else {
        _reported = true;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final call = widget.call;
    final outgoing = call['outgoing'] == true;
    final timestamp = DateTime.tryParse('${call['startedAt']}')?.toLocal();
    final loc = MaterialLocalizations.of(context);
    final total = call['durationSeconds'] as int? ?? 0;
    final name = call['peerName'] as String? ?? 'Sukoon';
    return Scaffold(
        appBar: AppBar(title: const Text('Call details')),
        body: SafeArea(
            child: Center(
                child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 520),
          child: ListView(padding: const EdgeInsets.all(22), children: [
            Card(
                child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(children: [
                      const CircleAvatar(
                          radius: 33,
                          child: Icon(Icons.person_outline, size: 30)),
                      const SizedBox(height: 10),
                      Text(name, style: Theme.of(context).textTheme.titleLarge),
                      Chip(label: Text('${call['status']}')),
                    ]))),
            const SizedBox(height: 12),
            Card(
                child: Column(children: [
              if (timestamp != null)
                _detail('Date & time',
                    '${loc.formatMediumDate(timestamp)} · ${loc.formatTimeOfDay(TimeOfDay.fromDateTime(timestamp))}'),
              _detail('Duration', '${total ~/ 60} min ${total % 60} sec'),
              _detail('Rate', '${callMoney(call['ratePaise'])}/min'),
              _detail(
                  outgoing ? 'Amount charged' : 'Earnings',
                  callMoney(
                      outgoing ? call['grossPaise'] : call['earningPaise'])),
              if (outgoing && call['transactionId'] != null)
                _detail('Transaction ID', '${call['transactionId']}'),
              _detail(
                  'Recording',
                  call['recordingSaved'] == true
                      ? 'Stored privately'
                      : call['recordingConsented'] == true
                          ? 'Consent given'
                          : 'None'),
            ])),
            const SizedBox(height: 14),
            if (outgoing && call['status'] == 'completed')
              FilledButton.icon(
                  onPressed: _reviewed ? null : () => _feedback(true),
                  icon: const Icon(Icons.star_outline),
                  label:
                      Text(_reviewed ? 'Review submitted' : 'Rate listener')),
            if (call['canReport'] == true)
              OutlinedButton.icon(
                  onPressed: () => _feedback(false),
                  icon: const Icon(Icons.flag_outlined),
                  label: Text(_reported
                      ? 'Report submitted · Block options'
                      : 'Report')),
          ]),
        ))));
  }

  Widget _detail(String label, String value) =>
      ListTile(dense: true, title: Text(label), trailing: Text(value));
}

class _FeedbackPage extends StatefulWidget {
  const _FeedbackPage(
      {required this.api,
      required this.token,
      required this.call,
      required this.review});
  final PrdAuthApi api;
  final String token;
  final Map<String, dynamic> call;
  final bool review;

  @override
  State<_FeedbackPage> createState() => _FeedbackPageState();
}

class _FeedbackPageState extends State<_FeedbackPage> {
  static const tags = [
    'Friendly',
    'Good listener',
    'Respectful',
    'Good communication',
    'Helpful'
  ];
  static const reasons = {
    'harassment': 'Harassment',
    'abuse': 'Abuse',
    'inappropriate': 'Sexual or inappropriate content',
    'fraud': 'Fraud',
    'impersonation': 'Impersonation',
    'unsafe': 'Unsafe behaviour',
    'other': 'Other',
  };
  final _selected = <String>{};
  final _details = TextEditingController();
  String? _reason;
  String? _error;
  int _stars = 0;
  bool _busy = false;

  @override
  void dispose() {
    _details.dispose();
    super.dispose();
  }

  bool get _valid => widget.review
      ? _stars > 0
      : widget.call['reported'] != true &&
          _reason != null &&
          (_reason != 'other' || _details.text.trim().isNotEmpty);
  String get _name => widget.call['peerName'] as String? ?? 'this person';

  Future<void> _send(String action, Map<String, Object?> data) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.request(
          'POST', '/safety/calls/${widget.call['id']}/$action',
          token: widget.token, body: data);
      if (!mounted) return;
      if (action == 'report') {
        await showDialog<void>(
            context: context,
            builder: (context) => AlertDialog(
                    title: const Text('Report submitted'),
                    content:
                        const Text('Your report has been sent for review.'),
                    actions: [
                      FilledButton(
                          onPressed: () => Navigator.pop(context),
                          child: const Text('Done')),
                    ]));
      }
      if (!mounted) return;
      if (action == 'review') {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Review submitted')));
      }
      if (action == 'block') {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('$_name blocked')));
      }
      Navigator.pop(context, action == 'block' ? 'blocked' : action);
    } on AuthApiError catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _block() async {
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              title: Text('Block $_name?'),
              content: const Text(
                  'Calls between you will stop, and you will no longer see this account in discovery.'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    style: FilledButton.styleFrom(
                        backgroundColor: Theme.of(context).colorScheme.error),
                    child: const Text('Block'))
              ],
            ));
    if (confirmed == true && mounted) await _send('block', {});
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
        appBar: AppBar(
            title: Text(
                widget.review ? 'Rate your conversation' : 'Report an issue')),
        body: SafeArea(
            child: Center(
                child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 520),
                    child: ListView(
                      padding: const EdgeInsets.all(22),
                      children: [
                        if (widget.review) ...[
                          Text('How was your conversation with $_name?',
                              style: Theme.of(context).textTheme.titleLarge,
                              textAlign: TextAlign.center),
                          const SizedBox(height: 8),
                          Wrap(alignment: WrapAlignment.center, children: [
                            for (var star = 1; star <= 5; star++)
                              IconButton(
                                  tooltip:
                                      '$star ${star == 1 ? 'star' : 'stars'}',
                                  onPressed: _busy
                                      ? null
                                      : () => setState(() => _stars = star),
                                  color: scheme.primary,
                                  icon: Icon(
                                      star <= _stars
                                          ? Icons.star
                                          : Icons.star_outline,
                                      size: 32)),
                          ]),
                          const SizedBox(height: 14),
                          const Text('What stood out?'),
                          Wrap(spacing: 8, children: [
                            for (final tag in tags)
                              FilterChip(
                                  label: Text(tag),
                                  selected: _selected.contains(tag),
                                  onSelected: _busy
                                      ? null
                                      : (checked) => setState(() {
                                            if (checked) {
                                              _selected.add(tag);
                                            } else {
                                              _selected.remove(tag);
                                            }
                                          }))
                          ]),
                        ] else ...[
                          const Text(
                              'Your report goes to moderators. The other person does not see your submission.'),
                          const SizedBox(height: 12),
                          RadioGroup<String>(
                              groupValue: _reason,
                              onChanged: (value) =>
                                  setState(() => _reason = value),
                              child: Column(children: [
                                for (final reason in reasons.entries)
                                  RadioListTile<String>(
                                      title: Text(reason.value),
                                      value: reason.key,
                                      enabled: !_busy),
                              ])),
                        ],
                        const SizedBox(height: 12),
                        TextField(
                            controller: _details,
                            enabled: !_busy,
                            minLines: 3,
                            maxLines: 5,
                            maxLength: widget.review ? 1000 : 2000,
                            onChanged: (_) => setState(() {}),
                            decoration: InputDecoration(
                                labelText: widget.review
                                    ? 'Write a review (optional)'
                                    : 'Tell us more')),
                        if (_error != null)
                          Text(_error!, style: TextStyle(color: scheme.error)),
                        const SizedBox(height: 12),
                        FilledButton(
                            onPressed: !_valid || _busy
                                ? null
                                : () async {
                                    if (widget.review) {
                                      await _send('review', {
                                        'rating': _stars,
                                        'tags': _selected.toList(),
                                        'text': _details.text
                                      });
                                    } else {
                                      await _send('report', {
                                        'reason': _reason,
                                        'description': _details.text
                                      });
                                    }
                                  },
                            style: widget.review
                                ? null
                                : FilledButton.styleFrom(
                                    backgroundColor: scheme.error,
                                    foregroundColor: scheme.onError),
                            child: Text(widget.review
                                ? 'Submit review'
                                : 'Submit report')),
                        if (!widget.review)
                          OutlinedButton(
                              onPressed: _busy ? null : _block,
                              child: Text('Block $_name')),
                      ],
                    )))));
  }
}

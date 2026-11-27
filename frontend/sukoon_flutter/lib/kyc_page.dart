import 'dart:async';
import 'dart:typed_data';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:pdfx/pdfx.dart';

import 'prd_auth_api.dart';

class KycPage extends StatefulWidget {
  const KycPage({super.key, required this.api, required this.token});

  final PrdAuthApi api;
  final String token;

  @override
  State<KycPage> createState() => _KycPageState();
}

class _KycPageState extends State<KycPage> {
  static const _types = XTypeGroup(
    label: 'Identity documents',
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    uniformTypeIdentifiers: [
      'public.jpeg',
      'public.png',
      'org.webmproject.webp',
      'com.adobe.pdf'
    ],
  );
  static const _maxBytes = 10 * 1024 * 1024;
  final _holder = TextEditingController();
  final _account = TextEditingController();
  final _ifsc = TextEditingController();
  final _uploads = <String, String>{};
  Map<String, dynamic>? _status;
  DateTime? _birthDate;
  String? _error;
  String? _uploading;
  Map<String, String> _fields = {};
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    unawaited(_run(_load));
  }

  @override
  void dispose() {
    _holder.dispose();
    _account.dispose();
    _ifsc.dispose();
    super.dispose();
  }

  Map<String, dynamic> _group(String name) =>
      (_status?[name] as Map<String, dynamic>?) ?? {};

  bool _editable(String group) =>
      ['not_submitted', 'rejected'].contains(_group(group)['status']);

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
      _fields = {};
    });
    try {
      await action();
    } on AuthApiError catch (error) {
      if (mounted) {
        setState(() {
          _error = error.message;
          _fields = error.fields;
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _uploading = null;
        });
      }
    }
  }

  Future<void> _load() async {
    final status =
        await widget.api.request('GET', '/kyc/status', token: widget.token);
    if (!mounted) return;
    setState(() {
      _status = status;
      final documents = _group('documents');
      _birthDate = DateTime.tryParse(
          (documents['dateOfBirth'] ?? status['dateOfBirth'] ?? '') as String);
    });
  }

  String? _fileType(Uint8List bytes) {
    if (bytes.length < 12) return null;
    if (bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255) {
      return 'image/jpeg';
    }
    if (bytes[0] == 137 && String.fromCharCodes(bytes.sublist(1, 4)) == 'PNG') {
      return 'image/png';
    }
    if (String.fromCharCodes(bytes.sublist(0, 4)) == 'RIFF' &&
        String.fromCharCodes(bytes.sublist(8, 12)) == 'WEBP') {
      return 'image/webp';
    }
    if (String.fromCharCodes(bytes.sublist(0, 5)) == '%PDF-') {
      return 'application/pdf';
    }
    return null;
  }

  Future<void> _upload(String kind) => _run(() async {
        XFile? file;
        try {
          file = await openFile(acceptedTypeGroups: [_types]);
        } on PlatformException {
          throw const AuthApiError(
              'Could not open the file picker. Try again.');
        }
        if (file == null || !mounted) return;
        if (await file.length() > _maxBytes) {
          throw const AuthApiError('Choose a document up to 10 MB.');
        }
        final bytes = await file.readAsBytes();
        final type = _fileType(bytes);
        if (type == null || bytes.length > _maxBytes) {
          throw const AuthApiError(
              'Choose a JPG, PNG, WebP or PDF document up to 10 MB.');
        }
        if (!mounted) return;
        setState(() => _uploading = kind);
        final grant = await widget.api
            .request('POST', '/kyc/uploads', token: widget.token, body: {
          'kind': kind,
          'contentType': type,
          'sizeBytes': bytes.length,
        });
        await widget.api.transferDocument(grant['uploadUrl'] as String,
            payload: bytes, contentType: type);
        if (mounted) {
          setState(() => _uploads[kind] = grant['uploadId'] as String);
        }
      });

  Future<void> _preview(String uploadId, String title) => _run(() async {
        final result = await widget.api.request(
            'GET', '/kyc/uploads/$uploadId/preview',
            token: widget.token);
        final bytes =
            await widget.api.transferDocument(result['previewUrl'] as String);
        final type = _fileType(bytes);
        if (type == null) {
          throw const AuthApiError('This document could not be opened.');
        }
        if (!mounted) return;
        await Navigator.push<void>(
            context,
            MaterialPageRoute(
                builder: (context) => Scaffold(
                      appBar: AppBar(title: Text(title)),
                      body: type == 'application/pdf'
                          ? _PdfPreview(bytes: bytes)
                          : Center(
                              child: InteractiveViewer(
                                  child: Image.memory(bytes,
                                      semanticLabel: title))),
                    )));
        if (type != 'application/pdf') await MemoryImage(bytes).evict();
      });

  Future<void> _pickDate() async {
    final today = DateTime.now();
    final date = await showDatePicker(
        context: context,
        initialDate: _birthDate ?? DateTime(today.year - 18),
        firstDate: DateTime(1900),
        lastDate: today);
    if (mounted && date != null) setState(() => _birthDate = date);
  }

  Future<void> _submit() => _run(() async {
        final body = <String, Object?>{};
        if (_editable('documents')) {
          body['documents'] = {
            'governmentUploadId': _uploads['government_id'],
            'taxUploadId': _uploads['tax_id'],
            'dateOfBirth': _birthDate?.toIso8601String().split('T').first,
          };
        }
        if (_editable('bank')) {
          body['bank'] = {
            'accountHolder': _holder.text,
            'accountNumber': _account.text,
            'ifsc': _ifsc.text
          };
        }
        final status = await widget.api
            .request('POST', '/kyc/submit', token: widget.token, body: body);
        if (!mounted) return;
        setState(() {
          _status = {..._status!, ...status};
          _uploads.clear();
          _holder.clear();
          _account.clear();
          _ifsc.clear();
        });
      });

  Widget _heading(String group, String label) {
    final fields = _group(group);
    final status = switch (fields['status']) {
      'under_review' => 'Under review',
      'verified' => 'Verified',
      'rejected' => 'Rejected',
      _ => 'Not submitted',
    };
    return ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(label),
        subtitle: fields['rejectionReason'] == null
            ? null
            : Text(fields['rejectionReason'] as String),
        trailing: Text(status));
  }

  Widget _document(
      String kind, String label, String serverKey, String fieldKey) {
    final id = _uploads[kind] ?? _group('documents')[serverKey] as String?;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(label),
        subtitle: Text(_fields[fieldKey] ??
            (_uploads.containsKey(kind) ? 'Uploaded' : '')),
        trailing: _uploading == kind
            ? const SizedBox.square(
                dimension: 24, child: CircularProgressIndicator(strokeWidth: 2))
            : Wrap(spacing: 4, children: [
                if (id != null)
                  IconButton(
                      tooltip: 'Preview $label',
                      onPressed: _busy ? null : () => _preview(id, label),
                      icon: const Icon(Icons.visibility_outlined)),
                if (_editable('documents'))
                  TextButton(
                      onPressed: _busy ? null : () => _upload(kind),
                      child: Text(id == null ? 'Upload' : 'Replace')),
              ]),
      ),
    ]);
  }

  Widget _bankField(TextEditingController controller, String label, String key,
          {bool secret = false}) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextField(
            controller: controller,
            enabled: !_busy,
            obscureText: secret,
            keyboardType: secret ? TextInputType.number : TextInputType.text,
            autocorrect: false,
            enableSuggestions: false,
            decoration:
                InputDecoration(labelText: label, errorText: _fields[key])),
      );

  @override
  Widget build(BuildContext context) {
    final bank = _group('bank');
    return Scaffold(
        appBar: AppBar(title: const Text('Verify your identity'), actions: [
          if (_status != null)
            IconButton(
                tooltip: 'Refresh verification status',
                onPressed: _busy ? null : () => _run(_load),
                icon: const Icon(Icons.refresh)),
        ]),
        body: SafeArea(
            child: Center(
                child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: ListView(padding: const EdgeInsets.all(24), children: [
            if (_error != null)
              Text(_error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error)),
            if (_status == null)
              if (_busy)
                const Center(child: CircularProgressIndicator())
              else
                FilledButton(
                    onPressed: () => _run(_load), child: const Text('Retry'))
            else ...[
              _heading('documents', 'Identity documents'),
              _document('government_id', 'Government ID', 'governmentUploadId',
                  'governmentUploadId'),
              _document('tax_id', 'PAN card', 'taxUploadId', 'taxUploadId'),
              if (_editable('documents'))
                ListTile(
                    contentPadding: EdgeInsets.zero,
                    onTap: _busy ? null : _pickDate,
                    title: Text(_birthDate == null
                        ? 'Date of birth'
                        : MaterialLocalizations.of(context)
                            .formatMediumDate(_birthDate!)),
                    subtitle: _fields['dateOfBirth'] == null
                        ? null
                        : Text(_fields['dateOfBirth']!),
                    trailing: const Icon(Icons.calendar_today_outlined)),
              const Divider(),
              _heading('bank', 'Bank details'),
              if (bank['accountLastFour'] case final String lastFour)
                Text('Account ending in $lastFour'),
              if (_editable('bank')) ...[
                _bankField(_holder, 'Account holder name', 'accountHolder'),
                _bankField(_account, 'Bank account number', 'accountNumber',
                    secret: true),
                _bankField(_ifsc, 'IFSC code', 'ifsc'),
              ],
              const SizedBox(height: 12),
              if (_editable('documents') || _editable('bank'))
                FilledButton(
                    onPressed: _busy ? null : _submit,
                    child: const Text('Submit for review')),
              if (_busy && _uploading == null) const LinearProgressIndicator(),
            ],
          ]),
        ))));
  }
}

class _PdfPreview extends StatefulWidget {
  const _PdfPreview({required this.bytes});

  final Uint8List bytes;

  @override
  State<_PdfPreview> createState() => _PdfPreviewState();
}

class _PdfPreviewState extends State<_PdfPreview> {
  late final PdfController _controller;

  @override
  void initState() {
    super.initState();
    _controller = PdfController(document: PdfDocument.openData(widget.bytes));
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PdfView(controller: _controller);
}

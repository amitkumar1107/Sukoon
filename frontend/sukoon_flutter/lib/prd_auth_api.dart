import 'dart:async';
import 'dart:convert';
import 'dart:typed_data' show BytesBuilder;

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

class AuthApiError implements Exception {
  const AuthApiError(this.message,
      {this.code, this.fields = const {}, this.retryAfter});

  final String message;
  final String? code;
  final Map<String, String> fields;
  final int? retryAfter;
}

class PrdAuthApi {
  const PrdAuthApi(this.baseUrl);

  final String baseUrl;

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, Object?>? body,
    String? token,
  }) async {
    final root = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    final uri =
        Uri.tryParse('$root${path.startsWith('/') ? path : '/auth/$path'}');
    if (uri == null ||
        !uri.hasAuthority ||
        uri.userInfo.isNotEmpty ||
        !(uri.scheme == 'https' || (kDebugMode && uri.scheme == 'http'))) {
      throw const AuthApiError('The Sukoon server address is invalid.');
    }
    final client = http.Client();
    try {
      final message = http.Request(method, uri)..followRedirects = false;
      message.headers['Accept'] = 'application/json';
      if (token != null) message.headers['Authorization'] = 'Bearer $token';
      if (body != null) {
        message.headers['Content-Type'] = 'application/json';
        message.body = jsonEncode(body);
      }
      final response = await (() async {
        final stream = await client.send(message);
        return http.Response.fromStream(stream);
      })()
          .timeout(const Duration(seconds: 15));
      if (response.statusCode == 204) return {};
      final raw = jsonDecode(response.body);
      if (raw is! Map<String, dynamic>) {
        throw const AuthApiError(
            'The Sukoon server returned an unexpected response.');
      }
      if (response.statusCode >= 200 && response.statusCode < 300) return raw;
      final fields = raw['errors'];
      throw AuthApiError(
        raw['error'] as String? ??
            'Review the highlighted fields and try again.',
        code: raw['code'] as String?,
        fields: fields is Map<String, dynamic>
            ? fields.map((key, value) => MapEntry(key, value.toString()))
            : const {},
        retryAfter: raw['retryAfter'] as int?,
      );
    } on TimeoutException {
      throw const AuthApiError('The request timed out. Try again.');
    } on http.ClientException {
      throw const AuthApiError(
          'Could not reach Sukoon. Check your connection and try again.');
    } on FormatException {
      throw const AuthApiError(
          'The Sukoon server returned an unexpected response.');
    } finally {
      client.close();
    }
  }

  Future<void> uploadCallAudio(
      String path, String token, Uint8List bytes, String type) async {
    final root = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    final uri = Uri.parse('$root$path');
    if (!(uri.scheme == 'https' || (kDebugMode && uri.scheme == 'http')) ||
        !uri.hasAuthority ||
        uri.userInfo.isNotEmpty) {
      throw const AuthApiError('The Sukoon server address is invalid.');
    }
    final client = http.Client();
    try {
      final message = http.Request('PUT', uri)..followRedirects = false;
      message.headers
          .addAll({'Authorization': 'Bearer $token', 'Content-Type': type});
      message.bodyBytes = bytes;
      final response =
          await client.send(message).timeout(const Duration(seconds: 70));
      await response.stream.drain<void>();
      if (response.statusCode != 204) {
        throw const AuthApiError('The recording could not be uploaded.');
      }
    } finally {
      client.close();
    }
  }

  Future<Uint8List> transferDocument(String location,
      {Uint8List? payload, String? contentType}) async {
    final uri = Uri.tryParse(location);
    if (uri == null ||
        !uri.hasAuthority ||
        uri.scheme != 'https' ||
        uri.userInfo.isNotEmpty) {
      throw const AuthApiError('The verification document link is invalid.');
    }
    final client = http.Client();
    try {
      return await (() async {
        final request = http.Request(payload == null ? 'GET' : 'PUT', uri)
          ..followRedirects = false;
        if (payload != null) {
          request.headers['Content-Type'] = contentType!;
          request.headers['Cache-Control'] = 'no-store';
          request.bodyBytes = payload;
        }
        final response = await client.send(request);
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw const AuthApiError(
              'Could not transfer the document. Try again.');
        }
        final bytes = BytesBuilder(copy: false);
        await for (final chunk in response.stream) {
          bytes.add(chunk);
          if (bytes.length > 10 * 1024 * 1024) {
            throw const AuthApiError('The document exceeds 10 MB.');
          }
        }
        return bytes.takeBytes();
      })()
          .timeout(const Duration(seconds: 60));
    } on TimeoutException {
      throw const AuthApiError('The document transfer timed out. Try again.');
    } on http.ClientException {
      throw const AuthApiError('Could not reach document storage. Try again.');
    } finally {
      client.close();
    }
  }
}

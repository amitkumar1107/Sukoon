import 'dart:convert';
import 'package:http/http.dart' as http;

class ApiService {
  static const List<String> _baseUrls = [
    String.fromEnvironment('API_BASE_URL', defaultValue: 'http://127.0.0.1:8000/api'),
    'http://10.0.2.2:8000/api',
  ];

  static Iterable<Uri> _uris(String path) sync* {
    final seen = <String>{};
    for (final baseUrl in _baseUrls) {
      final url = '$baseUrl$path';
      if (seen.add(url)) yield Uri.parse(url);
    }
  }

  static Future<Map<String, dynamic>> registerUser({
    required String username,
    required String password,
    required String email,
    required String firstName,
    required String lastName,
    required String role,
  }) async {
    http.Response? response;
    final body = jsonEncode({
      'username': username,
      'password': password,
      'email': email,
      'first_name': firstName,
      'last_name': lastName,
      'role': role,
    });
    for (final uri in _uris('/users/register/')) {
      try {
        response = await http.post(uri, headers: {'Content-Type': 'application/json'}, body: body);
        break;
      } catch (_) {}
    }
    if (response == null) {
      return {'success': false, 'message': 'Backend server is not reachable'};
    }

    final data = jsonDecode(response.body);
    if (response.statusCode == 201) {
      return {'success': true, 'data': data};
    }
    return {'success': false, 'message': data['detail'] ?? 'Registration failed'};
  }

  static Future<Map<String, dynamic>> loginUser({
    required String username,
    required String password,
  }) async {
    http.Response? response;
    final body = jsonEncode({
      'username': username,
      'password': password,
    });
    for (final uri in _uris('/users/login/')) {
      try {
        response = await http.post(uri, headers: {'Content-Type': 'application/json'}, body: body);
        break;
      } catch (_) {}
    }
    if (response == null) {
      return {'success': false, 'message': 'Backend server is not reachable'};
    }

    final data = jsonDecode(response.body);
    if (response.statusCode == 200) {
      return {'success': true, 'data': data};
    }
    return {'success': false, 'message': data['detail'] ?? 'Login failed'};
  }

  static Future<List<dynamic>> fetchListeners() async {
    for (final uri in _uris('/users/listeners/')) {
      try {
        final response = await http.get(uri);
        if (response.statusCode == 200) {
          return jsonDecode(response.body) as List<dynamic>;
        }
      } catch (_) {}
    }
    return [];
  }

  static Future<Map<String, dynamic>> createSession({
    required int seekerId,
    required int listenerId,
  }) async {
    http.Response? response;
    final body = jsonEncode({
      'seeker_id': seekerId,
      'listener_id': listenerId,
    });
    for (final uri in _uris('/calls/create/')) {
      try {
        response = await http.post(uri, headers: {'Content-Type': 'application/json'}, body: body);
        break;
      } catch (_) {}
    }
    if (response == null) {
      return {'success': false, 'message': 'Backend server is not reachable'};
    }

    final data = jsonDecode(response.body);
    if (response.statusCode == 201) {
      return {'success': true, 'data': data};
    }
    return {'success': false, 'message': data['detail'] ?? 'Unable to create session'};
  }
}

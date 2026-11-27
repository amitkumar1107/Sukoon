import 'dart:js_interop';
import 'dart:typed_data';

import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:web/web.dart' as web;

class CallAudioCapture {
  final _recorder = MediaRecorder();
  String get contentType => 'audio/webm';

  Future<void> start(MediaStream stream) async {
    _recorder.startWeb(stream, mimeType: contentType);
  }

  Future<Uint8List?> stop({required bool keep}) async {
    final url = await _recorder.stop() as String;
    try {
      if (!keep) return null;
      final response = await web.window.fetch(url.toJS).toDart;
      final blob = await response.blob().toDart;
      if (blob.size > 12 * 1024 * 1024) return null;
      return (await blob.arrayBuffer().toDart).toDart.asUint8List();
    } finally {
      web.URL.revokeObjectURL(url);
    }
  }
}

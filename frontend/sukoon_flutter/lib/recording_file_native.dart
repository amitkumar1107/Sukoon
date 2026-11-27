import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_webrtc/flutter_webrtc.dart';

class CallAudioCapture {
  final _recorder = MediaRecorder();
  Directory? _directory;
  String get contentType => 'audio/mp4';

  Future<void> start(MediaStream stream) async {
    final directory = await Directory.systemTemp.createTemp('sukoon-audio-');
    _directory = directory;
    try {
      await _recorder.start('${directory.path}/audio.m4a',
          audioChannel: RecorderAudioChannel.INPUT);
    } catch (_) {
      await directory.delete(recursive: true);
      rethrow;
    }
  }

  Future<Uint8List?> stop({required bool keep}) async {
    final directory = _directory!;
    final file = File('${directory.path}/audio.m4a');
    try {
      await _recorder.stop();
      if (!keep) return null;
      for (var attempt = 0; attempt < 20; attempt++) {
        try {
          final size = await file.length();
          if (size > 12 * 1024 * 1024) return null;
          final bytes = await file.readAsBytes();
          // Android can resolve stop before the muxer writes the moov box.
          if (String.fromCharCodes(bytes).contains('moov')) return bytes;
        } on FileSystemException {
          // Wait for the muxer to close the file.
        }
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
      return null;
    } finally {
      await directory.delete(recursive: true);
    }
  }
}

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'call_details_page.dart';
import 'prd_auth_api.dart';
import 'recording_file.dart';

class LiveCallPage extends StatefulWidget {
  const LiveCallPage(
      {super.key, required this.api, required this.token, required this.call});

  final PrdAuthApi api;
  final String token;
  final Map<String, dynamic> call;

  @override
  State<LiveCallPage> createState() => _LiveCallPageState();
}

class _LiveCallPageState extends State<LiveCallPage> {
  late Map<String, dynamic> _call = widget.call;
  Timer? _timer;
  RTCVideoRenderer? _renderer;
  RTCPeerConnection? _peer;
  MediaStream? _microphone;
  MediaStream? _remoteFallback;
  final _pendingIce = <RTCIceCandidate>[];
  String _cursor = '0';
  String? _error;
  DateTime? _lastSeen;
  bool _polling = false;
  bool _busy = false;
  bool _remoteDescription = false;
  bool _mediaConnected = false;
  bool _readySent = false;
  bool _muted = false;
  bool _speaker = false;
  bool _micClosed = false;
  bool _recordingConsent = false;
  bool _captureAttempted = false;
  bool _savingAudio = false;
  bool _ending = false;
  bool _recordingActive = false;
  Future<CallAudioCapture>? _capture;
  Future<void>? _stoppingCapture;
  Uint8List? _recordedBytes;
  String? _recordedType;
  int? _recordingOffset;
  final _callClock = Stopwatch();
  int _lastCallElapsed = 0;

  String get _status => _call['status'] as String;
  bool get _outgoing => _call['outgoing'] == true;
  bool get _over => !['ringing', 'accepted', 'connected'].contains(_status);
  String get _endpoint => '/calls/${_call['id']}';

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(
        const Duration(milliseconds: 700), (_) => unawaited(_poll()));
    unawaited(_poll());
  }

  @override
  void dispose() {
    _timer?.cancel();
    unawaited(_release());
    super.dispose();
  }

  Future<void> _release() async {
    await _stopCapture(keep: false);
    final stream = _microphone;
    final fallback = _remoteFallback;
    final peer = _peer;
    final renderer = _renderer;
    _peer = null;
    _renderer = null;
    _microphone = null;
    _remoteFallback = null;
    _mediaConnected = false;
    if (_muted && !kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      try {
        await Helper.setMicrophoneMuted(false);
      } catch (_) {
        // The microphone is released below even if the native audio route closed.
      }
    }
    if (renderer != null) renderer.srcObject = null;
    if (stream != null) {
      for (final track in stream.getTracks()) {
        await track.stop();
      }
      await stream.dispose();
    }
    if (fallback != null) await fallback.dispose();
    if (peer != null) {
      await peer.close();
      await peer.dispose();
    }
    if (renderer != null) await renderer.dispose();
  }

  Future<Map<String, dynamic>> _request(String method, String suffix,
          {Map<String, Object?>? body}) =>
      widget.api.request(method, '$_endpoint$suffix',
          body: body, token: widget.token);

  Future<void> _acquireMicrophone() async {
    if (_microphone != null) return;
    final stream = await navigator.mediaDevices
        .getUserMedia({'audio': true, 'video': false});
    if (!mounted || _over || _micClosed) {
      for (final track in stream.getTracks()) {
        await track.stop();
      }
      await stream.dispose();
      return;
    }
    _microphone = stream;
  }

  Future<void> _attachRemote(RTCTrackEvent event) async {
    final renderer = _renderer;
    if (renderer == null || event.track.kind != 'audio') return;
    if (event.streams.isNotEmpty) {
      renderer.srcObject = event.streams.first;
    } else {
      final stream = await createLocalMediaStream('remote-${_call['id']}');
      if (_renderer != renderer) {
        await stream.dispose();
        return;
      }
      await stream.addTrack(event.track);
      if (_renderer != renderer) {
        await stream.dispose();
        return;
      }
      _remoteFallback = stream;
      renderer.srcObject = stream;
    }
  }

  Future<void> _connect() async {
    await _acquireMicrophone();
    final microphone = _microphone;
    if (microphone == null || !mounted || _over || _micClosed) return;
    final ice = await _request('GET', '/ice');
    if (!mounted || _over || _micClosed) return;
    final renderer = RTCVideoRenderer();
    await renderer.initialize();
    if (!mounted || _over || _micClosed) {
      await renderer.dispose();
      return;
    }
    _renderer = renderer;
    final peer = await createPeerConnection(
        {'iceServers': ice['iceServers'], 'sdpSemantics': 'unified-plan'});
    if (!mounted || _over || _micClosed) {
      await peer.close();
      await peer.dispose();
      return;
    }
    _peer = peer;
    peer.onTrack =
        (event) => unawaited(_attachRemote(event).catchError((Object _) {}));
    peer.onConnectionState = (state) {
      if (!mounted || _peer != peer) return;
      _mediaConnected =
          state == RTCPeerConnectionState.RTCPeerConnectionStateConnected;
      if (_mediaConnected) _lastSeen = null;
    };
    peer.onIceCandidate = (candidate) {
      if (candidate.candidate?.isNotEmpty != true || _peer != peer || _over) {
        return;
      }
      unawaited(_signal('ice', candidate.toMap()).catchError((Object _) {}));
    };
    for (final track in microphone.getAudioTracks()) {
      await peer.addTrack(track, microphone);
    }
    if (_outgoing) {
      final offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await _signal('offer', {'sdp': offer.sdp});
    }
    if (mounted) setState(() {});
  }

  Future<void> _signal(String kind, Map<String, dynamic> payload) async {
    await _request('POST', '/signals',
        body: {'kind': kind, 'payload': payload});
  }

  Future<void> _process(Map<String, dynamic> signal) async {
    final peer = _peer;
    if (peer == null) return;
    final kind = signal['kind'] as String;
    final payload = signal['payload'] as Map<String, dynamic>;
    if (kind == 'ice') {
      final candidate = RTCIceCandidate(payload['candidate'] as String?,
          payload['sdpMid'] as String?, payload['sdpMLineIndex'] as int?);
      if (_remoteDescription) {
        await peer.addCandidate(candidate);
      } else {
        _pendingIce.add(candidate);
      }
    } else {
      await peer.setRemoteDescription(
          RTCSessionDescription(payload['sdp'] as String, kind));
      _remoteDescription = true;
      for (final candidate in _pendingIce) {
        await peer.addCandidate(candidate);
      }
      _pendingIce.clear();
      if (kind == 'offer') {
        final answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await _signal('answer', {'sdp': answer.sdp});
      }
    }
  }

  Future<void> _stopCapture({required bool keep}) async {
    if (_stoppingCapture case final pending?) {
      await pending;
      return;
    }
    final capture = _capture;
    if (capture == null) return;
    _capture = null;
    if (mounted && _recordingActive) setState(() => _recordingActive = false);
    final pending = _collectCapture(capture, keep);
    _stoppingCapture = pending;
    await pending;
    _stoppingCapture = null;
  }

  Future<void> _collectCapture(
      Future<CallAudioCapture> capture, bool keep) async {
    try {
      final recorder = await capture;
      final bytes = await recorder.stop(keep: keep);
      if (!keep) return;
      if (bytes == null || bytes.isEmpty) throw StateError('Missing audio');
      _recordedBytes = bytes;
      _recordedType = recorder.contentType;
    } catch (_) {
      if (keep && mounted) {
        setState(() => _error = 'Your call audio could not be saved.');
      }
    }
  }

  Future<void> _uploadCapture() async {
    final bytes = _recordedBytes;
    if (bytes == null || _savingAudio || !mounted) return;
    setState(() => _savingAudio = true);
    try {
      await widget.api.uploadCallAudio(
        '$_endpoint/recording?startOffsetMs=${_recordingOffset ?? 0}',
        widget.token,
        bytes,
        _recordedType!,
      );
      _recordedBytes = null;
      if (mounted) setState(() => _error = null);
    } catch (_) {
      if (mounted) {
        setState(() => _error =
            'Recording upload failed. Retry before leaving this screen.');
      }
    } finally {
      if (mounted) setState(() => _savingAudio = false);
    }
  }

  Future<void> _startCapture() async {
    final stream = _microphone;
    if (_captureAttempted ||
        stream == null ||
        _status != 'connected' ||
        _call['recordingStopped'] == true ||
        _call['recordingConsented'] != true) {
      return;
    }
    _captureAttempted = true;
    _recordingOffset = _lastCallElapsed + _callClock.elapsedMilliseconds;
    final recorder = CallAudioCapture();
    final pending = recorder.start(stream).then((_) => recorder);
    _capture = pending;
    try {
      await pending;
      if (mounted && _capture == pending && !_over) {
        setState(() => _recordingActive = true);
      }
    } catch (_) {
      if (_capture == pending) _capture = null;
      if (mounted) {
        setState(() => _error = 'Recording could not start on this device.');
      }
    }
  }

  Future<void> _replaceCall(Map<String, dynamic> next) async {
    if (!mounted || _over) return;
    _lastCallElapsed = next['elapsedMs'] as int? ?? 0;
    _callClock
      ..reset()
      ..start();
    setState(() {
      _call = next;
      _ending = _over;
    });
    if (_over || next['recordingStopped'] == true) {
      await _stopCapture(keep: true);
    }
    if (_over) {
      _timer?.cancel();
      await _release();
      await _uploadCapture();
      if (mounted) setState(() => _ending = false);
    }
  }

  Future<void> _poll() async {
    if (_polling || _busy || _over || !mounted) return;
    _polling = true;
    try {
      final result = await _request('GET', '?after=$_cursor');
      await _replaceCall(result['call'] as Map<String, dynamic>);
      if (!mounted ||
          _over ||
          _micClosed ||
          !['accepted', 'connected'].contains(_status)) {
        return;
      }
      try {
        if (_peer == null) await _connect();
        if (!mounted || _peer == null) return;
        for (final signal
            in (result['signals'] as List).cast<Map<String, dynamic>>()) {
          await _process(signal);
          _cursor = '${signal['id']}';
        }
      } catch (_) {
        if (mounted) {
          setState(() => _error =
              'Audio connection failed. Check microphone access and try again.');
        }
        await _control('failed');
        return;
      }
      final seen = _lastSeen;
      if (_mediaConnected &&
          (seen == null ||
              DateTime.now().difference(seen) >= const Duration(seconds: 4))) {
        final result = await _request('POST', '/control',
            body: {'action': _readySent ? 'seen' : 'ready'});
        _readySent = true;
        _lastSeen = DateTime.now();
        await _replaceCall(result['call'] as Map<String, dynamic>);
      }
      await _startCapture();
    } on AuthApiError catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      _polling = false;
    }
  }

  Future<void> _control(String action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      if (action == 'hangup' || action == 'failed') {
        _micClosed = true;
      }
      if (action == 'accept') await _acquireMicrophone();
      if (action == 'stop_recording' || action == 'hangup') {
        _captureAttempted = true;
        await _stopCapture(keep: true);
      }
      if (!mounted) return;
      final result = await _request('POST', '/control', body: {
        'action': action,
        if (action == 'accept') 'recordingConsent': _recordingConsent,
      });
      await _replaceCall(result['call'] as Map<String, dynamic>);
    } on AuthApiError catch (error) {
      if (action == 'accept' && _status == 'ringing') await _release();
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted) {
        setState(() =>
            _error = 'Allow microphone access before accepting this call.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _toggleMute() {
    setState(() => _muted = !_muted);
    for (final track in _microphone?.getAudioTracks() ?? <MediaStreamTrack>[]) {
      track.enabled = !_muted;
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      unawaited(Helper.setMicrophoneMuted(_muted).catchError((Object _) {
        if (_muted && _capture != null) {
          unawaited(_stopCapture(keep: false));
          if (mounted) {
            setState(() {
              _recordingActive = false;
              _error =
                  'Recording stopped because microphone mute could not be verified.';
            });
          }
        }
      }));
    }
  }

  Future<void> _toggleSpeaker() async {
    try {
      await Helper.setSpeakerphoneOn(!_speaker);
      if (mounted) setState(() => _speaker = !_speaker);
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Could not change the audio output.');
      }
    }
  }

  String _money(Object? value) =>
      '₹${((int.tryParse('$value') ?? 0) / 100).toStringAsFixed(2)}';

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final renderer = _renderer;
    final subtitle = switch (_status) {
      'ringing' => _outgoing ? 'Calling…' : 'Incoming audio call',
      'accepted' => 'Connecting audio…',
      'connected' => _mediaConnected ? 'Connected' : 'Reconnecting audio…',
      'missed' => 'No answer',
      'declined' => 'Call declined',
      'cancelled' => 'Call cancelled',
      'failed' => 'Call could not connect',
      _ => _call['endReason'] == 'wallet_limit'
          ? 'Call ended at the wallet limit'
          : 'Call ended',
    };
    return PopScope(
        canPop: _over && !_ending && !_savingAudio,
        onPopInvokedWithResult: (popped, _) {
          if (!popped && !_over) unawaited(_control('hangup'));
        },
        child: Scaffold(
            appBar: AppBar(title: const Text('Voice call')),
            body: SafeArea(
                child: Center(
                    child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.all(24),
                  children: [
                    CircleAvatar(
                        radius: 42,
                        child: Icon(Icons.person_outline,
                            size: 36, color: theme.colorScheme.primary)),
                    const SizedBox(height: 20),
                    Text('${_call['peerName'] ?? 'Sukoon'}',
                        textAlign: TextAlign.center,
                        style: theme.textTheme.headlineSmall),
                    const SizedBox(height: 8),
                    Text(subtitle, textAlign: TextAlign.center),
                    if (_status == 'connected' && _recordingActive)
                      const Chip(
                          avatar: Icon(Icons.fiber_manual_record,
                              color: Colors.red),
                          label: Text('Recording')),
                    if (_ending || _savingAudio)
                      const LinearProgressIndicator(),
                    if (_status == 'connected' &&
                        _call['recordingConsented'] == true &&
                        _call['recordingStopped'] != true)
                      OutlinedButton(
                        onPressed:
                            _busy ? null : () => _control('stop_recording'),
                        child: const Text('Stop recording'),
                      ),
                    if (_over &&
                        !_ending &&
                        !_savingAudio &&
                        _recordedBytes != null)
                      OutlinedButton(
                        onPressed: _uploadCapture,
                        child: const Text('Retry recording upload'),
                      ),
                    if (_status == 'connected' || _status == 'completed') ...[
                      const SizedBox(height: 14),
                      Text('${_call['durationSeconds']} seconds',
                          textAlign: TextAlign.center),
                      if (_outgoing)
                        Text('Call cost ${_money(_call['grossPaise'])}',
                            textAlign: TextAlign.center)
                      else if (_over)
                        Text('Earnings ${_money(_call['earningPaise'])}',
                            textAlign: TextAlign.center),
                      if ((_call['secondsLeft'] as num?) case final remaining?
                          when remaining <=
                              (_call['billingWarningSeconds'] as num? ?? 60))
                        Text('Wallet limit in ${remaining.ceil()} seconds',
                            textAlign: TextAlign.center),
                    ],
                    if (_error != null) ...[
                      const SizedBox(height: 10),
                      Text(_error!,
                          textAlign: TextAlign.center,
                          style: TextStyle(color: theme.colorScheme.error))
                    ],
                    const SizedBox(height: 20),
                    if (_status == 'ringing' && !_outgoing) ...[
                      const Text('Accepting opens your microphone.',
                          textAlign: TextAlign.center),
                      if (_call['recordingRequested'] == true &&
                          (kIsWeb ||
                              defaultTargetPlatform == TargetPlatform.android))
                        CheckboxListTile(
                          value: _recordingConsent,
                          onChanged: _busy
                              ? null
                              : (value) => setState(
                                  () => _recordingConsent = value == true),
                          title: const Text('I agree to record this call'),
                          subtitle: const Text(
                              'Both people must agree. Authorized Super Admins can access audio. Recordings are retained for up to 90 days.'),
                        ),
                      const SizedBox(height: 10),
                      FilledButton(
                          onPressed: _busy ? null : () => _control('accept'),
                          child: const Text('Accept')),
                      OutlinedButton(
                          onPressed: _busy ? null : () => _control('decline'),
                          child: const Text('Decline')),
                    ] else if (_over) ...[
                      if (!_ending &&
                          !_savingAudio &&
                          _call['canReport'] == true)
                        OutlinedButton(
                            onPressed: () async {
                              final blocked = await Navigator.push<bool>(
                                  context,
                                  MaterialPageRoute(
                                      builder: (_) => CallDetailsPage(
                                          api: widget.api,
                                          token: widget.token,
                                          call: _call)));
                              if (blocked == true && context.mounted) {
                                Navigator.pop(context);
                              }
                            },
                            child: const Text('Call details')),
                      FilledButton(
                          onPressed: _ending || _savingAudio
                              ? null
                              : () => Navigator.pop(context),
                          child: const Text('Done')),
                    ] else ...[
                      if (_microphone != null)
                        Wrap(
                            alignment: WrapAlignment.center,
                            spacing: 8,
                            children: [
                              OutlinedButton.icon(
                                  onPressed: _toggleMute,
                                  icon:
                                      Icon(_muted ? Icons.mic_off : Icons.mic),
                                  label: Text(_muted ? 'Unmute' : 'Mute')),
                              if (!kIsWeb &&
                                  [TargetPlatform.android, TargetPlatform.iOS]
                                      .contains(defaultTargetPlatform))
                                OutlinedButton.icon(
                                    onPressed: _toggleSpeaker,
                                    icon: const Icon(Icons.volume_up),
                                    label: Text(
                                        _speaker ? 'Earpiece' : 'Speaker')),
                            ]),
                      FilledButton(
                          onPressed: _busy ? null : () => _control('hangup'),
                          style: FilledButton.styleFrom(
                              backgroundColor: theme.colorScheme.error,
                              foregroundColor: theme.colorScheme.onError),
                          child: Text(_status == 'ringing'
                              ? 'Cancel call'
                              : 'End call')),
                    ],
                    if (renderer != null)
                      SizedBox(
                          width: 1, height: 1, child: RTCVideoView(renderer)),
                  ]),
            )))));
  }
}

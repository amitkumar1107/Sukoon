export function voiceConfig(env) {
  const enabled = env.ENABLE_VOICE_CALLS === 'true';
  const mode = env.WEBRTC_MODE || 'turn';
  const urls = (value) => (value ?? '').split(',').map((url) => url.trim()).filter(Boolean);
  if (!['turn','stun-only'].includes(mode)) throw new Error('WEBRTC_MODE must be turn or stun-only.');
  if (mode === 'stun-only') {
    return { enabled, ice: { stunUrls: ['stun:stun.l.google.com:19302'], turnUrls: [] } };
  }
  const ice = { stunUrls: urls(env.WEBRTC_STUN_URLS), turnUrls: urls(env.WEBRTC_TURN_URLS), turnSecret: env.WEBRTC_TURN_SECRET };
  if (enabled && env.NODE_ENV === 'production' && (!ice.turnUrls.some((url) => /^turns?:/.test(url)) || !ice.turnSecret?.trim())) {
    throw new Error('Production voice calls require TURN URLs and a TURN secret.');
  }
  return { enabled, ice };
}

export class OtpProviderError extends Error {
  constructor(status, code) {
    super('SMS verification provider request failed');
    this.status = status;
    this.code = code;
  }
}

export function createSupabaseOtp({ url, key, fetcher = fetch }) {
  async function post(path, body) {
    if (!url || !key) throw new OtpProviderError(503, 'not_configured');
    let response;
    try {
      response = await fetcher(new URL(`/auth/v1/${path}`, url), {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new OtpProviderError(503, 'unreachable');
    }
    if (response.ok && path === 'otp') return true;
    const result = await response.json().catch(() => ({}));
    if (response.ok && typeof result.access_token === 'string' && result.access_token) return true;
    if (path === 'verify' && ['otp_expired', 'invalid_credentials', 'validation_failed'].includes(result.error_code)) {
      return false;
    }
    throw new OtpProviderError(response.status, result.error_code);
  }

  return {
    send: (phone) => post('otp', { phone, channel: 'sms', create_user: true }),
    verify: (phone, code) => post('verify', { phone, token: code, type: 'sms' }),
  };
}

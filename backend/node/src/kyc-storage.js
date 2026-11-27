import { createClient } from '@supabase/supabase-js';
import { RequestError } from './signup-flow.js';

export function createKycStorage({ url, secretKey, bucket }) {
  const client = url && secretKey && bucket ? createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
  }) : null;

  async function getBucket() {
    if (!client) throw new RequestError(503, 'KYC_STORAGE_UNAVAILABLE', 'Document storage is temporarily unavailable.');
    const { data, error } = await client.storage.getBucket(bucket);
    if (error || data?.public !== false) {
      throw new RequestError(503, 'KYC_STORAGE_UNAVAILABLE', 'Private document storage is temporarily unavailable.');
    }
    return client.storage.from(bucket);
  }

  function unavailable() {
    return new RequestError(503, 'KYC_STORAGE_UNAVAILABLE', 'Document storage is temporarily unavailable. Try again.');
  }

  return {
    async uploadUrl(path) {
      const { data, error } = await (await getBucket()).createSignedUploadUrl(path);
      if (error || !data?.signedUrl) throw unavailable();
      return data.signedUrl;
    },
    async fileInfo(path) {
      const { data, error } = await (await getBucket()).info(path);
      if (error?.code === 'NoSuchKey' || error?.statusCode === '404' || error?.status === 404) return null;
      if (error || !data) throw unavailable();
      return { size: data.size, contentType: data.contentType };
    },
    async previewUrl(path) {
      const { data, error } = await (await getBucket()).createSignedUrl(path, 60);
      if (error || !data?.signedUrl) throw unavailable();
      return data.signedUrl;
    },
  };
}

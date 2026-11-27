import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { RequestError } from './signup-flow.js';

export function createNeonStorage(env = process.env) {
  const { AWS_ENDPOINT_URL_S3: endpoint, AWS_REGION: region,
    AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey } = env;
  if (!endpoint) return null;
  if (new URL(endpoint).protocol !== 'https:' || !region || !accessKeyId || !secretAccessKey) {
    throw new Error('Neon Object Storage requires its HTTPS endpoint, region, and branch credentials.');
  }
  const client = new S3Client({
    endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return (Bucket) => {
    const object = (Key) => ({ Bucket, Key });
    const send = (request) => client.send(request, { abortSignal: AbortSignal.timeout(60000) });
    const unavailable = () => new RequestError(503, 'OBJECT_STORAGE_UNAVAILABLE', 'Private storage is temporarily unavailable.');
    return {
      async write(path, bytes, contentType) {
        try { await send(new PutObjectCommand({ ...object(path), Body: bytes, ContentType: contentType, CacheControl: 'no-store' })); }
        catch { throw unavailable(); }
      },
      async uploadUrl(path, { contentType, sizeBytes }) {
        return getSignedUrl(client, new PutObjectCommand({
          ...object(path), ContentType: contentType, ContentLength: sizeBytes, CacheControl: 'no-store',
        }), { expiresIn: 300, signableHeaders: new Set(['content-type','content-length','cache-control']) });
      },
      async fileInfo(path) {
        try {
          const info = await send(new HeadObjectCommand(object(path)));
          return { size: info.ContentLength, contentType: info.ContentType };
        } catch (error) {
          if (error.$metadata?.httpStatusCode === 404) return null;
          throw unavailable();
        }
      },
      previewUrl(path) {
        return getSignedUrl(client, new GetObjectCommand(object(path)), { expiresIn: 60 });
      },
      async stream(path) {
        try {
          const data = await send(new GetObjectCommand(object(path)));
          return data.Body.transformToWebStream();
        } catch { throw unavailable(); }
      },
      async remove(path) {
        try { await send(new DeleteObjectCommand(object(path))); }
        catch { throw unavailable(); }
      },
    };
  };
}

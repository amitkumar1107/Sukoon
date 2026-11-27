import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { VITE_SUKOON_API_URL: api } = loadEnv(mode, process.cwd(), 'VITE_');
  if (process.env.VERCEL === '1' && !api) {
    throw new Error('Set VITE_SUKOON_API_URL to the Render API HTTPS origin.');
  }
  if (api) {
    const origin = new URL(api);
    if (origin.protocol !== 'https:' || origin.origin !== api.replace(/\/$/, '')) {
      throw new Error('VITE_SUKOON_API_URL must be an HTTPS origin without a path, credentials, query, or fragment.');
    }
  }
  return {
    base: api ? '/' : '/console/',
    server: { host: '127.0.0.1', proxy: { '/admin': 'http://127.0.0.1:8001' } },
  };
});

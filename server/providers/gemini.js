import { createGeminiLiveTokenHandler } from './gemini/live-token.js';

export function geminiLiveProxy({ liveToken = {} } = {}) {
  const tokenHandler = createGeminiLiveTokenHandler(liveToken);
  function install(middlewares) {
    middlewares.use('/api/gemini/live-token', tokenHandler);
  }

  return {
    name: 'gemini-live-proxy',
    configureServer(server) {
      install(server.middlewares);
    },
    configurePreviewServer(server) {
      install(server.middlewares);
    },
  };
}

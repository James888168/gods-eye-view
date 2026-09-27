import { createGeminiLiveTokenHandler } from './gemini/live-token.js';
import { createGeminiCommandHandler } from './gemini/command.js';

export function geminiLiveProxy({ liveToken = {}, command = {} } = {}) {
  const tokenHandler = createGeminiLiveTokenHandler(liveToken);
  const commandHandler = createGeminiCommandHandler(command);
  function install(middlewares) {
    middlewares.use('/api/gemini/live-token', tokenHandler);
    middlewares.use('/api/gemini/command', commandHandler);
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

export { createGeminiCommandHandler } from './gemini/command.js';

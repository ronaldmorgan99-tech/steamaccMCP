import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import cors from 'cors';
import crypto from 'crypto';
import { getAppUrl, getPort } from './src/config';
import { createSteamMcpServer } from './src/mcp-tools';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const authCodes = new Map<string, { redirectUri: string; clientId?: string; scope?: string; expiresAt: number }>();

async function startServer() {
  const app = express();
  const PORT = getPort();
  const APP_URL = getAppUrl();

  app.use(cors());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true, appUrl: APP_URL, port: PORT });
  });

  app.get('/.well-known/oauth-authorization-server', (req, res) => {
    const host = req.get('x-forwarded-host') || req.get('host');
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const requestBaseUrl = host ? `${proto}://${host}` : APP_URL;
    const issuer = process.env.APP_URL || requestBaseUrl;

    res.json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic', 'none'],
      scopes_supported: ['read'],
      code_challenge_methods_supported: ['S256', 'plain']
    });
  });

  app.get('/.well-known/openid-configuration', (req, res) => {
    const host = req.get('x-forwarded-host') || req.get('host');
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const requestBaseUrl = host ? `${proto}://${host}` : APP_URL;
    const issuer = process.env.APP_URL || requestBaseUrl;

    res.json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      response_types_supported: ['code', 'token'],
      grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic', 'none'],
      scopes_supported: ['read'],
      code_challenge_methods_supported: ['S256', 'plain']
    });
  });

  app.get('/oauth/authorize', (req, res) => {
    const { redirect_uri, state, response_type, client_id, scope } = req.query;
    if (!redirect_uri) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Missing redirect_uri' });
    }
    if (response_type && response_type !== 'code' && response_type !== 'token') {
      return res.status(400).json({ error: 'unsupported_response_type', error_description: 'Only response_type=code or token is supported' });
    }

    try {
      const url = new URL(String(redirect_uri));
      if (response_type === 'token') {
        url.hash = new URLSearchParams({
          access_token: `mock_access_${crypto.randomUUID().replace(/-/g, '')}`,
          token_type: 'Bearer',
          expires_in: '31536000',
          scope: typeof scope === 'string' ? scope : 'read',
          ...(state ? { state: String(state) } : {})
        }).toString();
        return res.redirect(url.toString());
      }

      const authCode = `mock_${crypto.randomUUID().replace(/-/g, '')}`;
      authCodes.set(authCode, {
        redirectUri: String(redirect_uri),
        clientId: typeof client_id === 'string' ? client_id : undefined,
        scope: typeof scope === 'string' ? scope : 'read',
        expiresAt: Date.now() + 5 * 60 * 1000
      });
      url.searchParams.append('code', authCode);
      if (state) {
        url.searchParams.append('state', String(state));
      }
      return res.redirect(url.toString());
    } catch (_error) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Invalid redirect_uri format' });
    }
  });

  app.all('/oauth/token', (req, res) => {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'invalid_request', error_description: 'Use POST for token exchange' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    const authHeader = req.headers.authorization;
    if (authHeader?.toLowerCase().startsWith('basic ')) {
      try {
        Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      } catch (_error) {
        return res.status(400).json({ error: 'invalid_client', error_description: 'Malformed Authorization header' });
      }
    }

    const grantType = req.body?.grant_type;
    const code = req.body?.code;
    const redirectUri = req.body?.redirect_uri;
    const clientId = req.body?.client_id;

    if (grantType && grantType !== 'authorization_code' && grantType !== 'refresh_token') {
      return res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Supported grant types are authorization_code and refresh_token'
      });
    }
    if (!grantType) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Missing grant_type' });
    }
    if (grantType === 'authorization_code' && !code) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Missing authorization code' });
    }
    if (grantType === 'authorization_code') {
      const storedCode = authCodes.get(code);
      if (!storedCode || storedCode.expiresAt < Date.now()) {
        authCodes.delete(code);
        return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired authorization code' });
      }
      if (redirectUri && redirectUri !== storedCode.redirectUri) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri does not match authorization request' });
      }
      if (clientId && storedCode.clientId && clientId !== storedCode.clientId) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'client_id does not match authorization request' });
      }
      authCodes.delete(code);
    }

    return res.json({
      access_token: `mock_access_${crypto.randomUUID().replace(/-/g, '')}`,
      token_type: 'Bearer',
      expires_in: 31536000,
      refresh_token: `mock_refresh_${crypto.randomUUID().replace(/-/g, '')}`,
      scope: 'read'
    });
  });

  // --- MCP over HTTP -------------------------------------------------------
  // Streamable HTTP (current MCP standard): POST /mcp (stateless, one server per request).
  app.post('/mcp', async (req, res) => {
    const server = createSteamMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('MCP /mcp request failed:', error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  });
  const methodNotAllowed = (_req: express.Request, res: express.Response) => {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Use POST.' }, id: null });
  };
  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);

  // Legacy SSE transport: one transport per connected client, keyed by sessionId.
  const sseTransports = new Map<string, SSEServerTransport>();

  app.get('/mcp/sse', async (_req, res) => {
    const transport = new SSEServerTransport('/mcp/messages', res);
    sseTransports.set(transport.sessionId, transport);
    res.on('close', () => sseTransports.delete(transport.sessionId));
    await createSteamMcpServer().connect(transport);
  });

  app.post('/mcp/messages', async (req, res) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    const transport = sseTransports.get(sessionId);
    if (!transport) {
      return res.status(400).send('No active transport for this sessionId. Connect to /mcp/sse first.');
    }
    // express.json() already consumed the body, so hand the parsed body to the transport.
    await transport.handlePostMessage(req, res, req.body);
  });

  // --- Status page ---------------------------------------------------------
  const distPath = path.resolve(__dirname, 'dist');
  if (process.env.NODE_ENV !== 'production' && fs.existsSync(path.resolve(__dirname, 'vite.config.ts'))) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({ server: { middlewareMode: true, hmr: false }, appType: 'spa' });
      app.use(vite.middlewares);
    } catch (_error) {
      registerFallbackPage(app, distPath);
    }
  } else {
    registerFallbackPage(app, distPath);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

function registerFallbackPage(app: express.Express, distPath: string) {
  if (fs.existsSync(path.resolve(distPath, 'index.html'))) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => res.sendFile(path.resolve(distPath, 'index.html')));
    return;
  }
  app.get('/', (_req, res) => {
    res.type('text/plain').send('Steam MCP Server is running.\nStreamable HTTP: POST /mcp\nSSE: GET /mcp/sse\nHealth: /healthz\n');
  });
}

startServer().catch((error) => {
  console.error('Failed to start Steam MCP server:', error);
  process.exit(1);
});

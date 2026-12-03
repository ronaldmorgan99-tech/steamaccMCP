import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { normalizeSteamId } from './config';
import { SteamClient } from './steam-client';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

const NO_ID =
  'No valid Steam ID. Pass steam_id (a 17-digit Steam64 ID, find it at https://steamid.io) or set STEAM_USER_ID.';

function resolveSteamId(override?: string): string | null {
  return normalizeSteamId(override) ?? normalizeSteamId(process.env.STEAM_USER_ID);
}

/** Builds a fresh MCP server with the two read-only Steam tools. Shared by stdio and HTTP/SSE transports. */
export function createSteamMcpServer(): McpServer {
  const server = new McpServer({ name: 'Steam MCP Server', version: '1.1.0' });
  const idSchema = {
    steam_id: z
      .string()
      .optional()
      .describe('17-digit Steam64 ID. Defaults to the STEAM_USER_ID environment variable.')
  };

  server.tool(
    'get_player_summary',
    'Public Steam profile summary (name, online status, privacy). Read-only, no login.',
    idSchema,
    async ({ steam_id }) => {
      const id = resolveSteamId(steam_id);
      if (!id) return fail(NO_ID);

      const summary = await new SteamClient(id).getPlayerSummary();
      if (!summary) return fail('Profile not found, or Steam is unreachable right now.');

      return ok(
        `Player: ${summary.personaname ?? 'unknown'}\nStatus: ${summary.personastate ?? 'unknown'}\nPrivate: ${summary.is_private}`
      );
    }
  );

  server.tool(
    'get_library',
    'Owned games and playtime from a PUBLIC Steam profile (top 20). Read-only, no login.',
    idSchema,
    async ({ steam_id }) => {
      const id = resolveSteamId(steam_id);
      if (!id) return fail(NO_ID);

      const games = await new SteamClient(id).getOwnedGames();
      if (games.length === 0) return ok('No games found. The profile or its game details may be private.');

      const list = games
        .slice(0, 20)
        .map((game) => `- ${game.name} (${Math.round(game.playtime_forever / 60)}h)`)
        .join('\n');
      return ok(`Top Games:\n${list}${games.length > 20 ? `\n... and ${games.length - 20} more` : ''}`);
    }
  );

  return server;
}

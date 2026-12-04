import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createSteamMcpServer } from './mcp-tools';
import './config'; // loads .env if present

// stdout is reserved for the MCP protocol; log to stderr only.
const server = createSteamMcpServer();
await server.connect(new StdioServerTransport());
console.error('Steam MCP server ready (stdio). Tools: get_player_summary, get_library');

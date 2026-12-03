#!/usr/bin/env node
// One command to run the Steam MCP server:
//   npx github:ronaldmorgan99-tech/steamaccMCP            -> stdio MCP server (default)
//   npx github:ronaldmorgan99-tech/steamaccMCP --http     -> HTTP server (Streamable HTTP /mcp, SSE /mcp/sse, status page)
import { register } from 'tsx/esm/api';

register();
const entry = process.argv.includes('--http') ? '../server.ts' : '../src/stdio.ts';
await import(new URL(entry, import.meta.url).href);

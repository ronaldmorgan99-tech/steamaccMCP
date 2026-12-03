# Steam MCP Server

A small, **read-only** [MCP](https://modelcontextprotocol.io) server for public Steam data. It never signs in to Steam and needs no password or API key. It reads the public Steam Community profile pages.

| Tool | What it does |
| --- | --- |
| `get_player_summary` | Profile name, online status, public/private |
| `get_library` | Owned games and playtime (top 20) from a public profile |

Both tools take an optional `steam_id` (17-digit Steam64 ID). If you leave it out, `STEAM_USER_ID` is used.

## Quick start (one block)

Add this to your MCP client config (Grok Bot, Claude Desktop, Cursor, …). Needs Node 20+.

```json
{
  "mcpServers": {
    "steam": {
      "command": "npx",
      "args": ["-y", "github:ronaldmorgan99-tech/steamaccMCP"],
      "env": { "STEAM_USER_ID": "YOUR_17_DIGIT_STEAM64_ID" }
    }
  }
}
```

That's it. `env` is optional: without it, just pass `steam_id` when you ask (for example "show the library for 7656119…").
Find your Steam64 ID at <https://steamid.io>. Your profile and game details must be set to **public**.

### From a clone

```bash
git clone https://github.com/ronaldmorgan99-tech/steamaccMCP && cd steamaccMCP
npm install
npm start            # stdio MCP server (same as the npx command)
```

Optional: copy `.env.example` to `.env` to set `STEAM_USER_ID` once.

## Remote / URL clients (HTTP)

```bash
npm run start:http   # or: npx -y github:ronaldmorgan99-tech/steamaccMCP --http
```

Listens on `http://localhost:3000` (change with `PORT`):

- Streamable HTTP (recommended): `http://localhost:3000/mcp`
- Legacy SSE: `http://localhost:3000/mcp/sse`
- Health check: `/healthz`
- Mock OAuth discovery/authorize/token endpoints (for clients that insist on OAuth; they hand out fake tokens and protect nothing)

To use it from a cloud client, expose the port over HTTPS (for example a tunnel) and set `APP_URL` to that public URL.

## Development

```bash
npm run dev     # HTTP server + React status page with hot reload
npm run lint    # type-check
npm test        # end-to-end tests over stdio, Streamable HTTP and SSE (uses a local fake of Steam, never real Steam)
npm run build   # build the status page into dist/
```

## Troubleshooting

- **"No valid Steam ID"**: pass `steam_id` or set `STEAM_USER_ID` to a 17-digit Steam64 ID (not your username).
- **"No games found"**: the profile or its *Game details* privacy setting isn't public.
- **Old `python main.py` instructions**: ignore them; this is a Node/TypeScript project.

## License

MIT

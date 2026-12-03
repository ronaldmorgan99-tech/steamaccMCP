import axios from 'axios';

export interface SteamSummary {
  personaname: string | null;
  personastate: string | null;
  avatar: string | null;
  is_private: boolean;
}

export interface SteamGame {
  appid: number;
  name: string;
  playtime_forever: number;
  playtime_2weeks: number;
}

export const DEFAULT_STEAM_COMMUNITY_URL = 'https://steamcommunity.com/profiles';

/**
 * Read-only client for the PUBLIC Steam Community XML pages.
 * It never logs in, never sends credentials and needs no API key.
 * STEAM_COMMUNITY_URL can override the base URL (used by the tests to point at a local mock).
 */
export class SteamClient {
  private readonly steamId: string;
  private readonly baseUrl: string;

  constructor(steamId: string, baseUrl: string = process.env.STEAM_COMMUNITY_URL || DEFAULT_STEAM_COMMUNITY_URL) {
    const cleanedId = steamId.trim();
    if (!/^\d{17}$/.test(cleanedId)) {
      throw new Error('Steam IDs must be 17-digit Steam64 values.');
    }
    this.steamId = cleanedId;
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  /** Returns null when the profile does not exist or Steam is unreachable. */
  async getPlayerSummary(): Promise<SteamSummary | null> {
    const url = `${this.baseUrl}/${this.steamId}/?xml=1`;

    try {
      const response = await axios.get(url, { timeout: 10000, responseType: 'text', transformResponse: (d) => d });
      const xml = String(response.data ?? '');

      const steamID = tag(xml, 'steamID');
      if (!steamID || /<error>/i.test(xml)) {
        return null; // "The specified profile could not be found."
      }

      return {
        personaname: steamID,
        personastate: tag(xml, 'onlineState'),
        avatar: tag(xml, 'avatarFull'),
        is_private: (tag(xml, 'privacyState') || 'private') !== 'public'
      };
    } catch (_error) {
      return null;
    }
  }

  /** Returns [] when the profile is private, empty, or Steam is unreachable. */
  async getOwnedGames(): Promise<SteamGame[]> {
    const url = `${this.baseUrl}/${this.steamId}/games/?tab=all&xml=1`;

    try {
      const response = await axios.get(url, { timeout: 10000, responseType: 'text', transformResponse: (d) => d });
      const xml = String(response.data ?? '');
      const games: SteamGame[] = [];

      for (const match of xml.matchAll(/<game>([\s\S]*?)<\/game>/g)) {
        const content = match[1];
        const appid = tag(content, 'appID');
        const name = tag(content, 'name');

        if (appid && name) {
          games.push({
            appid: Number.parseInt(appid, 10),
            name,
            playtime_forever: hours(tag(content, 'hoursOnRecord')) * 60,
            playtime_2weeks: hours(tag(content, 'hoursLast2Weeks')) * 60
          });
        }
      }

      return games;
    } catch (_error) {
      return [];
    }
  }
}

function tag(xml: string, name: string): string | null {
  const match = xml.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))</${name}>`));
  const value = match ? (match[1] ?? match[2]) : null;
  return value && value.trim() ? value.trim() : null;
}

function hours(value: string | null): number {
  const parsed = Number.parseFloat((value || '0').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

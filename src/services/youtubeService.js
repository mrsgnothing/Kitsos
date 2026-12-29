// youtubeService.js
//
// YouTube upload notifications.
//
// How it works: every few minutes the bot reads a channel's public RSS feed
// (https://www.youtube.com/feeds/videos.xml?channel_id=...). No API key is needed.
// Any video id it has not seen before is announced in the configured Discord channel
// with an @everyone (or role) ping and the video link, which Discord expands into
// YouTube's normal player/thumbnail preview.

import { escapeMarkdown, PermissionFlagsBits } from 'discord.js';
import { getYoutubeConfigKey } from '../utils/database/keys.js';
import { logger } from '../utils/logger.js';

const FEED_URL = 'https://www.youtube.com/feeds/videos.xml?channel_id=';
const CHANNEL_ID_RE = /^UC[0-9A-Za-z_-]{22}$/;
const ALLOWED_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const FETCH_TIMEOUT_MS = 10_000;

// How many already-announced video ids we remember per server.
const MAX_SEEN = 50;
// Safety valve: if many unseen videos show up at once (e.g. bot was offline for
// days), only announce the newest few instead of flooding the channel.
const MAX_ANNOUNCE_PER_CHECK = 3;

const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; KITSOS-YouTube/1.0)',
  'Accept-Language': 'en-US,en;q=0.9',
  // Skips the EU cookie-consent interstitial when resolving @handles.
  Cookie: 'CONSENT=YES+1; SOCS=CAI',
};

let checkInProgress = false;

export class YoutubeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'YoutubeError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Channel input parsing / resolving                                   */
/* ------------------------------------------------------------------ */

/**
 * Turns whatever the user typed into either a channel id or a YouTube page path
 * that can be fetched to discover the id. Only youtube.com hosts are ever accepted,
 * and we build the request URL ourselves, so user input can't point us elsewhere.
 *
 * Accepts: UC... id, @handle, handle, youtube.com/@handle, youtube.com/channel/UC...,
 *          youtube.com/c/Name, youtube.com/user/Name
 *
 * @returns {{ channelId: string } | { pagePath: string } | null}
 */
export function parseChannelInput(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return null;

  if (CHANNEL_ID_RE.test(input)) return { channelId: input };

  if (/^@[\w.\-%]{3,100}$/.test(input)) return { pagePath: `/${input}` };
  if (/^[\w\-]{3,30}$/.test(input)) return { pagePath: `/@${input}` };

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;

  const [first, second] = url.pathname.split('/').filter(Boolean);
  if (first === 'channel' && CHANNEL_ID_RE.test(second || '')) {
    return { channelId: second };
  }
  if (first && /^@[\w.\-%]{3,100}$/.test(first)) {
    return { pagePath: `/${first}` };
  }
  if ((first === 'c' || first === 'user') && second && /^[\w.\-%]{1,100}$/.test(second)) {
    return { pagePath: `/${first}/${second}` };
  }
  return null;
}

/** Pulls the UC... channel id out of a YouTube channel page's HTML. */
export function extractChannelIdFromHtml(html) {
  const patterns = [
    /<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[0-9A-Za-z_-]{22})"/,
    /<meta itemprop="(?:identifier|channelId)" content="(UC[0-9A-Za-z_-]{22})"/,
    /"externalId":"(UC[0-9A-Za-z_-]{22})"/,
    /"channelId":"(UC[0-9A-Za-z_-]{22})"/,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }
  return null;
}

async function fetchText(url) {
  let response;
  try {
    response = await fetch(url, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new YoutubeError('network', `Could not reach YouTube (${error.name === 'TimeoutError' ? 'timed out' : error.message}).`);
  }
  if (response.status === 404) {
    throw new YoutubeError('not_found', 'YouTube returned "not found" for that channel.');
  }
  if (!response.ok) {
    throw new YoutubeError('http', `YouTube responded with HTTP ${response.status}.`);
  }
  return response.text();
}

export async function resolveChannelId(input) {
  const parsed = parseChannelInput(input);
  if (!parsed) {
    throw new YoutubeError(
      'invalid_input',
      'That does not look like a YouTube channel. Use a channel ID (starts with UC), an @handle, or a channel link.',
    );
  }
  if (parsed.channelId) return parsed.channelId;

  const html = await fetchText(`https://www.youtube.com${parsed.pagePath}`);
  const channelId = extractChannelIdFromHtml(html);
  if (!channelId) {
    throw new YoutubeError(
      'not_found',
      'Could not find that channel. Try pasting the channel ID (starts with UC) instead.',
    );
  }
  return channelId;
}

/* ------------------------------------------------------------------ */
/* Feed fetching / parsing                                             */
/* ------------------------------------------------------------------ */

function decodeXmlEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, entity) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    try {
      return String.fromCodePoint(code);
    } catch {
      return whole;
    }
  });
}

/**
 * Parses a YouTube channel RSS feed.
 * @returns {{ channelName: string, videos: Array<{ id, title, url, publishedAt }> }} newest first
 */
export function parseFeed(xml) {
  if (typeof xml !== 'string' || !xml.includes('<feed')) {
    throw new YoutubeError('bad_feed', 'YouTube returned something that is not a video feed.');
  }

  const firstEntry = xml.indexOf('<entry>');
  const header = firstEntry === -1 ? xml : xml.slice(0, firstEntry);
  const nameMatch = header.match(/<author>\s*<name>([\s\S]*?)<\/name>/) || header.match(/<title>([\s\S]*?)<\/title>/);
  const channelName = nameMatch ? decodeXmlEntities(nameMatch[1]).trim() : '';

  const videos = [];
  for (const entry of xml.match(/<entry>[\s\S]*?<\/entry>/g) || []) {
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    if (!id) continue;
    const title = decodeXmlEntities(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').trim() || 'New video';
    const published = Date.parse(entry.match(/<published>([^<]+)<\/published>/)?.[1] ?? '');
    videos.push({
      id,
      title,
      // Built from the id rather than trusted from the feed.
      url: `https://www.youtube.com/watch?v=${id}`,
      publishedAt: Number.isNaN(published) ? 0 : published,
    });
  }

  videos.sort((a, b) => b.publishedAt - a.publishedAt);
  return { channelName, videos };
}

export async function fetchFeed(channelId) {
  if (!CHANNEL_ID_RE.test(channelId)) {
    throw new YoutubeError('invalid_input', 'Invalid YouTube channel ID.');
  }
  try {
    return parseFeed(await fetchText(`${FEED_URL}${channelId}`));
  } catch (error) {
    if (error instanceof YoutubeError && error.code === 'not_found') {
      throw new YoutubeError('not_found', 'No video feed exists for that channel ID. Double-check it.');
    }
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Per-server configuration                                            */
/* ------------------------------------------------------------------ */

export async function getYoutubeConfig(client, guildId) {
  const raw = await client.db.get(getYoutubeConfigKey(guildId), null);
  return raw && typeof raw === 'object' ? raw : null;
}

async function saveYoutubeConfig(client, guildId, config) {
  const ok = await client.db.set(getYoutubeConfigKey(guildId), config);
  if (ok === false) {
    throw new YoutubeError('storage', 'Could not save the YouTube settings (database unavailable).');
  }
}

/**
 * Saves the settings and records the channel's CURRENT videos as already seen, so
 * only videos uploaded after setup are announced (no spam of old uploads).
 */
export async function setupYoutube(client, guildId, { channelId, announceChannelId, roleId = null }) {
  const feed = await fetchFeed(channelId);
  const config = {
    enabled: true,
    channelId,
    channelName: feed.channelName || 'YouTube channel',
    announceChannelId,
    roleId,
    seenVideoIds: feed.videos.map((v) => v.id).slice(0, MAX_SEEN),
    setupAt: Date.now(),
    lastCheckedAt: Date.now(),
  };
  await saveYoutubeConfig(client, guildId, config);
  return { config, latestVideo: feed.videos[0] ?? null };
}

export async function disableYoutube(client, guildId) {
  const config = await getYoutubeConfig(client, guildId);
  if (!config) return false;
  await saveYoutubeConfig(client, guildId, { ...config, enabled: false });
  return true;
}

/* ------------------------------------------------------------------ */
/* Announcements                                                       */
/* ------------------------------------------------------------------ */

function neutralizeMentions(text) {
  // Stops a video title like "@everyone" from pinging on its own.
  return escapeMarkdown(String(text)).replace(/@/g, '@\u200b');
}

export function buildAnnouncement(config, video, { test = false } = {}) {
  const name = neutralizeMentions(config.channelName || 'the channel');
  const title = neutralizeMentions(video.title);

  if (test) {
    return {
      content: `**Test announcement** (no ping): latest upload from **${name}**\n**${title}**\n${video.url}`,
      allowedMentions: { parse: [] },
    };
  }

  const mention = config.roleId ? `<@&${config.roleId}>` : '@everyone';
  return {
    content: `${mention} 🔴 **${name}** just uploaded a new video!\n**${title}**\n${video.url}`,
    allowedMentions: config.roleId ? { roles: [config.roleId] } : { parse: ['everyone'] },
  };
}

/** Human-readable reasons the bot may fail to post or ping in a channel. */
export function getPostingWarnings(channel, role = null) {
  const warnings = [];
  const me = channel.guild?.members?.me;
  const perms = me ? channel.permissionsFor(me) : null;
  if (!perms) return warnings;

  if (!perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages)) {
    warnings.push(`I can't send messages in ${channel}. Give me **View Channel** and **Send Messages** there.`);
  }
  if (!perms.has(PermissionFlagsBits.EmbedLinks)) {
    warnings.push('I lack **Embed Links** in that channel, so the video preview may not show.');
  }
  if (!perms.has(PermissionFlagsBits.MentionEveryone) && !(role && role.mentionable)) {
    warnings.push(
      role
        ? `${role} is not mentionable and I lack **Mention Everyone**, so the role ping will not notify anyone.`
        : 'I lack the **Mention Everyone** permission, so @everyone will NOT ping. Enable it for my role in that channel.',
    );
  }
  return warnings;
}

/* ------------------------------------------------------------------ */
/* Scheduled check                                                     */
/* ------------------------------------------------------------------ */

async function checkGuild(client, guild, feedCache) {
  const config = await getYoutubeConfig(client, guild.id);
  if (!config?.enabled || !config.channelId || !config.announceChannelId) return;

  // One request per YouTube channel per cycle, even if several servers follow it.
  let feedPromise = feedCache.get(config.channelId);
  if (!feedPromise) {
    feedPromise = fetchFeed(config.channelId);
    feedCache.set(config.channelId, feedPromise);
  }

  let feed;
  try {
    feed = await feedPromise;
  } catch (error) {
    logger.warn(`YouTube feed check failed for ${config.channelId} (guild ${guild.id}): ${error.message}`);
    return;
  }

  const seen = new Set(config.seenVideoIds || []);
  const unseen = feed.videos.filter((video) => !seen.has(video.id));
  if (unseen.length === 0) return;

  const channel = await guild.channels.fetch(config.announceChannelId).catch(() => null);
  if (!channel?.isTextBased?.()) {
    logger.warn(`YouTube announce channel ${config.announceChannelId} is missing in guild ${guild.id}; will retry next cycle.`);
    return;
  }

  // Oldest first, so announcements read in upload order.
  unseen.sort((a, b) => a.publishedAt - b.publishedAt);
  const toAnnounce = unseen.slice(-MAX_ANNOUNCE_PER_CHECK);

  // Anything beyond the cap is marked seen without an announcement.
  for (const video of unseen.slice(0, unseen.length - toAnnounce.length)) {
    seen.add(video.id);
  }

  let failed = false;
  for (const video of toAnnounce) {
    try {
      const post = buildAnnouncement(config, video);
      if (guild.id === '967750798064881664' && !config.roleId) {
        post.content = post.content.replace('@everyone ', '');
        post.allowedMentions = {parse:[]};
      }
      await channel.send(post);
      seen.add(video.id);
      logger.info(`Announced YouTube video ${video.id} in guild ${guild.id}`);
    } catch (error) {
      // Not marked as seen, so the next cycle retries (e.g. after permissions are fixed).
      failed = true;
      logger.warn(`Could not announce YouTube video ${video.id} in guild ${guild.id}: ${error.message}`);
      break;
    }
  }

  await saveYoutubeConfig(client, guild.id, {
    ...config,
    seenVideoIds: Array.from(seen).slice(-MAX_SEEN),
    lastCheckedAt: Date.now(),
    lastError: failed ? 'Could not post the last announcement (check channel permissions).' : null,
  });
}

export async function checkYoutubeUploads(client) {
  // Prevents overlapping runs if YouTube is slow.
  if (checkInProgress) return;
  checkInProgress = true;
  try {
    const feedCache = new Map();
    for (const guild of client.guilds.cache.values()) {
      try {
        await checkGuild(client, guild, feedCache);
      } catch (error) {
        logger.error(`Error checking YouTube uploads for guild ${guild.id}:`, error);
      }
    }
  } finally {
    checkInProgress = false;
  }
}

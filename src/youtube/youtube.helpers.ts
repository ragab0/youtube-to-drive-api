import { youtube_v3 } from 'googleapis';

type Thumbs = youtube_v3.Schema$ThumbnailDetails | undefined | null;

/**
 * Picks the best available thumbnail URL IF ANY;
 */
export function pickThumbnail(t: Thumbs): string | undefined {
  return (
    t?.maxres?.url ??
    t?.standard?.url ??
    t?.high?.url ??
    t?.medium?.url ??
    t?.default?.url ??
    undefined
  );
}

/**
 * Parses ISO 8601 duration (e.g., PT1H2M3S) into total seconds;
 */
export function parseDuration(iso?: string | null): number | undefined {
  if (!iso) return undefined;
  const m = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return undefined;
  const [, d = 0, h = 0, min = 0, s = 0] = m.map((v) => (v ? Number(v) : 0));
  return d * 86400 + h * 3600 + min * 60 + s;
}

/**
 * Maps a YouTube API video object to our internal video representation;
 */
export function toVideo(v: youtube_v3.Schema$Video, index?: number) {
  return {
    id: v.id!,
    title: v.snippet?.title,
    thumbnail: pickThumbnail(v.snippet?.thumbnails),
    duration: parseDuration(v.contentDetails?.duration),
    url: `https://www.youtube.com/watch?v=${v.id}`,
    index,
  };
}

/**
 * Extracts videoId and playlistId from a YouTube URL;
 */
export function parseYoutubeUrl(url: string): {
  videoId?: string;
  playlistId?: string;
} {
  let u: URL;
  try {
    u = new URL(url.startsWith('http') ? url : `https://${url}`);
  } catch {
    return {};
  }

  const host = u.hostname.replace(/^www\.|^m\.|^music\./, '');
  let videoId: string | undefined;

  if (host === 'youtu.be') {
    videoId = u.pathname.slice(1) || undefined;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    videoId = u.searchParams.get('v') ?? undefined;
    const m = u.pathname.match(/^\/(shorts|embed|live|v|e)\/([\w-]{11})/);
    if (!videoId && m) videoId = m[2];
  }

  const playlistId = u.searchParams.get('list') ?? undefined;
  return { videoId, playlistId };
}

export function normalizeUrl(url: string): string {
  if (!url || typeof url !== 'string') return url;
  const input = url.trim();
  if (!input) return url;

  // If it's already a canonical full URL (what we return from getInfo), just return it
  if (
    input.startsWith('https://www.youtube.com/watch?v=') ||
    input.startsWith('https://www.youtube.com/playlist?list=')
  )
    return input;

  const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

  // ── 1. Raw video ID (exactly 11 chars) ──────────────────────
  if (VIDEO_ID.test(input)) {
    return `https://www.youtube.com/watch?v=${input}`;
  }

  // ── 2. Raw playlist ID ──────────────────────────────────────
  // Covers PL, UU (uploads), LL (likes), FL (favorites), OL, WL (watch later),
  // TL, UL, PU (public uploads), IV, VL, SE (search).
  // NOTE: "UC..." is a channel ID, intentionally excluded.
  // NOTE: "RD..." radio/mix IDs are intentionally excluded — they're infinite.
  if (/^(PL|UU|LL|FL|OL|WL|TL|UL|PU|IV|VL|SE)[A-Za-z0-9_-]{10,}$/.test(input)) {
    return `https://www.youtube.com/playlist?list=${input}`;
  }

  // ── 3. Parse as URL ─────────────────────────────────────────
  let parsed: URL;
  try {
    parsed = new URL(input.startsWith('http') ? input : `https://${input}`);
  } catch {
    return url;
  }

  const host = parsed.hostname
    .replace(/^www\./, '')
    .replace(/^m\./, '')
    .replace(/^music\./, '')
    .toLowerCase();
  const path = parsed.pathname;
  const params = parsed.searchParams;

  // ── 4. youtu.be/ID ──────────────────────────────────────────
  if (host === 'youtu.be') {
    const videoId = path.slice(1).split('/')[0];
    if (VIDEO_ID.test(videoId)) {
      // Playlist context (if any) is dropped on purpose — see note below.
      return `https://www.youtube.com/watch?v=${videoId}`;
    }
    return input;
  }

  // ── 5. youtube.com / youtube-nocookie.com ───────────────────
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') {
    return input; // unknown host — leave untouched
  }

  // Path-based video forms: /shorts/ID, /live/ID, /embed/ID, /v/ID, /e/ID
  const pathMatch = path.match(
    /^\/(shorts|live|embed|v|e)\/([A-Za-z0-9_-]{11})(?:\/|$)/,
  );
  if (pathMatch) {
    return `https://www.youtube.com/watch?v=${pathMatch[2]}`;
  }

  const v = params.get('v');
  const list = params.get('list');

  // Video wins over playlist context (per your canonical form)
  if (v && VIDEO_ID.test(v)) {
    return `https://www.youtube.com/watch?v=${v}`;
  }

  // Playlist (e.g. /playlist?list=PL… or /watch?list=PL… with no v)
  if (list && /^[A-Za-z0-9_-]+$/.test(list)) {
    return `https://www.youtube.com/playlist?list=${list}`;
  }

  // Anything else (channels, home, search, …) — leave as-is
  return input;
}

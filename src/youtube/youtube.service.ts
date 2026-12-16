import {
  Injectable,
  Logger,
  Inject,
  BadRequestException,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { youtube_v3 } from 'googleapis';
import { Readable, PassThrough } from 'stream';
import { spawn } from 'child_process';
import { YOUTUBE_CLIENT } from './youtube.constants.js';
import { normalizeUrl, parseYoutubeUrl, toVideo } from './youtube.helpers.js';

@Injectable()
export class YoutubeService implements OnModuleInit {
  private readonly logger = new Logger(YoutubeService.name);

  constructor(
    @Inject(YOUTUBE_CLIENT) private readonly youtube: youtube_v3.Youtube,
  ) {}

  // Log the installed yt-dlp version at boot so deployments make it obvious
  // which extractor build is running (YouTube breaks older versions often).
  async onModuleInit() {
    await this.logYtDlpVersion();
  }

  private logYtDlpVersion(): Promise<void> {
    return new Promise((resolve) => {
      const child = spawn('yt-dlp', ['--version']);
      let out = '';

      child.stdout.on('data', (data) => (out += data.toString()));
      child.on('error', (err) => {
        this.logger.warn(`Could not determine yt-dlp version: ${err.message}`);
        resolve();
      });
      child.on('close', (code) => {
        if (code === 0) {
          this.logger.log(`yt-dlp version: ${out.trim()}`);
        } else {
          this.logger.warn(`yt-dlp --version exited with code ${code}`);
        }
        resolve();
      });
    });
  }

  private async fetchVideos(ids: string[]) {
    // SPLIT BIG lists into batches consisting of 50 items and each batch as a request (youtube V3 LIMIT)
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));

    const responses = await Promise.all(
      chunks.map((chunk) =>
        this.youtube.videos.list({
          part: ['snippet', 'contentDetails'],
          id: chunk,
          maxResults: 50,
          fields:
            'items(id,snippet(title,thumbnails),contentDetails(duration))',
        }),
      ),
    );

    return responses.flatMap((r) => r.data.items ?? []);
  }

  async getInfo(url: string) {
    this.logger.log(`Fetching info for original url: ${url}`);

    const { videoId, playlistId } = parseYoutubeUrl(url);

    // 01] If single video
    if (videoId) {
      const [video] = await this.fetchVideos([videoId]);
      if (!video) throw new NotFoundException('Video not found or is private');
      return { type: 'video', ...toVideo(video) };
    }

    // 02] If playlist ID
    if (playlistId) {
      const plRes = await this.youtube.playlists.list({
        part: ['snippet'],
        id: [playlistId],
        fields: 'items(snippet(title))',
      });
      const playlist = plRes.data.items?.[0]; // get the playlist item with snippet obj;
      if (!playlist)
        throw new NotFoundException('Playlist not found or is private');

      // Collect all video IDs (50 per page)
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const res = await this.youtube.playlistItems.list({
          part: ['contentDetails'],
          playlistId,
          maxResults: 50,
          pageToken,
          fields: 'nextPageToken,items(contentDetails(videoId))',
        });
        // get playlist videos once (maxed to 50 in first iteration) with only their ID as the payload
        // & returns page of next 50 if any and then continue loop;
        for (const item of res.data.items ?? []) {
          if (item.contentDetails?.videoId)
            ids.push(item.contentDetails.videoId);
        }
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);

      // fetch each batch & fills in our schema
      const videos = await this.fetchVideos(ids);
      const byId = new Map(videos.map((v) => [v.id!, v]));

      return {
        type: 'playlist',
        url: `https://www.youtube.com/playlist?list=${playlistId}`,
        title: playlist.snippet?.title,
        videos: ids
          .map((id) => byId.get(id))
          .filter((v): v is youtube_v3.Schema$Video => !!v)
          .map((v, index) => toVideo(v, index)),
      };
    }

    // 03] If no video or playlist ID
    throw new BadRequestException('URL has no video or playlist ID');
  }

  getDownloadStream(
    url: string,
    onProgress?: (percent: number) => void,
  ): Readable {
    const normalizedUrl = normalizeUrl(url);
    const format =
      'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]';
    const args = [
      normalizedUrl,
      '--format',
      format,
      '--merge-output-format',
      'mp4',
      '--js-runtimes',
      'node',
      '--no-update',
      '-o',
      '-',
      '--extractor-args',
      'youtube:player_client=tv,mweb',
    ];

    if (onProgress) {
      args.push(
        '--newline',
        '--progress',
        '--progress-template',
        '%(progress._percent_str)s',
      );
    }

    const child = spawn('yt-dlp', args);
    const stream = new PassThrough();
    let stderr = '';

    // Pipe without auto-ending: we must inspect yt-dlp's exit code before
    // deciding whether the stream finished cleanly. Letting `pipe` end the
    // stream would make a failure with no output (e.g. HTTP 429/403) look like
    // an empty, successful download to the consumer.
    child.stdout.pipe(stream, { end: false });
    child.stderr.on('data', (data) => {
      const output = data.toString();
      stderr += output;

      if (onProgress) {
        // Look for progress like " 50.5%"
        const match = output.match(/(\d+\.\d+)%/);
        if (match) {
          const percent = parseFloat(match[1]);
          onProgress(percent);
        }
      }
    });

    // End the stream only on a clean exit; otherwise signal a hard failure so
    // the consumer aborts instead of uploading a truncated/empty file.
    child.on('close', (code) => {
      if (code !== 0) {
        const errorMsg = `yt-dlp exited with code ${code}. Stderr: ${stderr.trim()}`;
        this.logger.error(errorMsg);
        stream.destroy(new Error(errorMsg));
      } else {
        stream.end();
      }
    });

    child.on('error', (err) => {
      this.logger.error(`yt-dlp download process error: ${err.message}`);
      stream.destroy(err);
    });

    // Prevent process exit if no one is listening to the error yet
    stream.on('error', (err) => {
      this.logger.debug(
        `Stream error caught by internal listener: ${err.message}`,
      );
    });

    // Optional: kill yt-dlp if the client disconnects
    stream.on('close', () => {
      if (!child.killed) child.kill('SIGTERM');
    });

    return stream;
  }
}

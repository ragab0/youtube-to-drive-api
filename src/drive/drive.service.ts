import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, drive_v3 } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { CryptoService } from '../crypto.js';
import { User } from '../users/entities/user.entity.js';
import { Readable } from 'stream';

const RESUMABLE_ENDPOINT = 'https://www.googleapis.com/upload/drive/v3/files';
const UPLOAD_FIELDS = 'id,name,mimeType,size';
// Must be a multiple of 256 KiB (Google's requirement for non-final chunks).
const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_ATTEMPTS = 5;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

@Injectable()
export class GoogleDriveService {
  private readonly logger = new Logger(GoogleDriveService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly crypto: CryptoService,
  ) {}

  private getOAuth2Client(user: User): OAuth2Client {
    const client = new google.auth.OAuth2(
      this.config.getOrThrow<string>('GOOGLE_CLIENT_ID'),
      this.config.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
      this.config.getOrThrow<string>('OAUTH_REDIRECT_URI'),
    );

    if (!user.refreshToken) {
      throw new Error('User has no refresh token');
    }

    client.setCredentials({
      refresh_token: this.crypto.decrypt(user.refreshToken),
    });

    return client;
  }

  private getDrive(user: User): drive_v3.Drive {
    const auth = this.getOAuth2Client(user);
    return google.drive({ version: 'v3', auth });
  }

  /**
   * Resolves a path like '/Folder/Sub' to a Folder ID.
   * Creates folders if they don't exist.
   */
  async resolvePath(user: User, path: string): Promise<string> {
    const drive = this.getDrive(user);
    const parts = path.split('/').filter((p) => p.length > 0);
    let parentId = 'root';

    for (const part of parts) {
      const q = `name = '${part}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
      const res = await drive.files.list({
        q,
        fields: 'files(id, name)',
        spaces: 'drive',
      });

      if (res.data.files && res.data.files.length > 0) {
        parentId = res.data.files[0].id!;
      } else {
        const folderMetadata = {
          name: part,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId],
        };
        const folder = await drive.files.create({
          requestBody: folderMetadata,
          fields: 'id',
        });
        parentId = folder.data.id!;
      }
    }

    return parentId;
  }

  /**
   * Uploads a stream to Drive using the resumable upload protocol.
   *
   * The source (yt-dlp stdout) can stay silent for long stretches before it
   * emits any bytes, so a single-shot request would sit idle and get rejected
   * by Google's edge with a 408. Instead we buffer the source into fixed-size
   * chunks and only open a request once a chunk is ready, which also lets us
   * retry an individual chunk without restarting the whole download.
   */
  async uploadStream(
    user: User,
    folderId: string,
    fileName: string,
    stream: Readable,
    mimeType: string = 'video/mp4',
  ) {
    const auth = this.getOAuth2Client(user);
    const token = await this.getAccessToken(auth);

    const sessionUrl = await this.startResumableSession(
      token,
      { name: fileName, parents: [folderId] },
      mimeType,
    );

    let offset = 0;
    let result: any = null;

    try {
      for await (const chunk of this.readChunks(stream)) {
        const isFinal = chunk.length < CHUNK_SIZE;
        const total = isFinal ? offset + chunk.length : null;
        result = await this.sendChunk(sessionUrl, token, chunk, offset, total);
        offset += chunk.length;
      }

      // The stream ended exactly on a chunk boundary (or was empty): commit the
      // total size with a zero-byte final request.
      if (offset % CHUNK_SIZE === 0) {
        result = await this.sendChunk(
          sessionUrl,
          token,
          Buffer.alloc(0),
          offset,
          offset,
        );
      }
    } catch (err) {
      stream.destroy();
      throw err;
    }

    return result;
  }

  private async getAccessToken(auth: OAuth2Client): Promise<string> {
    const { token } = await auth.getAccessToken();
    if (!token) {
      throw new Error('Unable to obtain Google access token');
    }
    return token;
  }

  private async startResumableSession(
    token: string,
    metadata: Record<string, unknown>,
    mimeType: string,
  ): Promise<string> {
    const url = `${RESUMABLE_ENDPOINT}?uploadType=resumable&fields=${encodeURIComponent(UPLOAD_FIELDS)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
      },
      body: JSON.stringify(metadata),
    });

    if (!res.ok) {
      throw new Error(
        `Failed to start resumable upload (${res.status}): ${await res.text()}`,
      );
    }

    const location = res.headers.get('location');
    if (!location) {
      throw new Error(
        'Resumable upload session did not return a Location header',
      );
    }
    return location;
  }

  private async *readChunks(stream: Readable): AsyncGenerator<Buffer> {
    const parts: Buffer[] = [];
    let length = 0;

    const take = (n: number): Buffer => {
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts, length);
      parts.length = 0;
      length = 0;
      const head = all.subarray(0, n);
      if (all.length > n) {
        parts.push(all.subarray(n));
        length = all.length - n;
      }
      return head;
    };

    for await (const piece of stream) {
      const chunk = Buffer.isBuffer(piece) ? piece : Buffer.from(piece as any);
      parts.push(chunk);
      length += chunk.length;
      while (length >= CHUNK_SIZE) {
        yield take(CHUNK_SIZE);
      }
    }

    if (length > 0) {
      yield take(length);
    }
  }

  private async sendChunk(
    sessionUrl: string,
    token: string,
    chunk: Buffer,
    start: number,
    total: number | null,
  ): Promise<any> {
    const contentRange = this.buildContentRange(start, chunk.length, total);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let res: Response;
      try {
        res = await fetch(sessionUrl, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Range': contentRange,
          },
          body: chunk.length > 0 ? new Uint8Array(chunk) : undefined,
        });
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS) throw err;
        this.logger.warn(
          `Resumable upload network error (attempt ${attempt}/${MAX_ATTEMPTS}), retrying: ${(err as Error).message}`,
        );
        await this.sleep(this.retryDelay(attempt));
        continue;
      }

      if (res.status === 200 || res.status === 201) {
        return await res.json();
      }

      // 308 = chunk stored, upload not yet complete.
      if (res.status === 308) {
        return null;
      }

      if (RETRYABLE_STATUS.has(res.status) && attempt < MAX_ATTEMPTS) {
        this.logger.warn(
          `Resumable upload got ${res.status} (attempt ${attempt}/${MAX_ATTEMPTS}), retrying`,
        );
        await this.sleep(this.retryDelay(attempt, res.headers.get('retry-after')));
        continue;
      }

      throw new Error(`Upload chunk failed (${res.status}): ${await res.text()}`);
    }

    throw new Error('Upload chunk failed after retries');
  }

  private buildContentRange(
    start: number,
    length: number,
    total: number | null,
  ): string {
    // Zero-byte final request that only declares the total size.
    if (length === 0) {
      return `bytes */${total ?? '*'}`;
    }
    const end = start + length - 1;
    return `bytes ${start}-${end}/${total ?? '*'}`;
  }

  private retryDelay(attempt: number, retryAfter?: string | null): number {
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (!Number.isNaN(seconds)) {
        return seconds * 1000;
      }
    }
    const base = Math.min(2 ** attempt * 500, 8000);
    return base + Math.random() * 250;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

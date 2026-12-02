import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { OAuth2Client } from 'google-auth-library';
import { Repository } from 'typeorm';
import { createHash } from 'node:crypto';
import { User } from '../users/entities/user.entity.js';
import { CryptoService } from '../crypto.js';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly client: OAuth2Client;

  constructor(
    private readonly config: ConfigService,
    private readonly crypto: CryptoService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    this.client = new OAuth2Client(
      this.config.getOrThrow<string>('GOOGLE_CLIENT_ID'),
      this.config.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
      this.config.getOrThrow<string>('OAUTH_REDIRECT_URI'),
    );
  }

  getGoogleAuthUrl(state: string) {
    return this.client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/drive.file',
      ],
      state,
    });
  }

  async authenticate(code: string) {
    const redirectUri = this.config.get<string>('OAUTH_REDIRECT_URI');
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    const codeFp = createHash('sha256').update(code).digest('hex').slice(0, 12);
    this.logger.log(
      `[oauth:token] exchanging codeFp=${codeFp} codeLen=${code.length} redirect_uri=${redirectUri} clientId=${clientId}`,
    );

    const { tokens } = await this.client.getToken(code).catch((err: Error) => {
      this.logger.error(
        `[oauth:token] exchange FAILED codeFp=${codeFp} redirect_uri=${redirectUri} reason=${err.message}`,
        err.stack,
      );
      throw err;
    });
    this.logger.log(
      `[oauth:token] exchange OK codeFp=${codeFp} hasIdToken=${!!tokens.id_token} scope=${tokens.scope ?? 'none'}`,
    );

    if (!tokens.id_token) {
      throw new BadRequestException('Google did not return an identity');
    }

    if (!tokens.scope?.includes('drive.file')) {
      throw new BadRequestException('Drive permission was not granted');
    }

    const ticket = await this.client.verifyIdToken({
      idToken: tokens.id_token,
      audience: this.config.getOrThrow<string>('GOOGLE_CLIENT_ID'),
    });

    const payload = ticket.getPayload();
    if (!payload || !payload.sub || !payload.email) {
      throw new BadRequestException('Invalid ID token payload');
    }

    const email = payload.email.toLowerCase();

    let user = await this.users.findOneBy({ googleSub: payload.sub });

    if (!user) {
      user = this.users.create({
        googleSub: payload.sub,
        email,
      });
    }

    if (tokens.refresh_token) {
      user.refreshToken = this.crypto.encrypt(tokens.refresh_token);
    }

    await this.users.save(user);

    return user;
  }

  async findUserById(id: string) {
    return this.users.findOneBy({ id });
  }
}

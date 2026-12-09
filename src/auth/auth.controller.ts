import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { AuthService } from './auth.service.js';
import { ConfigService } from '@nestjs/config';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  /** The list of permitted frontend origins, normalized to their origin form */
  private allowedFrontendOrigins(): string[] {
    return (this.config.get<string[]>('FRONTEND_URL') ?? []).map((url) => {
      try {
        return new URL(url).origin;
      } catch {
        return url.replace(/\/+$/, '');
      }
    });
  }

  /** Resolve which allowed frontend origin the user is signing in from */
  private resolveFrontendOrigin(req: Request): string {
    const allowed = this.allowedFrontendOrigins();
    const source = req.headers.referer ?? req.headers.origin;

    if (source) {
      try {
        const origin = new URL(source).origin;
        if (allowed.includes(origin)) return origin;
      } catch {
        // ignore malformed header values
      }
    }

    return allowed[0] ?? '/';
  }

  @ApiOperation({ summary: 'Initiate Google OAuth login flow' })
  @Get('google')
  login(@Req() req: Request, @Res() res: Response) {
    const state = randomBytes(16).toString('hex');
    (req as any).session.oauth_state = state;
    // Remember which allowed frontend started this flow so we can send the user back to it
    const origin = this.resolveFrontendOrigin(req);
    (req as any).session.oauth_origin = origin;
    res.redirect(this.authService.getGoogleAuthUrl(state));
  }

  @ApiOperation({ summary: 'Google OAuth callback handler' })
  @ApiQuery({ name: 'code', description: 'Authorization code from Google' })
  @ApiQuery({ name: 'state', description: 'CSRF protection state' })
  @Get('google/callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const savedState = (req as any).session?.oauth_state;
    this.logger.log(
      `[oauth:callback] host=${req.headers.host} proto=${req.protocol} xfp=${req.headers['x-forwarded-proto']} cookieIn=${!!req.headers.cookie} state=${state} saved=${savedState ?? 'none'} match=${state === savedState}`,
    );
    if (!state || state !== savedState) {
      throw new BadRequestException('Invalid OAuth state');
    }

    const user = await this.authService.authenticate(code);

    delete (req as any).session.oauth_state;
    (req as any).session.userId = user.id;

    // Send the user back to the frontend origin they started from, validated
    // against the allow-list. Falls back to the first FRONTEND_URL.
    const redirectTo = (req as any).session.oauth_origin;
    delete (req as any).session.oauth_origin;
    res.redirect(redirectTo ?? this.allowedFrontendOrigins()[0] ?? '/');
  }

  @ApiOperation({ summary: 'Logout the current user' })
  @ApiResponse({ status: 204, description: 'Successfully logged out' })
  @Post('logout')
  logout(@Req() req: Request, @Res() res: Response) {
    (req as any).session = null;
    res.status(204).send();
  }

  @ApiOperation({ summary: 'Get current authenticated user information' })
  @ApiResponse({
    status: 200,
    description: 'User info or unauthenticated status',
  })
  @Get('me')
  async me(@Req() req: Request) {
    this.logger.log(
      `Checking /me. Session ID present: ${!!(req as any).session?.userId}`,
    );
    this.logger.debug(
      `Cookies received: ${JSON.stringify(req.headers.cookie)}`,
    );

    const userId = (req as any).session?.userId;
    if (!userId) return { authenticated: false };

    const user = await this.authService.findUserById(userId);
    if (!user) {
      this.logger.warn(`User ID ${userId} in session not found in DB`);
      (req as any).session = null;
      return { authenticated: false };
    }

    return {
      authenticated: true,
      email: user.email,
    };
  }
}

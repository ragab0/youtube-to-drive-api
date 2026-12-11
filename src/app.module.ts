import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConditionalModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { ConfigModule as AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { detectDbProvider } from './database/database.utils.js';
import { YoutubeModule } from './youtube/youtube.module.js';
import { HealthModule } from './health/health.module.js';
import { BullModule } from '@nestjs/bullmq';
import { JobsModule } from './jobs/jobs.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    AppConfigModule,

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = new URL(config.getOrThrow<string>('REDIS_URL'));

        // Upstash endpoints are TLS-only, so force TLS even if the URL was
        const useTls =
          redisUrl.protocol === 'rediss:' ||
          redisUrl.hostname.endsWith('.upstash.io');

        return {
          connection: {
            host: redisUrl.hostname,
            port: Number(redisUrl.port) || 6379,
            username: redisUrl.username
              ? decodeURIComponent(redisUrl.username)
              : undefined,
            password: redisUrl.password
              ? decodeURIComponent(redisUrl.password)
              : undefined,
            ...(useTls ? { tls: {} } : {}),
          },
        };
      },
    }),

    ConditionalModule.registerWhen(
      HealthModule,
      (env) => true || env.NODE_ENV !== 'production',
    ),
    // ObserveModule.forRootAsync({
    //   inject: [ConfigService],
    //   useFactory: (config: ConfigService) => ({
    //     appKey: config.get<string>('OBSERVE_APP_KEY'),
    //     appSecret: config.get<string>('OBSERVE_APP_SECRET'),
    //     serviceId: 'yt-2-drive',
    //   }),
    // }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
          ],
          transport:
            config.get<string>('NODE_ENV') !== 'production'
              ? { target: 'pino-pretty' }
              : undefined,
        },
      }),
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const databaseUrl = config.getOrThrow<string>('DATABASE_URL');
        return {
          type: 'postgres',
          url: databaseUrl,
          autoLoadEntities: true,
          synchronize: true || config.get<string>('NODE_ENV') === 'development',
          ssl:
            detectDbProvider(databaseUrl) === 'neon'
              ? { rejectUnauthorized: false }
              : false,
        };
      },
    }),
    DatabaseModule,
    YoutubeModule,
    AuthModule,
    UsersModule,
    JobsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { DOWNLOAD_QUEUE, DownloadJobData } from '../jobs.constants.js';
import { YoutubeService } from '../../youtube/youtube.service.js';
import { GoogleDriveService } from '../../drive/drive.service.js';
import { UsersService } from '../../users/users.service.js';
import { DownloadHistory } from '../../users/entities/history.entity.js';
import { VideoDownloadResultDto } from '../../youtube/dto/youtube-download.dto.js';

@Processor(DOWNLOAD_QUEUE)
export class DownloadProcessor extends WorkerHost {
  private readonly logger = new Logger(DownloadProcessor.name);

  constructor(
    private readonly youtubeService: YoutubeService,
    private readonly driveService: GoogleDriveService,
    private readonly usersService: UsersService,
    @InjectRepository(DownloadHistory)
    private readonly historyRepo: Repository<DownloadHistory>,
  ) {
    super();
  }

  async process(job: Job<DownloadJobData>): Promise<any> {
    const { videos, path, userId } = job.data;
    const user = await this.usersService.getById(userId);
    // We operate outside the standard HTTP request-response cycle, we've to fetch user

    if (!user) {
      throw new Error(`User ${userId} not found`);
    }

    // Resolve the Drive folder ID
    const folderId = await this.driveService.resolvePath(user, path);

    // Get existing history for ONLY these videos in this folder to skip duplicates
    const videoIds = videos.map((v) => v.id);
    const existingHistory = await this.historyRepo.find({
      where: {
        userId: user.id,
        driveFolderId: folderId,
        videoId: In(videoIds),
      },
      select: { videoId: true },
    });
    const archivedIds = existingHistory.map((h) => h.videoId);

    const results: VideoDownloadResultDto[] = [];
    let processedCount = 0;

    for (const video of videos) {
      try {
        if (archivedIds.includes(video.id)) {
          this.logger.log(
            `Skipping video ${video.id} (already downloaded to this folder)`,
          );
          results.push({
            ...video,
            status: 'skipped',
          });
          processedCount++;
          await job.updateProgress({
            percent: Math.round((processedCount / videos.length) * 100),
            currentVideoId: video.id,
            videoPercent: 100,
            processed: results,
          });
          continue;
        }

        this.logger.log(`Starting download for ${video.title} to Drive...`);

        const stream = this.youtubeService.getDownloadStream(
          video.url,
          async (percent) => {
            // Update progress for current video
            const totalProgress =
              (processedCount / videos.length) * 100 + percent / videos.length;

            await job.updateProgress({
              percent: Math.round(totalProgress),
              currentVideoId: video.id,
              videoPercent: Math.round(percent),
              processed: results,
            });
          },
        );

        // Add index to title if it exists
        const displayTitle =
          video.index !== undefined
            ? `${String(video.index).padStart(2, '0')} - ${video.title}`
            : video.title;

        const fileName = `${displayTitle}.mp4`.replace(/[<>:"/\\|?*]/g, '_');

        const driveFile = await this.driveService.uploadStream(
          user,
          folderId,
          fileName,
          stream,
        );

        // Save to History
        try {
          await this.historyRepo.save({
            userId: user.id,
            jobId: job.id,
            videoId: video.id,
            videoTitle: displayTitle,
            videoUrl: video.url,
            thumbnail: video.thumbnail,
            duration: video.duration,
            mimeType: (driveFile as any)?.mimeType || 'video/mp4',
            fileSize: (driveFile as any)?.size,
            driveFolderId: folderId,
            driveFolderPath: path,
            driveFileId: (driveFile as any)?.id,
          });
        } catch (historyError: any) {
          this.logger.error(
            `Failed to save history for ${video.id}: ${historyError.message}`,
          );
        }

        results.push({
          ...video,
          status: 'success',
        });

        processedCount++;
        await job.updateProgress({
          percent: Math.round((processedCount / videos.length) * 100),
          currentVideoId: video.id,
          videoPercent: 100,
          processed: results,
        });
      } catch (error: any) {
        this.logger.error(`Failed to process ${video.url}: ${error.message}`);
        results.push({
          ...video,
          status: 'error',
          message: error.message,
        });

        processedCount++;
        await job.updateProgress({
          percent: Math.round((processedCount / videos.length) * 100),
          currentVideoId: video.id,
          videoPercent: 0,
          processed: results,
        });
      }
    }

    return { folderId, results: results, total: videos.length };
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    this.logger.log(`Job ${job.id} completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {
    this.logger.error(`Job ${job.id} failed: ${error.message}`);
  }
}

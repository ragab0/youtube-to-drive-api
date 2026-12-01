import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  UseGuards,
  BadRequestException,
  NotFoundException,
  HttpCode,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiTags,
  ApiResponse,
  ApiExtraModels,
} from '@nestjs/swagger';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { User } from '../users/entities/user.entity.js';
import { JobsService } from '../jobs/jobs.service.js';
import { JobCreateResponseDto } from '../jobs/dto/jobs.dto.js';
import {
  ExtractJobStatusDto,
  ExtractPlaylistResultDto,
  ExtractRequestDto,
  ExtractVideoResultDto,
} from './dto/youtube-extract.dto.js';
import {
  DownloadJobStatusDto,
  DownloadRequestDto,
  DownloadResultDto,
  VideoDownloadResultDto,
} from './dto/youtube-download.dto.js';

@ApiTags('youtube')
@ApiExtraModels(
  ExtractVideoResultDto,
  ExtractPlaylistResultDto,
  DownloadResultDto,
  VideoDownloadResultDto,
)
@UseGuards(AuthGuard)
@Controller('youtube')
export class YoutubeController {
  constructor(private readonly jobsService: JobsService) {}

  // 01] Post [extract, download];

  @ApiOperation({
    summary: 'Extract video or playlist details from a YouTube URL (Async)',
    description:
      'Queues a background job to fetch metadata using the official YouTube Data API v3. Supports videos, playlists, shorts, and live streams.',
  })
  @ApiResponse({
    status: 202,
    description: 'Extraction job queued successfully',
    type: JobCreateResponseDto,
  })
  @HttpCode(202)
  @Post('extract')
  async extract(@CurrentUser() user: User, @Body() body: ExtractRequestDto) {
    const { url } = body;
    if (!url) throw new BadRequestException('URL is required');
    const jobId = await this.jobsService.addExtractJob(url, user.id);
    return {
      message: 'Extraction job queued successfully',
      jobId,
      statusUrl: `/api/youtube/extract/status/${jobId}`,
    };
  }

  @ApiOperation({
    summary: 'Download videos directly to Google Drive',
    description:
      'Queues a background job to download media and upload it to the specified Drive path.',
  })
  @ApiResponse({
    status: 202,
    description: 'Download job queued successfully',
    type: JobCreateResponseDto,
  })
  @HttpCode(202)
  @Post('download')
  async download(@CurrentUser() user: User, @Body() body: DownloadRequestDto) {
    const { videos, path } = body;
    if (!videos || !Array.isArray(videos) || videos.length === 0) {
      throw new BadRequestException('At least one video is required');
    }
    if (!path) throw new BadRequestException('Path is required');

    const jobId = await this.jobsService.addDownloadJob(videos, path, user.id);

    return {
      message: 'Download job queued successfully',
      jobId,
      statusUrl: `/api/youtube/download/status/${jobId}`,
    };
  }

  @ApiOperation({
    summary: 'Get user download history',
    description: 'Returns all previously downloaded videos.',
  })
  @ApiResponse({
    status: 200,
    description: 'History retrieved successfully',
  })
  @Get('history')
  async getHistory(@CurrentUser() user: User) {
    return this.jobsService.getHistory(user.id);
  }

  // 02] Get Job Status Methods[extract, download];

  @ApiOperation({ summary: 'Check the status and result of an extraction job' })
  @ApiResponse({ status: 200, type: ExtractJobStatusDto })
  @Get('extract/status/:jobId')
  async getExtractStatus(
    @CurrentUser() user: User,
    @Param('jobId') jobId: string,
  ) {
    const status = await this.jobsService.getExtractJobStatus(jobId);
    if (!status) {
      throw new NotFoundException(`Extraction job with ID ${jobId} not found`);
    }

    // Security: Only owner or admin can see the job
    if (status.data.userId !== user.id && user.role !== 'admin') {
      throw new ForbiddenException(
        'You do not have permission to view this job',
      );
    }

    const { data, ...rest } = status;
    return rest;
  }

  @ApiOperation({ summary: 'Check the status and progress of a download job' })
  @ApiResponse({ status: 200, type: DownloadJobStatusDto })
  @Get('download/status/:jobId')
  async getDownloadStatus(
    @CurrentUser() user: User,
    @Param('jobId') jobId: string,
  ) {
    const status = await this.jobsService.getDownloadJobStatus(jobId);
    if (!status) {
      throw new NotFoundException(`Download job with ID ${jobId} not found`);
    }

    // Security: Only owner or admin can see the job
    if (status.data.userId !== user.id && user.role !== 'admin') {
      throw new ForbiddenException(
        'You do not have permission to view this job',
      );
    }

    const { data, ...rest } = status;
    return rest;
  }
}

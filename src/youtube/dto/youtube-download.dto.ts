import { ApiProperty, PickType } from '@nestjs/swagger';
import { JobBaseStatusDto } from '../../jobs/dto/jobs.dto.js';
import { VideoResponseDto } from './youtube.dto.js';

class VideoRefDto extends PickType(VideoResponseDto, [
  'id',
  'url',
  'title',
  'index',
] as const) {}

export class DownloadRequestDto {
  @ApiProperty({
    type: [VideoRefDto],
    description: 'List of YouTube videos to process.',
    example: [
      {
        id: 'dQw4w9WgXcQ',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Rajieen | راجعين (OFFICIAL MUSIC VIDEO)',
      },
    ],
  })
  videos: VideoRefDto[];

  @ApiProperty({
    description: 'Target folder path in Google Drive (e.g. "/Courses/Elzero1")',
    example: '/Courses/Elzero1',
  })
  path: string;
}

export class VideoDownloadResultDto extends VideoResponseDto {
  @ApiProperty({
    example: 'success',
    description: 'success | skipped | error',
  })
  status: string;

  @ApiProperty({ example: 'Error message', required: false })
  message?: string;
}

export class DownloadProgressDto {
  @ApiProperty({ example: 50, description: 'Overall job progress percentage' })
  percent: number;

  @ApiProperty({
    example: 'dQw4w9WgXcQ',
    description: 'ID of the video currently being processed',
  })
  currentVideoId: string;

  @ApiProperty({
    example: 75,
    description: 'Progress percentage of the current video',
  })
  videoPercent: number;

  @ApiProperty({
    type: [VideoDownloadResultDto],
    description: 'List of videos already processed with their status',
  })
  processed: VideoDownloadResultDto[];
}

export class DownloadResultDto {
  @ApiProperty({ example: 'Courses/Elzero1' })
  folderId: string;

  @ApiProperty({ example: 1 })
  total: number;

  @ApiProperty({
    type: [VideoDownloadResultDto],
  })
  results: VideoDownloadResultDto[];
}

export class DownloadJobStatusDto extends JobBaseStatusDto {
  @ApiProperty({ type: DownloadProgressDto, required: false })
  declare progress?: DownloadProgressDto;

  @ApiProperty({ type: DownloadResultDto, required: false })
  declare result?: DownloadResultDto;
}

import { ApiProperty, ApiExtraModels, getSchemaPath } from '@nestjs/swagger';
import { VideoResponseDto } from './youtube.dto.js';
import { JobBaseStatusDto } from '../../jobs/dto/jobs.dto.js';

export class ExtractRequestDto {
  @ApiProperty({
    description: 'YouTube video or playlist URL',
    example: 'https://www.youtube.com/watch?v=ug0L5S2Qzwg',
  })
  url: string;
}

export class ExtractVideoResultDto extends VideoResponseDto {
  @ApiProperty({ example: 'video' })
  type: 'video';
}

export class ExtractPlaylistResultDto {
  @ApiProperty({ example: 'playlist' })
  type: 'playlist';

  @ApiProperty({
    example:
      'https://www.youtube.com/playlist?list=PLDoPjvoNmBAz0dbUTpK6KMc1YPfyYSFuO',
  })
  url: string;

  @ApiProperty({ example: 'Codewars Problems Solving' })
  title: string;

  @ApiProperty({ type: [VideoResponseDto] })
  videos: VideoResponseDto[];
}

@ApiExtraModels(ExtractVideoResultDto, ExtractPlaylistResultDto)
export class ExtractJobStatusDto extends JobBaseStatusDto {
  @ApiProperty({
    required: false,
    oneOf: [
      { $ref: getSchemaPath(ExtractVideoResultDto) },
      { $ref: getSchemaPath(ExtractPlaylistResultDto) },
    ],
  })
  declare result?: ExtractVideoResultDto | ExtractPlaylistResultDto;
}

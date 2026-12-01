import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Queue } from 'bullmq';
import { EXTRACT_QUEUE, ExtractJobData } from './jobs.constants.js';
import { DOWNLOAD_QUEUE } from './jobs.constants.js';
import { DownloadHistory } from '../users/entities/history.entity.js';

@Injectable()
export class JobsService {
  constructor(
    @InjectQueue(DOWNLOAD_QUEUE) private downloadQueue: Queue,
    @InjectQueue(EXTRACT_QUEUE) private extractQueue: Queue,
    @InjectRepository(DownloadHistory)
    private readonly historyRepo: Repository<DownloadHistory>,
  ) {}

  async getHistory(userId: string) {
    return this.historyRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  // 01] Add Job Methods

  async addDownloadJob(
    videos: any[],
    path: string,
    userId: string,
  ): Promise<string> {
    const job = await this.downloadQueue.add('download', {
      videos,
      path,
      userId,
    });
    return job.id!;
  }

  async addExtractJob(url: string, userId: string): Promise<string> {
    const data: ExtractJobData = {
      url,
      userId,
    };
    const job = await this.extractQueue.add('extract', data);
    return job.id!;
  }

  // 02] Get Job Status Methods

  async getDownloadJobStatus(jobId: string) {
    const job = await this.downloadQueue.getJob(jobId);
    if (!job) {
      return null;
    }

    const state = await job.getState();
    const progress = job.progress;

    return {
      jobId: job.id,
      state,
      progress,
      data: job.data,
      result: job.returnvalue,
      failedReason: job.failedReason,
    };
  }

  async getExtractJobStatus(jobId: string) {
    const job = await this.extractQueue.getJob(jobId);
    if (!job) {
      return null;
    }

    const state = await job.getState();
    const progress = job.progress;

    return {
      jobId: job.id,
      state,
      progress,
      data: job.data,
      result: job.returnvalue,
      failedReason: job.failedReason,
    };
  }
}

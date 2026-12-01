export const DOWNLOAD_QUEUE = 'download-queue';
export const EXTRACT_QUEUE = 'extract-queue';

export interface DownloadJobData {
  videos: {
    id: string;
    title: string;
    url: string;
    thumbnail?: string;
    duration?: number;
    index?: number;
  }[];
  path: string;
  userId: string;
}

export interface ExtractJobData {
  url: string;
  userId: string;
}

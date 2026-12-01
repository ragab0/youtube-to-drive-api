import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  Index,
} from 'typeorm';
import { User } from './user.entity.js';

@Entity('history')
export class DownloadHistory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @Index()
  user: User;

  @Column()
  userId: string;

  @Column({ nullable: true })
  @Index()
  jobId?: string;

  // Video Metadata
  @Column()
  @Index()
  videoId: string;

  @Column()
  videoTitle: string;

  @Column()
  videoUrl: string;

  @Column({ default: 'video/mp4' })
  mimeType: string;

  @Column({ type: 'bigint', nullable: true })
  fileSize?: string;

  @Column({ nullable: true })
  thumbnail?: string;

  @Column({ type: 'int', nullable: true })
  duration?: number;

  // Drive Metadata
  @Column()
  @Index()
  driveFolderId: string;

  @Column()
  driveFolderPath: string;

  @Column({ nullable: true })
  driveFileId?: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}

// indexing by folderId and videoId for quick lookup of existing history;

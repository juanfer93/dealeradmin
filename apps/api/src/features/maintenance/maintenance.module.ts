import { Module } from '@nestjs/common';
import { AuthService } from '../auth/application/auth.service';
import { HistoryRetentionNoticeService } from './history-retention-notice.service';
import { MaintenanceController } from './maintenance.controller';

@Module({controllers:[MaintenanceController],providers:[AuthService,HistoryRetentionNoticeService]})
export class MaintenanceModule {}

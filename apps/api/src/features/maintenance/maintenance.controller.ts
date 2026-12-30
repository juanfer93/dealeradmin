import { Body, Controller, Get, Inject, Post, Req, UnauthorizedException } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { Request } from 'express';
import { AuthService } from '../auth/application/auth.service';
import { HistoryRetentionNoticeService } from './history-retention-notice.service';

export class AcknowledgeRetentionDto {
  @IsString() @MinLength(1) @MaxLength(200) eventKey!: string;
}

@Controller('maintenance/history-retention')
export class MaintenanceController {
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(HistoryRetentionNoticeService) private readonly notices:HistoryRetentionNoticeService) {}
  private requireSession(request:Request) {
    if(!this.auth.verifySession(request.cookies?.dealeradmin_session)) throw new UnauthorizedException();
  }
  @Get()
  status(@Req() request:Request) {this.requireSession(request);return this.notices.getStatus();}
  @Post('acknowledge')
  acknowledge(@Req() request:Request,@Body() body:AcknowledgeRetentionDto) {this.requireSession(request);return this.notices.acknowledge(body.eventKey);}
}

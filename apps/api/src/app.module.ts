import { Module } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { parseEnvironment } from '@dealeradmin/config';
import { AuthModule } from './features/auth/presentation/auth.module';
import { WebhooksModule } from './features/webhooks/presentation/webhooks.module';
import { LeadsModule } from './features/leads/presentation/leads.module';
import { RoutingModule } from './features/routing/presentation/routing.module';
import { ReportsModule } from './features/reports/presentation/reports.module';
import { TestFixturesModule } from './features/test-fixtures/presentation/test-fixtures.module';
import { DeploymentModule } from './features/deployment/deployment.module';
import { MaintenanceModule } from './features/maintenance/maintenance.module';
import { InitialSchema1710000000000 } from './database/migrations/1710000000000-InitialSchema';
import { AddLeadFinancialDetails1710000001000 } from './database/migrations/1710000001000-AddLeadFinancialDetails';
import { Day5EasternsRouting1710000002000 } from './database/migrations/1710000002000-Day5EasternsRouting';
import { UnifyOffleaseFredericksburg1710000003000 } from './database/migrations/1710000003000-UnifyOffleaseFredericksburg';
import { BulkLeadIngestion1710000004000 } from './database/migrations/1710000004000-BulkLeadIngestion';
import { ReportExportHistory1710000005000 } from './database/migrations/1710000005000-ReportExportHistory';
import { DealerScopedLeadIdentity1710000006000 } from './database/migrations/1710000006000-DealerScopedLeadIdentity';
import { GhlLocationRouting1710000007000 } from './database/migrations/1710000007000-GhlLocationRouting';
import { CorrectEasternsRosedaleRouting1710000010000 } from './database/migrations/1710000010000-CorrectEasternsRosedaleRouting';
import { LocationCatalog1710000008000 } from './database/migrations/1710000008000-LocationCatalog';
import { LocationCatalogSeed1710000009000 } from './database/migrations/1710000009000-LocationCatalogSeed';
import { WidenLeadDealerDocuments1710000011000 } from './database/migrations/1710000011000-WidenLeadDealerDocuments';
import { WidenLeadDealerQualification1710000012000 } from './database/migrations/1710000012000-WidenLeadDealerQualification';
import { AddDealeradminCaptureEvidence1710000013000 } from './database/migrations/1710000013000-AddDealeradminCaptureEvidence';
import { Conversations1710000014000 } from './database/migrations/1710000014000-Conversations';
import { ArlingtonWoodbridgeDealer1710000015000 } from './database/migrations/1710000015000-ArlingtonWoodbridgeDealer';
import { KoonsFredericksburgDealers1710000016000 } from './database/migrations/1710000016000-KoonsFredericksburgDealers';
import { KoonsCulpeperDealer1710000017000 } from './database/migrations/1710000017000-KoonsCulpeperDealer';
import { ActionPreOwnedCarsDealers1710000018000 } from './database/migrations/1710000018000-ActionPreOwnedCarsDealers';
import { EasternsMillersvilleAndFrederickDealers1710000019000 } from './database/migrations/1710000019000-EasternsMillersvilleAndFrederickDealers';
import { RepairCustomerRepliedSourceAliases1710000020000 } from './database/migrations/1710000020000-RepairCustomerRepliedSourceAliases';
import { EasternsLocationRoutingRules1710000021000 } from './database/migrations/1710000021000-EasternsLocationRoutingRules';
import { ConversationAttachments1710000022000 } from './database/migrations/1710000022000-ConversationAttachments';
import { RepairConversationAttachmentUrlIndex1710000023000 } from './database/migrations/1710000023000-RepairConversationAttachmentUrlIndex';
import { MonthlyReportDeliveries1710000024000 } from './database/migrations/1710000024000-MonthlyReportDeliveries';
import { ConversationBotPauseEvents1710000025000 } from './database/migrations/1710000025000-ConversationBotPauseEvents';
import { DropProblemTickets1710000028000 } from './database/migrations/1710000028000-DropProblemTickets';
import { EnableStaffordMessenger1710000029000 } from './database/migrations/1710000029000-EnableStaffordMessenger';
import { WebhookIngressLogs1710000030000 } from './database/migrations/1710000030000-WebhookIngressLogs';
import { WebhookProcessingAttempts1710000031000 } from './database/migrations/1710000031000-WebhookProcessingAttempts';
import { LeadReengagementQueue1710000032000 } from './database/migrations/1710000032000-LeadReengagementQueue';
import { ReengagementCount1710000033000 } from './database/migrations/1710000033000-ReengagementCount';
import { GhlGuardLogs1710000034000 } from './database/migrations/1710000034000-GhlGuardLogs';
import { GhlGuardLifecycle1710000035000 } from './database/migrations/1710000035000-GhlGuardLifecycle';
import { GhlGuardLeases1710000036000 } from './database/migrations/1710000036000-GhlGuardLeases';
import { GhlGuardAuditDetails1710000037000 } from './database/migrations/1710000037000-GhlGuardAuditDetails';
import { GhlGuardSkipReason1710000038000 } from './database/migrations/1710000038000-GhlGuardSkipReason';
import { GhlGuardRequestMetrics1710000040000 } from './database/migrations/1710000040000-GhlGuardRequestMetrics';
import { QueuedGuardReplay1710000041000 } from './database/migrations/1710000041000-QueuedGuardReplay';
import { GhlGuardGlobalLease1710000042000 } from './database/migrations/1710000042000-GhlGuardGlobalLease';
import { QueuedGuardReplayRetry1710000043000 } from './database/migrations/1710000043000-QueuedGuardReplayRetry';
import { QualificationWaitingWindowAttempts1710000044000 } from './database/migrations/1710000044000-QualificationWaitingWindowAttempts';
import { RequeueMp4VoiceAttachments1710000045000 } from './database/migrations/1710000045000-RequeueMp4VoiceAttachments';
import { PartialGuardRecovery1710000047000 } from './database/migrations/1710000047000-PartialGuardRecovery';
import { PartialGuardRecoveryLimit1710000048000 } from './database/migrations/1710000048000-PartialGuardRecoveryLimit';
import { LeadDeletionSuppressions1710000046000 } from './database/migrations/1710000046000-LeadDeletionSuppressions';
import { TemporarilyHideEasternsWhiteMarsh1710000049000 } from './database/migrations/1710000049000-TemporarilyHideEasternsWhiteMarsh';
import { CountryClubCarsDealer1710000050000 } from './database/migrations/1710000050000-CountryClubCarsDealer';
import { LuckiMazdaDealer1710000051000 } from './database/migrations/1710000051000-LuckiMazdaDealer';
import { RenameCountryClubCarsDealer1710000052000 } from './database/migrations/1710000052000-RenameCountryClubCarsDealer';
import { CarHubStaffordDealer1710000053000 } from './database/migrations/1710000053000-CarHubStaffordDealer';
import { InvalidRealNames1710000055000 } from './database/migrations/1710000055000-InvalidRealNames';
import { InvalidApplicationPromptAsName1710000056000 } from './database/migrations/1710000056000-InvalidApplicationPromptAsName';
import { MessengerInvalidRealNames1710000057000 } from './database/migrations/1710000057000-MessengerInvalidRealNames';
import { EnableArlingtonWhatsApp1710000058000 } from './database/migrations/1710000058000-EnableArlingtonWhatsApp';
import { DeploymentRegistry1710000059000 } from './database/migrations/1710000059000-DeploymentRegistry';
import { InvalidWhatsAppProfileNames1710000061000 } from './database/migrations/1710000061000-InvalidWhatsAppProfileNames';
import { PauseEasternsAndRetireAction1710000062000 } from './database/migrations/1710000062000-PauseEasternsAndRetireAction';
import { AlphaMotorsportsDealer1710000054000 } from './database/migrations/1710000054000-AlphaMotorsportsDealer';
import { POSTGRES_EXTRA } from './database/postgres-connection-options';
import { ArlingtonWoodbridgeVentasDealer1710000063000 } from './database/migrations/1710000063000-ArlingtonWoodbridgeVentasDealer';
import { ConversationHistoryRetention1710000064000 } from './database/migrations/1710000064000-ConversationHistoryRetention';
import { HistoryRetentionSchedule1710000065000 } from './database/migrations/1710000065000-HistoryRetentionSchedule';
import { HistoryRetentionNotifications1710000066000 } from './database/migrations/1710000066000-HistoryRetentionNotifications';
import { ExclusiveDealerOwnership1710000067000 } from './database/migrations/1710000067000-ExclusiveDealerOwnership';

const databaseModule = TypeOrmModule.forRootAsync({
      useFactory: () => {
        const env = parseEnvironment();
        return {
          type: 'postgres' as const,
          url: env.DATABASE_URL,
          extra: POSTGRES_EXTRA,
          autoLoadEntities: true,
          synchronize: false,
          migrations: [
            InitialSchema1710000000000,
            AddLeadFinancialDetails1710000001000,
            Day5EasternsRouting1710000002000,
            UnifyOffleaseFredericksburg1710000003000,
            BulkLeadIngestion1710000004000,
            ReportExportHistory1710000005000,
            DealerScopedLeadIdentity1710000006000,
            GhlLocationRouting1710000007000,
            LocationCatalog1710000008000,
            LocationCatalogSeed1710000009000,
            CorrectEasternsRosedaleRouting1710000010000,
            WidenLeadDealerDocuments1710000011000,
            WidenLeadDealerQualification1710000012000,
            AddDealeradminCaptureEvidence1710000013000,
            Conversations1710000014000,
            ArlingtonWoodbridgeDealer1710000015000,
            KoonsFredericksburgDealers1710000016000,
            KoonsCulpeperDealer1710000017000,
          ActionPreOwnedCarsDealers1710000018000,
          EasternsMillersvilleAndFrederickDealers1710000019000,
            RepairCustomerRepliedSourceAliases1710000020000,
            EasternsLocationRoutingRules1710000021000,
            ConversationAttachments1710000022000,
            RepairConversationAttachmentUrlIndex1710000023000,
            MonthlyReportDeliveries1710000024000,
            ConversationBotPauseEvents1710000025000,
            DropProblemTickets1710000028000,
            EnableStaffordMessenger1710000029000,
            WebhookIngressLogs1710000030000,
            WebhookProcessingAttempts1710000031000,
            LeadReengagementQueue1710000032000,
            ReengagementCount1710000033000,
            GhlGuardLogs1710000034000,
            GhlGuardLifecycle1710000035000,
            GhlGuardLeases1710000036000,
            GhlGuardAuditDetails1710000037000,
            GhlGuardSkipReason1710000038000,
            GhlGuardRequestMetrics1710000040000,
            QueuedGuardReplay1710000041000,
            GhlGuardGlobalLease1710000042000,
            QueuedGuardReplayRetry1710000043000,
            QualificationWaitingWindowAttempts1710000044000,
            RequeueMp4VoiceAttachments1710000045000,
            PartialGuardRecovery1710000047000,
            PartialGuardRecoveryLimit1710000048000,
            LeadDeletionSuppressions1710000046000,
            TemporarilyHideEasternsWhiteMarsh1710000049000,
            CountryClubCarsDealer1710000050000,
            LuckiMazdaDealer1710000051000,
            RenameCountryClubCarsDealer1710000052000,
            CarHubStaffordDealer1710000053000,
            AlphaMotorsportsDealer1710000054000,
            InvalidRealNames1710000055000,
            InvalidApplicationPromptAsName1710000056000,
            MessengerInvalidRealNames1710000057000,
            EnableArlingtonWhatsApp1710000058000,
            DeploymentRegistry1710000059000,
            InvalidWhatsAppProfileNames1710000061000,
            PauseEasternsAndRetireAction1710000062000,
            ArlingtonWoodbridgeVentasDealer1710000063000,
            ConversationHistoryRetention1710000064000,
            HistoryRetentionSchedule1710000065000,
            HistoryRetentionNotifications1710000066000,
            ExclusiveDealerOwnership1710000067000,
          ],
          migrationsRun: true,
          ssl: env.DATABASE_URL.includes('sslmode=require') ? { rejectUnauthorized: false } : undefined,
        };
      },
    });

const useDatabase = process.env.NODE_ENV !== 'test' || process.env.E2E_USE_DATABASE === 'true';
const requestThrottleLimit = process.env.NODE_ENV === 'test' ? 1000 : 100;

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: requestThrottleLimit }]),
    ...(useDatabase ? [databaseModule, DeploymentModule] : []),
    AuthModule,
    WebhooksModule,
    LeadsModule,
    RoutingModule,
    ReportsModule,
    MaintenanceModule,
    ...(process.env.NODE_ENV === 'test' ? [TestFixturesModule] : []),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}

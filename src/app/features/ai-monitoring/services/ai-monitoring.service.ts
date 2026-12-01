import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/http/api/api-config';

export interface RequestOverviewDto {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  cancelledRequests: number;
  rateLimitedRequests: number;
  timeoutRequests: number;
  successRate: number;
  errorRate: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  activeRequests: number;
}

export interface ProviderSnapshotDto {
  provider: string;
  status: string;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  rateLimitCount: number;
  emptyResponseCount: number;
  consecutiveFailures: number;
  avgLatencyMs: number;
  lastSuccessAt?: string | null;
  lastFailureAt?: string | null;
  lastErrorCategory?: string | null;
}

export interface UsageSummaryDto {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  embeddingTokens: number;
  totalTokens: number;
  estimatedUsageCount: number;
  providerReportedUsageCount: number;
  estimatedCost: number;
  currency: string;
  costByModel: Record<string, number>;
}

export interface ToolMetricSummaryDto {
  operation: string;
  totalExecutions: number;
  successCount: number;
  failureCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
}

export interface RagOverviewDto {
  ingestionCount: number;
  embeddingFailures: number;
  retrievalCount: number;
  emptyRetrievals: number;
  emptyRetrievalRate: number;
  avgRetrievalLatencyMs: number;
  avgRerankLatencyMs: number;
}

export interface SystemHealthOverviewDto {
  dbPoolStatus: string;
  activeDbConnections: number;
  idleDbConnections: number;
  totalDbConnections: number;
  threadsAwaitingDbConnection: number;
  overallProviderStatus: string;
}

export interface AiOperationalAlertDto {
  id: string;
  category: string;
  severity: string;
  component: string;
  message: string;
  recommendedAction: string;
  triggeredAt: string;
}

export interface MonitoringOverviewDto {
  generatedAt: string;
  requests: RequestOverviewDto;
  providers: Record<string, ProviderSnapshotDto>;
  tokenUsage: UsageSummaryDto;
  tools: ToolMetricSummaryDto[];
  rag: RagOverviewDto;
  system: SystemHealthOverviewDto;
  alerts: AiOperationalAlertDto[];
}

@Injectable({ providedIn: 'root' })
export class AiMonitoringService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/api/v1/ai/monitoring`;

  getOverview(fromIso?: string, toIso?: string): Observable<MonitoringOverviewDto> {
    let params = new HttpParams();
    if (fromIso) {
      params = params.set('from', fromIso);
    }
    if (toIso) {
      params = params.set('to', toIso);
    }
    return this.http.get<MonitoringOverviewDto>(`${this.baseUrl}/overview`, { params });
  }
}

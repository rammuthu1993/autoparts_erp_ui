import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AiMonitoringComponent } from './ai-monitoring.component';
import { AiMonitoringService, MonitoringOverviewDto } from '../../services/ai-monitoring.service';

describe('AiMonitoringComponent', () => {
  const sampleOverview: MonitoringOverviewDto = {
    generatedAt: '2026-12-01T10:00:00Z',
    requests: {
      totalRequests: 25,
      successfulRequests: 24,
      failedRequests: 1,
      cancelledRequests: 0,
      rateLimitedRequests: 0,
      timeoutRequests: 0,
      successRate: 0.96,
      errorRate: 0.04,
      avgLatencyMs: 420,
      maxLatencyMs: 950,
      activeRequests: 1
    },
    providers: {
      'openai-compatible': {
        provider: 'openai-compatible',
        status: 'UP',
        successCount: 24,
        failureCount: 1,
        timeoutCount: 0,
        rateLimitCount: 0,
        emptyResponseCount: 0,
        consecutiveFailures: 0,
        avgLatencyMs: 390
      }
    },
    tokenUsage: {
      requestCount: 24,
      inputTokens: 4800,
      outputTokens: 1200,
      embeddingTokens: 300,
      totalTokens: 6300,
      estimatedUsageCount: 24,
      providerReportedUsageCount: 0,
      estimatedCost: 0.0125,
      currency: 'USD',
      costByModel: { 'default': 0.0125 }
    },
    tools: [
      { operation: 'STOCK_LOOKUP', totalExecutions: 10, successCount: 10, failureCount: 0, avgLatencyMs: 18, maxLatencyMs: 35 }
    ],
    rag: {
      ingestionCount: 2,
      embeddingFailures: 0,
      retrievalCount: 8,
      emptyRetrievals: 1,
      emptyRetrievalRate: 0.125,
      avgRetrievalLatencyMs: 45,
      avgRerankLatencyMs: 12
    },
    system: {
      dbPoolStatus: 'UP',
      activeDbConnections: 1,
      idleDbConnections: 2,
      totalDbConnections: 3,
      threadsAwaitingDbConnection: 0,
      overallProviderStatus: 'UP'
    },
    alerts: []
  };

  it('loads monitoring overview and renders live telemetry', () => {
    const serviceMock = {
      getOverview: vi.fn().mockReturnValue(of(sampleOverview))
    };

    TestBed.configureTestingModule({
      imports: [AiMonitoringComponent],
      providers: [{ provide: AiMonitoringService, useValue: serviceMock }]
    });

    const fixture = TestBed.createComponent(AiMonitoringComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('AI Production Monitoring');
    expect(text).toContain('25 / 1');
    expect(text).toContain('STOCK_LOOKUP');
    expect(text).toContain('No active operational alerts.');
  });

  it('shows authorization error when backend returns 403', () => {
    const serviceMock = {
      getOverview: vi.fn().mockReturnValue(throwError(() => ({ status: 403 })))
    };

    TestBed.configureTestingModule({
      imports: [AiMonitoringComponent],
      providers: [{ provide: AiMonitoringService, useValue: serviceMock }]
    });

    const fixture = TestBed.createComponent(AiMonitoringComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Administrator privileges are required');
  });
});

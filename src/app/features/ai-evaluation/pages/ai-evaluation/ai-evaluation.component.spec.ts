import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { AiEvaluationComponent } from './ai-evaluation.component';
import { AiEvaluationService, EvaluationReportDto } from '../../services/ai-evaluation.service';

describe('AiEvaluationComponent', () => {
  it('loads latest report and triggers a new evaluation run', () => {
    const sampleReport: EvaluationReportDto = {
      runId: 'run-1',
      datasetName: 'autoparts-erp-phase5-eval',
      datasetVersion: '1.0.0',
      executedAt: '2026-12-01T10:00:00Z',
      totalDurationMs: 120,
      totalCases: 12,
      passedCases: 12,
      failedCases: 0,
      skippedCases: 0,
      criticalFailures: 0,
      overallScore: 1.0,
      meetsThresholds: true,
      categoryMetrics: {},
      results: [],
      thresholdViolations: []
    };

    const evalMock = {
      getLatestReport: vi.fn().mockReturnValue(of(null)),
      runEvaluation: vi.fn().mockReturnValue(of(sampleReport)),
      promoteBaseline: vi.fn().mockReturnValue(of(void 0))
    };

    TestBed.configureTestingModule({
      imports: [AiEvaluationComponent],
      providers: [{ provide: AiEvaluationService, useValue: evalMock }]
    });

    const fixture = TestBed.createComponent(AiEvaluationComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.report()).toBeNull();

    fixture.componentInstance.runNow();
    fixture.detectChanges();
    expect(fixture.componentInstance.report()?.passedCases).toBe(12);

    fixture.componentInstance.promoteBaseline();
    expect(evalMock.promoteBaseline).toHaveBeenCalledWith('run-1');
  });
});

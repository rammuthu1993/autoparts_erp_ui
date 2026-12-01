import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/http/api/api-config';

export interface CategoryMetricsDto {
  category: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  mrr: number;
  ndcg: number;
}

export interface CaseEvaluationResultDto {
  testCaseId: string;
  category: string;
  passed: boolean;
  criticalFailure: boolean;
  score: number;
  expectedSummary: string;
  actualSummary: string;
  failureReason: string;
  durationMs: number;
}

export interface EvaluationReportDto {
  runId: string;
  datasetName: string;
  datasetVersion: string;
  executedAt: string;
  totalDurationMs: number;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  skippedCases: number;
  criticalFailures: number;
  overallScore: number;
  meetsThresholds: boolean;
  categoryMetrics: Record<string, CategoryMetricsDto>;
  results: CaseEvaluationResultDto[];
  thresholdViolations: string[];
}

@Injectable({ providedIn: 'root' })
export class AiEvaluationService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/api/v1/ai/evaluation`;

  runEvaluation(): Observable<EvaluationReportDto> {
    return this.http.post<EvaluationReportDto>(`${this.baseUrl}/run`, {});
  }

  getLatestReport(): Observable<EvaluationReportDto | null> {
    return this.http.get<EvaluationReportDto | null>(`${this.baseUrl}/reports/latest`);
  }

  promoteBaseline(runId: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/baseline/${runId}`, {});
  }
}

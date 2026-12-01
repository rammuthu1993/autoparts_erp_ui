import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { AiEvaluationService, CategoryMetricsDto, EvaluationReportDto } from '../../services/ai-evaluation.service';

@Component({
  selector: 'app-ai-evaluation',
  standalone: true,
  imports: [DatePipe, DecimalPipe, PercentPipe],
  templateUrl: './ai-evaluation.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AiEvaluationComponent implements OnInit {
  private readonly evalService = inject(AiEvaluationService);

  readonly report = signal<EvaluationReportDto | null>(null);
  readonly loading = signal(false);
  readonly running = signal(false);
  readonly errorMessage = signal('');
  readonly statusMessage = signal('');

  readonly categories = computed<CategoryMetricsDto[]>(() => {
    const r = this.report();
    return r && r.categoryMetrics ? Object.values(r.categoryMetrics) : [];
  });

  ngOnInit(): void {
    this.loadLatest();
  }

  loadLatest(): void {
    this.loading.set(true);
    this.errorMessage.set('');
    this.evalService.getLatestReport().subscribe({
      next: res => {
        this.report.set(res);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.errorMessage.set('Unable to load latest AI evaluation report.');
      }
    });
  }

  runNow(): void {
    if (this.running()) return;
    this.running.set(true);
    this.errorMessage.set('');
    this.statusMessage.set('');
    this.evalService.runEvaluation().subscribe({
      next: res => {
        this.report.set(res);
        this.running.set(false);
        this.statusMessage.set('Evaluation run completed.');
      },
      error: () => {
        this.running.set(false);
        this.errorMessage.set('Evaluation run failed or you lack ADMIN permissions.');
      }
    });
  }

  promoteBaseline(): void {
    const r = this.report();
    if (!r) return;
    this.evalService.promoteBaseline(r.runId).subscribe({
      next: () => this.statusMessage.set('Baseline promoted successfully.'),
      error: () => this.errorMessage.set('Could not promote baseline (thresholds or critical checks failed).')
    });
  }
}

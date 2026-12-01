import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import {
  AiMonitoringService,
  MonitoringOverviewDto,
  ProviderSnapshotDto
} from '../../services/ai-monitoring.service';

@Component({
  selector: 'app-ai-monitoring',
  standalone: true,
  imports: [DatePipe, DecimalPipe, PercentPipe],
  templateUrl: './ai-monitoring.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AiMonitoringComponent implements OnInit {
  private readonly monitoringService = inject(AiMonitoringService);

  readonly overview = signal<MonitoringOverviewDto | null>(null);
  readonly loading = signal(false);
  readonly errorMessage = signal('');
  readonly selectedWindow = signal<'24h' | '7d' | '30d'>('24h');

  readonly providers = computed<ProviderSnapshotDto[]>(() => {
    const data = this.overview();
    return data && data.providers ? Object.values(data.providers) : [];
  });

  ngOnInit(): void {
    this.loadOverview();
  }

  selectWindow(window: '24h' | '7d' | '30d'): void {
    this.selectedWindow.set(window);
    this.loadOverview();
  }

  loadOverview(): void {
    this.loading.set(true);
    this.errorMessage.set('');
    const now = new Date();
    const hours = this.selectedWindow() === '24h' ? 24 : this.selectedWindow() === '7d' ? 24 * 7 : 24 * 30;
    const from = new Date(now.getTime() - hours * 3600 * 1000).toISOString();

    this.monitoringService.getOverview(from, now.toISOString()).subscribe({
      next: res => {
        this.overview.set(res);
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        this.errorMessage.set(
          err?.status === 403
            ? 'Administrator privileges are required to view AI monitoring metrics.'
            : 'Unable to load AI monitoring telemetry from the backend.'
        );
      }
    });
  }
}

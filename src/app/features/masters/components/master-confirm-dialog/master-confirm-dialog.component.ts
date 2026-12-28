import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-master-confirm-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './master-confirm-dialog.component.html',
  styleUrl: '../../styles/masters-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MasterConfirmDialogComponent {
  @Input({ required: true }) vm!: any;
}

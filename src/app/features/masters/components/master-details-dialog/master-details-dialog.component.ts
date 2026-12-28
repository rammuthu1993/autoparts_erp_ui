import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-master-details-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './master-details-dialog.component.html',
  styleUrl: '../../styles/masters-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MasterDetailsDialogComponent {
  @Input({ required: true }) vm!: any;
}

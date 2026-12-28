import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-party-details-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './party-details-dialog.component.html',
  styleUrl: '../../styles/masters-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PartyDetailsDialogComponent {
  @Input({ required: true }) vm!: any;
}

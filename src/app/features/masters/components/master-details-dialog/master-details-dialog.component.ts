import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { MasterPageComponent } from '../../pages/master-page/master-page.component';

@Component({
  selector: 'app-master-details-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './master-details-dialog.component.html',
  styleUrl: '../../pages/master-page/master-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MasterDetailsDialogComponent {
  @Input({ required: true }) vm!: MasterPageComponent;
}

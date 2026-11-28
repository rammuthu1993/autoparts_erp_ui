import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { MasterPageComponent } from '../../pages/master-page/master-page.component';

@Component({
  selector: 'app-party-details-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './party-details-dialog.component.html',
  styleUrl: '../../pages/master-page/master-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PartyDetailsDialogComponent {
  @Input({ required: true }) vm!: MasterPageComponent;
}

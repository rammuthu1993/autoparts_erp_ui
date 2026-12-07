import { Injectable } from '@angular/core';

/** Tracks genuine foreground user input; background polling does not create activity. */
@Injectable({ providedIn: 'root' })
export class AuthActivityService {
  private pendingUserActivity = false;

  markUserActivity(): void { this.pendingUserActivity = true; }

  consumeUserActivity(): boolean {
    const active = this.pendingUserActivity;
    this.pendingUserActivity = false;
    return active;
  }
}

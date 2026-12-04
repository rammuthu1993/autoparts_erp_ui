import 'zone.js';

import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

// Prevent accidental changes to numeric fields when the mouse wheel is used.
// This is registered once at application startup, so it applies to dynamically
// rendered forms, dialogs, tables, and lazy-loaded pages throughout the ERP.
if (typeof document !== 'undefined') {
  document.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        document.activeElement === target
      ) {
        // Stop the browser's native number-step behavior.
        event.preventDefault();
        target.blur();
      }
    },
    { capture: true, passive: false }
  );

  // Prevent arrow keys from silently incrementing/decrementing a number input.
  // Users can still type decimal values directly and use normal text editing keys.
  document.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        event.preventDefault();
      }
    },
    true
  );
}

bootstrapApplication(App, appConfig)
  .catch(error => console.error(error));

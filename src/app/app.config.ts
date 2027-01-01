import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection
} from '@angular/core';

import {
  provideRouter,
  withHashLocation
} from '@angular/router';

import {
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';

import { routes } from './app.routes';

import {
  authInterceptor
} from './core/http/interceptors/auth.interceptor';

import {
  errorInterceptor
} from './core/http/interceptors/error.interceptor';
import { successInterceptor } from './core/http/interceptors/success.interceptor';

import { loadingInterceptor } from './core/http/interceptors/loading.interceptor';
import { AuthService } from './core/auth/services/auth.service';

export const appConfig: ApplicationConfig = {

  providers: [

    provideZoneChangeDetection({
      eventCoalescing: true
    }),

    provideAppInitializer(() => inject(AuthService).initializeSession()),

    provideRouter(
      routes,
      ...(typeof window !== 'undefined' && window.location?.protocol === 'file:' ? [withHashLocation()] : [])
    ),

    provideHttpClient(
      withInterceptors([
        authInterceptor,
        loadingInterceptor,
        successInterceptor,
        errorInterceptor
      ])
    )

  ]

};

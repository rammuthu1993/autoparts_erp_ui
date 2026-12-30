import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/http/api/api-config';
import {
  CollectionAnalyzeResult,
  CollectionCandidate,
  CollectionChannel,
  CollectionNotification,
  CollectionNotificationStatus,
  CollectionOverview,
  CollectionSettings,
  ConsentStatus,
  ReminderDraft
} from '../models/customer-collection.model';

@Injectable({ providedIn: 'root' })
export class CustomerCollectionService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/api/v1/customer-collection`;

  getOverview(): Observable<CollectionOverview> {
    return this.http.get<CollectionOverview>(`${this.baseUrl}/overview`);
  }

  getCandidates(businessDate?: string, customerUuid?: string): Observable<CollectionCandidate[]> {
    let params = new HttpParams();
    if (businessDate) params = params.set('businessDate', businessDate);
    if (customerUuid) params = params.set('customerUuid', customerUuid);
    return this.http.get<CollectionCandidate[]>(`${this.baseUrl}/candidates`, { params });
  }

  analyze(payload?: { customerUuid?: string; businessDate?: string; channels?: string[] }): Observable<CollectionAnalyzeResult> {
    return this.http.post<CollectionAnalyzeResult>(`${this.baseUrl}/analyze`, payload ?? {});
  }

  generateDraft(executionUuid: string, payload?: { channels?: string[]; tone?: string; language?: string }): Observable<ReminderDraft> {
    return this.http.post<ReminderDraft>(`${this.baseUrl}/executions/${executionUuid}/draft`, payload ?? {});
  }

  getPendingApprovals(): Observable<ReminderDraft[]> {
    return this.http.get<ReminderDraft[]>(`${this.baseUrl}/approvals/pending`);
  }

  approve(approvalUuid: string): Observable<ReminderDraft> {
    return this.http.post<ReminderDraft>(`${this.baseUrl}/approvals/${approvalUuid}/approve`, {});
  }

  reject(approvalUuid: string, reason?: string): Observable<ReminderDraft> {
    return this.http.post<ReminderDraft>(`${this.baseUrl}/approvals/${approvalUuid}/reject`, { reason: reason ?? '' });
  }

  editDraft(
    approvalUuid: string,
    payload: { subject?: string; smsContent: string; whatsappContent: string; selectedChannels: string[]; language?: string }
  ): Observable<ReminderDraft> {
    return this.http.patch<ReminderDraft>(`${this.baseUrl}/approvals/${approvalUuid}/draft`, payload);
  }

  getNotifications(channel?: CollectionChannel, status?: CollectionNotificationStatus, limit = 100): Observable<CollectionNotification[]> {
    let params = new HttpParams().set('limit', limit);
    if (channel) params = params.set('channel', channel);
    if (status) params = params.set('status', status);
    return this.http.get<CollectionNotification[]>(`${this.baseUrl}/notifications`, { params });
  }

  retryNotification(notificationUuid: string): Observable<CollectionNotification> {
    return this.http.post<CollectionNotification>(`${this.baseUrl}/notifications/${notificationUuid}/retry`, {});
  }

  updateConsent(
    customerUuid: string,
    payload: { channel: CollectionChannel; consentStatus: ConsentStatus; preferredLanguage?: string; consentSource?: string }
  ): Observable<unknown> {
    return this.http.put(`${this.baseUrl}/customers/${customerUuid}/consent`, payload);
  }

  getSettings(): Observable<CollectionSettings> {
    return this.http.get<CollectionSettings>(`${this.baseUrl}/settings`);
  }

  updateSettings(settings: CollectionSettings): Observable<CollectionSettings> {
    return this.http.put<CollectionSettings>(`${this.baseUrl}/settings`, settings);
  }
}

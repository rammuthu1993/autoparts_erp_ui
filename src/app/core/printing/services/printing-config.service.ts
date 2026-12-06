import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../http/api/api-config';
import {
  DocumentPrintMapping,
  DocumentPrintMappingRequest,
  PrintJob,
  PrintJobCreateRequest,
  PrintProfile,
  PrintProfileRequest,
  PrintTemplate,
  PrintTemplateRequest,
  PrinterDevice,
  PrinterDeviceRequest
} from '../models/printing.model';

export interface PageResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
}

const WORKSTATION_STORAGE_KEY = 'autoparts.printing.workstationId.v1';

@Injectable({ providedIn: 'root' })
export class PrintingConfigService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/api/v1/settings/printing`;

  getWorkstationId(): string {
    try {
      const existing = localStorage.getItem(WORKSTATION_STORAGE_KEY);
      if (existing) return existing;
      const generated = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(WORKSTATION_STORAGE_KEY, generated);
      return generated;
    } catch {
      return 'default-workstation';
    }
  }

  listPrinters(includeAllWorkstations = false): Observable<PrinterDevice[]> {
    let params = new HttpParams();
    if (!includeAllWorkstations) {
      params = params.set('workstationId', this.getWorkstationId());
    }
    return this.http.get<PrinterDevice[]>(`${this.baseUrl}/printers`, { params });
  }

  createPrinter(request: PrinterDeviceRequest): Observable<PrinterDevice> {
    return this.http.post<PrinterDevice>(`${this.baseUrl}/printers`, request);
  }

  updatePrinter(id: number, request: PrinterDeviceRequest): Observable<PrinterDevice> {
    return this.http.put<PrinterDevice>(`${this.baseUrl}/printers/${id}`, request);
  }

  deletePrinter(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/printers/${id}`);
  }

  setDefaultPrinter(id: number): Observable<PrinterDevice> {
    return this.http.patch<PrinterDevice>(`${this.baseUrl}/printers/${id}/default`, {});
  }

  updatePrinterStatus(id: number, isEnabled: boolean): Observable<PrinterDevice> {
    return this.http.patch<PrinterDevice>(`${this.baseUrl}/printers/${id}/status`, { isEnabled });
  }

  listProfiles(): Observable<PrintProfile[]> {
    return this.http.get<PrintProfile[]>(`${this.baseUrl}/profiles`);
  }

  createProfile(request: PrintProfileRequest): Observable<PrintProfile> {
    return this.http.post<PrintProfile>(`${this.baseUrl}/profiles`, request);
  }

  updateProfile(id: number, request: PrintProfileRequest): Observable<PrintProfile> {
    return this.http.put<PrintProfile>(`${this.baseUrl}/profiles/${id}`, request);
  }

  deleteProfile(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/profiles/${id}`);
  }

  listMappings(): Observable<DocumentPrintMapping[]> {
    return this.http.get<DocumentPrintMapping[]>(`${this.baseUrl}/mappings`);
  }

  getMappingByDocumentType(documentType: string): Observable<DocumentPrintMapping> {
    return this.http.get<DocumentPrintMapping>(`${this.baseUrl}/mappings/${encodeURIComponent(documentType)}`);
  }

  upsertMapping(request: DocumentPrintMappingRequest): Observable<DocumentPrintMapping> {
    return this.http.put<DocumentPrintMapping>(`${this.baseUrl}/mappings`, request);
  }

  listTemplates(): Observable<PrintTemplate[]> {
    return this.http.get<PrintTemplate[]>(`${this.baseUrl}/templates`);
  }

  createTemplate(request: PrintTemplateRequest): Observable<PrintTemplate> {
    return this.http.post<PrintTemplate>(`${this.baseUrl}/templates`, request);
  }

  updateTemplate(id: number, request: PrintTemplateRequest): Observable<PrintTemplate> {
    return this.http.put<PrintTemplate>(`${this.baseUrl}/templates/${id}`, request);
  }

  setDefaultTemplate(id: number): Observable<PrintTemplate> {
    return this.http.patch<PrintTemplate>(`${this.baseUrl}/templates/${id}/default`, {});
  }

  listPrintJobs(page = 0, size = 20, documentType?: string, status?: string): Observable<PageResponse<PrintJob>> {
    let params = new HttpParams().set('page', page).set('size', size);
    if (documentType) params = params.set('documentType', documentType);
    if (status) params = params.set('status', status);
    return this.http.get<PageResponse<PrintJob>>(`${this.baseUrl}/jobs`, { params });
  }

  recordPrintJob(request: PrintJobCreateRequest): Observable<PrintJob> {
    return this.http.post<PrintJob>(`${this.baseUrl}/jobs`, request);
  }

  updatePrintJobStatus(id: number, status: string, errorMessage?: string | null): Observable<PrintJob> {
    return this.http.patch<PrintJob>(`${this.baseUrl}/jobs/${id}/status`, { status, errorMessage });
  }
}

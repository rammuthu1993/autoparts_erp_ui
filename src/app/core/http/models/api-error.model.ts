export interface ApiFieldError {
  field: string;
  message: string;
}

export interface ApiError {
  timestamp?: string;
  status: number;
  code: string;
  error: string;
  message: string;
  path?: string;
  correlationId?: string;
  fieldErrors?: ApiFieldError[];
}

export interface SseErrorEvent {
  code: string;
  message: string;
  correlationId?: string;
}

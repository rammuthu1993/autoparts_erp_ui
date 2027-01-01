export interface ApiResponse<T> {
  success: boolean;
  code?: string;
  message: string;
  data: T;
  timestamp?: string;
  correlationId?: string;
}

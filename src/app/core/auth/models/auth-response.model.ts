export interface LoginResponse {
  accessToken: string;
  refreshToken?: string | null;
  tokenType: string;
  expiresInSeconds: number;
  refreshExpiresInSeconds: number;
  username: string;
}

export interface LoginResponse {
  accessToken: string;
  tokenType: string;
  expiresInSeconds: number;
  refreshExpiresInSeconds: number;
  username: string;
}

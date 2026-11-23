export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (message = "Sesi tidak valid atau sudah berakhir") =>
  new AppError(401, "unauthorized", message);
export const forbidden = (message = "Anda tidak memiliki izin untuk tindakan ini") =>
  new AppError(403, "forbidden", message);
export const notFound = (message = "Data tidak ditemukan") => new AppError(404, "not_found", message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const tooMany = (message: string, details?: unknown) => new AppError(429, "rate_limited", message, details);
export const upstream = (code: string, message: string, details?: unknown) =>
  new AppError(502, code, message, details);
export const unavailable = (code: string, message: string, details?: unknown) =>
  new AppError(503, code, message, details);

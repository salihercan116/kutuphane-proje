export class AppError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (msg: string) => new AppError(404, msg);
export const badRequest = (msg: string, details?: unknown) => new AppError(400, msg, details);
export const conflict = (msg: string, details?: unknown) => new AppError(409, msg, details);

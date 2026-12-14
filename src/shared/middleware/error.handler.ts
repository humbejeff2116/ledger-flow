import { Request, Response, NextFunction } from 'express';


// 1. Custom ProblemError class
export class ProblemError extends Error {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  extensions: Record<string, any>;

  constructor({ type, title, status, detail, instance, extensions = {} }: {
    type?: string;
    title: string;
    status?: number;
    detail?: string;
    instance?: string;
    extensions?: Record<string, any>;
  }) {
    super(detail || title);
    this.type = type || 'about:blank';
    this.title = title;
    this.status = status || 500;
    this.detail = detail;
    this.instance = instance;
    this.extensions = extensions;
  }
}

export function errorHandler(
  err: ProblemError, 
  req: Request & { id?: string }, 
  res: Response, 
  next: NextFunction
) {
  const isProblem = err instanceof ProblemError;
  const status = isProblem ? err.status : 500;

  // Never leak stack traces or internal DB errors in 500 responses
  const payload = {
    type: isProblem ? err.type : 'https://example.com',
    title: isProblem ? err.title : 'Internal Server Error',
    status,
    detail: isProblem ? err.detail : 'An unexpected error occurred while processing your request.',
    instance: err.instance || req.originalUrl,
    traceId: req.id || req.headers['x-request-id'],
    ...(isProblem ? err.extensions : {})
  };

  if (status >= 500) {
    console.error('[Unhandled Error]', { traceId: payload.traceId, err });
  }

  res
    .status(status)
    .type('application/problem+json')
    .json(payload);
}
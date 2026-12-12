import { Request, Response, NextFunction } from 'express';


export function notFoundHandler(req: Request, res: Response, next: NextFunction) {
  res.status(404).json({
    type: 'https://example.com/not-found',
    title: 'Resource Not Found',
    status: 404,
    detail: `The requested resource ${req.originalUrl} was not found on this server.`,
    instance: req.originalUrl,
  });
}
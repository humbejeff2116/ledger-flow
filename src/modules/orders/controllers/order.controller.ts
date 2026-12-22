import { Request, Response, NextFunction } from 'express';
import { orderService } from '../services/order.service';
import { ProblemError } from '@shared/middleware/error.handler';
import { ServiceError } from '@modules/users';
import { orderRepository } from '../db/repository/order.repo';

class OrderController {
  async createOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const idempotencyKey =
        (req.header('idempotency-key') ?? (req.body as { idempotencyKey?: string })?.idempotencyKey)?.trim();

        console.log(req.body)
      const { userId, amountCents, currency } = req.body as {
        userId?: string;
        amountCents?: number;
        currency?: string;
      };

      if (!idempotencyKey) {
        return next(
          new ProblemError({
            type: 'https://example.com/errors/validation',
            title: 'Missing Idempotency-Key',
            status: 400,
            detail: 'Provide an Idempotency-Key header to create an order safely.',
            instance: req.originalUrl,
          })
        );
      }

      if (!userId || typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents <= 0) {
        return next(
          new ProblemError({
            type: 'https://example.com/errors/validation',
            title: 'Validation Error',
            status: 400,
            detail: 'Field "userId" is required and "amountCents" must be a positive integer.',
            instance: req.originalUrl,
          })
        );
      }

      const result = await orderService.createOrder({
        userId,
        amountCents,
        currency,
        idempotencyKey,
      });

      const status = result.idempotentReplay ? 200 : 201;
      res.status(status).json({
        data: result.order,
        idempotentReplay: result.idempotentReplay,
      });
    } catch (err) {
      if (err instanceof ServiceError) {
        return next(
          new ProblemError({
            type: 'https://example.com/errors/order',
            title: 'Order Request Failed',
            status: err.status,
            detail: err.message,
            instance: req.originalUrl,
          })
        );
      }
      return next(err);
    }
  }

  async getOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params as { id: string };
      const requirePrimary = req.query.consistency === 'strong';
      const result = await orderService.getOrderByIdWithMeta(id, { requirePrimary });

      res.setHeader('X-Read-Source', result.source);
      if (result.lagMs !== null) {
        res.setHeader('X-Replica-Lag-Ms', String(result.lagMs));
      }

      res.status(200).json({
        data: result.order,
        meta: {
          readSource: result.source,
          replicaLagMs: result.lagMs,
        },
      });
    } catch (err) {
      if (err instanceof ServiceError) {
        return next(
          new ProblemError({
            type: 'https://example.com/errors/order',
            title: err.status === 404 ? 'Order Not Found' : 'Order Lookup Failed',
            status: err.status,
            detail: err.message,
            instance: req.originalUrl,
          })
        );
      }
      return next(err);
    }
  }
}

export const orderController = new OrderController();
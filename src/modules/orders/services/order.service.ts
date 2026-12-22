import { ServiceError } from '@modules/users';
import { orderRepository } from '../db/repository/order.repo';

function extractPgCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code ?? record.cause?.code;
}

class OrderService {
  async createOrder(input: {
    userId: string;
    amountCents: number;
    currency?: string;
    idempotencyKey: string;
  }) {
    const existing = await orderRepository.findByIdempotencyKey(input.idempotencyKey);
    if (existing) {
      return { order: existing, idempotentReplay: true };
    }

    try {
      const created = await orderRepository.createOrderWithOutbox(input);
      return { order: created.order, outboxEvent: created.outboxEvent, idempotentReplay: false };
    } catch (err) {
      const pgCode = extractPgCode(err);

      if (pgCode === '23505') {
        const raceWinner = await orderRepository.findByIdempotencyKey(input.idempotencyKey);
        if (raceWinner) {
          return { order: raceWinner, idempotentReplay: true };
        }
        throw new ServiceError('Duplicate idempotency key', 409);
      }

      if (pgCode === '23503') {
        throw new ServiceError(`User ${input.userId} does not exist`, 400);
      }

      const message = err instanceof Error ? err.message : 'Unknown error';
      throw new ServiceError(`Failed to create order: ${message}`, 500);
    }
  }

  async getOrder(orderId: string, requirePrimary = false) {
    let order;
    try {
      order = await orderRepository.getOrderById(orderId, requirePrimary);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      throw new ServiceError(`Failed to fetch order ${orderId}: ${message}`, 500);
    }

    if (!order) {
      throw new ServiceError(`Order ${orderId} not found`, 404);
    }

    return order;
  }

  async getOrderByIdWithMeta(
    id: string, 
    options?: {
    requirePrimary?: boolean | undefined;
    maxLagMs?: number | undefined;
}) {
    let res;
    try {
      res = await orderRepository.getOrderByIdWithMeta(id, options);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      throw new ServiceError(`Failed to fetch order ${id}: ${message}`, 500);
    }

    if (!res.order) {
      throw new ServiceError(`Order ${id} not found`, 404);
    }

    return res;
  }
}

export const orderService = new OrderService();
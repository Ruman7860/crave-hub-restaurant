export const EventTypes = {
  PAYMENT_SUCCESS: 'PAYMENT_SUCCESS',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  ORDER_CREATED: 'ORDER_CREATED',
  ORDER_CANCELLED: 'ORDER_CANCELLED',
  REFUND_COMPLETED: 'REFUND_COMPLETED',
} as const;

export const RoutingKeys = {
  PAYMENT_SUCCESS: 'payment.success',
  PAYMENT_FAILED: 'payment.failed',
  ORDER_CREATED: 'order.created',
  ORDER_CANCELLED: 'order.cancelled',
  REFUND_COMPLETED: 'refund.completed',
} as const;

export const EXCHANGE_NAME = 'cravehub.events';

export interface EventEnvelope<T = any> {
  eventId: string;
  eventType: string;
  version: number;
  timestamp: string;
  payload: T;
}

export interface PaymentSuccessPayload {
  orderId: string;
  paymentId: string;
  amount: number;
  provider: string;
  providerPaymentId: string;
}

export interface PaymentFailedPayload {
  orderId: string;
  paymentId: string;
  reason?: string;
}

import { api } from './api';

export type OrderPurchase = {
  id: string;
  workOrderReference: string;
  equipmentItemId: string;
  item: string;
  quantity: number;
  reason: string;
  maxTotalCents: number;
  status: 'pending_approval' | 'approved' | 'purchased' | 'declined' | 'cancelled' | 'refunded';
  approvedAt: string | null;
  receiptReference: string | null;
  actualTotalCents: number | null;
  refundReceiptReference: string | null;
  refundTotalCents: number | null;
  createdAt: string;
};

export const orderPurchaseStatus: Record<OrderPurchase['status'], string> = {
  pending_approval: 'Awaiting approval',
  approved: 'Approved',
  purchased: 'Purchased',
  declined: 'Declined',
  cancelled: 'Cancelled',
  refunded: 'Refund recorded',
};

const orderPurchasesPath = (reference: string) => '/api/workspace/orders/' + encodeURIComponent(reference) + '/purchases';

export function orderPurchasesFor(reference: string) {
  return api<OrderPurchase[]>(orderPurchasesPath(reference));
}

export function decideOrderPurchase(reference: string, id: string, approve: boolean) {
  return api<OrderPurchase>(orderPurchasesPath(reference) + '/' + encodeURIComponent(id) + (approve ? '/approve' : '/decline'), {});
}

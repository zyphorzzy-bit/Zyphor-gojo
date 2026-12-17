
"use strict";

const crypto = require("crypto");
const storage = require("./storage");

const VALID_STATUSES = [
  "pending",
  "paid",
  "processing",
  "delivered",
  "cancelled",
  "refunded",
  "failed"
];

function getOrders() {
  const data = storage.getData();

  if (!data.orders || typeof data.orders !== "object") {
    data.orders = {};
  }

  return data.orders;
}

function getHistory() {
  const data = storage.getData();

  if (!Array.isArray(data.orderHistory)) {
    data.orderHistory = [];
  }

  return data.orderHistory;
}

function addHistory(order, action, details = {}) {
  const history = getHistory();

  history.push({
    id: crypto.randomUUID(),
    orderId: order.id,
    guildId: order.guildId,
    userId: order.userId,
    action,
    details,
    createdAt: Date.now()
  });

  if (history.length > 10000) {
    history.splice(0, history.length - 10000);
  }
}

function getOrder(orderId) {
  if (!orderId) return null;

  const order = getOrders()[String(orderId)];

  return order || null;
}

function listOrders(options = {}) {
  return Object.values(getOrders())
    .filter(order => {
      if (
        options.guildId &&
        order.guildId !== String(options.guildId)
      ) {
        return false;
      }

      if (
        options.userId &&
        order.userId !== String(options.userId)
      ) {
        return false;
      }

      if (
        options.status &&
        order.status !== options.status &&
        order.paymentStatus !== options.status
      ) {
        return false;
      }

      if (
        options.paymentStatus &&
        order.paymentStatus !== options.paymentStatus
      ) {
        return false;
      }

      return true;
    })
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

async function updateOrderStatus(orderId, status, options = {}) {
  const order = getOrder(orderId);

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  if (!VALID_STATUSES.includes(status)) {
    throw new Error("Status de pedido inválido.");
  }

  const previousStatus = order.status || "pending";

  if (
    previousStatus === "refunded" ||
    previousStatus === "cancelled"
  ) {
    throw new Error("Este pedido já foi encerrado.");
  }

  if (
    previousStatus === "delivered" &&
    status !== "refunded"
  ) {
    throw new Error("Um pedido entregue não pode voltar a outro status.");
  }

  order.status = status;
  order.updatedAt = Date.now();

  if (status === "cancelled") {
    order.cancelledAt = Date.now();
    order.cancelReason = String(options.reason || "").slice(0, 300);
  }

  if (status === "delivered") {
    order.deliveredAt = Date.now();
  }

  if (status === "refunded") {
    order.refundedAt = Date.now();
    order.refundReason = String(options.reason || "").slice(0, 300);
  }

  if (options.updatedBy) {
    order.updatedBy = String(options.updatedBy);
  }

  addHistory(order, "status_changed", {
    previousStatus,
    newStatus: status,
    reason: options.reason || null,
    updatedBy: options.updatedBy || null
  });

  await storage.save();

  return { ...order };
}

async function cancelOrder(orderId, options = {}) {
  const order = getOrder(orderId);

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  if (
    order.status === "delivered" ||
    order.status === "refunded"
  ) {
    throw new Error("Este pedido não pode ser cancelado.");
  }

  if (order.paymentStatus === "paid") {
    throw new Error(
      "O pagamento já foi confirmado. Faça a análise de reembolso separadamente."
    );
  }

  return updateOrderStatus(orderId, "cancelled", options);
}

async function markOrderPaid(orderId, paymentData = {}) {
  const order = getOrder(orderId);

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  if (
    order.paymentStatus === "paid" ||
    order.status === "delivered"
  ) {
    return {
      success: true,
      alreadyPaid: true,
      order: { ...order }
    };
  }

  if (
    order.status === "cancelled" ||
    order.status === "refunded"
  ) {
    throw new Error("O pedido foi encerrado e não pode ser pago.");
  }

  order.paymentStatus = "paid";
  order.status = "paid";
  order.paidAt = Date.now();
  order.updatedAt = Date.now();

  if (paymentData.transactionId) {
    order.transactionId = String(paymentData.transactionId);
  }

  if (paymentData.provider) {
    order.paymentProvider = String(paymentData.provider);
  }

  addHistory(order, "payment_confirmed", {
    provider: paymentData.provider || null,
    transactionId: paymentData.transactionId || null
  });

  await storage.save();

  return {
    success: true,
    alreadyPaid: false,
    order: { ...order }
  };
}

async function markOrderRefunded(orderId, options = {}) {
  const order = getOrder(orderId);

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  if (order.paymentStatus !== "paid") {
    throw new Error("Não existe pagamento confirmado neste pedido.");
  }

  if (order.status === "refunded") {
    return { ...order };
  }

  order.paymentStatus = "refunded";

  return updateOrderStatus(orderId, "refunded", options);
}

function getOrderHistory(orderId, limit = 50) {
  const max = Math.max(1, Math.min(Number(limit) || 50, 200));

  return getHistory()
    .filter(item => item.orderId === String(orderId))
    .slice(-max)
    .reverse();
}

function getOrderStatistics(guildId = null) {
  const orders = Object.values(getOrders()).filter(order => {
    return !guildId || order.guildId === String(guildId);
  });

  const stats = {
    total: orders.length,
    pending: 0,
    paid: 0,
    processing: 0,
    delivered: 0,
    cancelled: 0,
    refunded: 0,
    failed: 0,
    revenueCents: 0
  };

  for (const order of orders) {
    const status = order.status || "pending";

    if (Object.prototype.hasOwnProperty.call(stats, status)) {
      stats[status]++;
    }

    if (
      order.paymentStatus === "paid" &&
      order.status !== "refunded"
    ) {
      stats.revenueCents += Number(order.totalCents || 0);
    }
  }

  return stats;
}

module.exports = {
  VALID_STATUSES,
  getOrder,
  listOrders,
  updateOrderStatus,
  cancelOrder,
  markOrderPaid,
  markOrderRefunded,
  getOrderHistory,
  getOrderStatistics
};

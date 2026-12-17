
"use strict";

const crypto = require("crypto");
const storage = require("./storage");
const plans = require("./plans");

function getSubscriptions() {
  const data = storage.getData();

  if (!data.subscriptions || typeof data.subscriptions !== "object") {
    data.subscriptions = {};
  }

  return data.subscriptions;
}

function getHistory() {
  const data = storage.getData();

  if (!Array.isArray(data.subscriptionHistory)) {
    data.subscriptionHistory = [];
  }

  return data.subscriptionHistory;
}

function createId() {
  return crypto.randomUUID();
}

function addHistory(subscription, action, details = {}) {
  const history = getHistory();

  history.push({
    id: createId(),
    subscriptionId: subscription.id,
    guildId: subscription.guildId,
    planId: subscription.planId,
    action,
    details,
    createdAt: Date.now()
  });

  if (history.length > 5000) {
    history.splice(0, history.length - 5000);
  }
}

function getSubscription(subscriptionId) {
  const subscriptions = getSubscriptions();

  return subscriptions[String(subscriptionId)] || null;
}

function getServerSubscription(guildId) {
  const subscriptions = getSubscriptions();

  return Object.values(subscriptions)
    .filter(item =>
      item.guildId === String(guildId) &&
      ["active", "pending"].includes(item.status)
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0] || null;
}

function listSubscriptions(options = {}) {
  const subscriptions = Object.values(getSubscriptions());

  return subscriptions.filter(item => {
    if (options.guildId &&
        item.guildId !== String(options.guildId)) {
      return false;
    }

    if (options.status && item.status !== options.status) {
      return false;
    }

    if (options.planId && item.planId !== options.planId) {
      return false;
    }

    return true;
  });
}

async function createSubscription(options = {}) {
  const guildId = String(options.guildId || "");
  const planId = String(options.planId || "").toLowerCase();
  const durationDays = Number(options.durationDays || 30);

  if (!guildId) {
    throw new Error("ID do servidor não informado.");
  }

  const plan = plans.getPlanDefinition(planId);

  if (!plan || plan.id === "free" || plan.active === false) {
    throw new Error("Plano pago inválido ou desativado.");
  }

  if (
    !Number.isInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > 3650
  ) {
    throw new Error("Duração da assinatura inválida.");
  }

  const current = getServerSubscription(guildId);

  if (current && current.status === "active") {
    throw new Error("Este servidor já possui uma assinatura ativa.");
  }

  const subscription = {
    id: createId(),
    guildId,
    planId,
    status: "pending",
    durationDays,
    createdAt: Date.now(),
    activatedAt: null,
    expiresAt: null,
    cancelledAt: null,
    createdBy: options.createdBy
      ? String(options.createdBy)
      : null,
    paymentReference: options.paymentReference
      ? String(options.paymentReference)
      : null,
    source: String(options.source || "manual")
  };

  getSubscriptions()[subscription.id] = subscription;

  addHistory(subscription, "created");

  await storage.save();

  return { ...subscription };
}

/*
 * ATENÇÃO:
 * Chame esta função somente depois de uma confirmação de pagamento
 * validada pelo módulo payments.js ou após uma concessão administrativa.
 */
async function activateSubscription(subscriptionId, options = {}) {
  const subscription = getSubscription(subscriptionId);

  if (!subscription) {
    throw new Error("Assinatura não encontrada.");
  }

  if (subscription.status === "cancelled") {
    throw new Error("Esta assinatura foi cancelada.");
  }

  if (subscription.status === "active") {
    return { ...subscription };
  }

  const now = Date.now();

  const result = await plans.setServerPlan(
    subscription.guildId,
    subscription.planId,
    {
      days: subscription.durationDays,
      source: options.source || "subscription",
      updatedBy: options.updatedBy,
      reference: subscription.id
    }
  );

  const server = storage.getServer(subscription.guildId);

  server.plan.subscriptionId = subscription.id;

  subscription.status = "active";
  subscription.activatedAt = now;
  subscription.expiresAt = result.expiresAt;
  subscription.activatedBy = options.updatedBy
    ? String(options.updatedBy)
    : null;

  addHistory(subscription, "activated", {
    source: options.source || "subscription"
  });

  await storage.save();

  return { ...subscription };
}

async function renewSubscription(subscriptionId, options = {}) {
  const subscription = getSubscription(subscriptionId);

  if (!subscription) {
    throw new Error("Assinatura não encontrada.");
  }

  if (subscription.status === "cancelled") {
    throw new Error("Não é possível renovar uma assinatura cancelada.");
  }

  if (subscription.status !== "active" &&
      subscription.status !== "expired") {
    throw new Error("A assinatura não está ativa ou vencida.");
  }

  const days = Number(options.durationDays || subscription.durationDays);

  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > 3650
  ) {
    throw new Error("Duração da renovação inválida.");
  }

  const server = storage.getServer(subscription.guildId);

  if (
    server.plan &&
    server.plan.subscriptionId &&
    server.plan.subscriptionId !== subscription.id
  ) {
    throw new Error(
      "O plano do servidor foi substituído por outra assinatura ou alteração administrativa."
    );
  }

  const currentPlan = plans.getServerPlan(subscription.guildId);

  let result;

  if (currentPlan.id === subscription.planId) {
    result = await plans.renewServerPlan(
      subscription.guildId,
      {
        days,
        updatedBy: options.updatedBy
      }
    );
  } else {
    result = await plans.setServerPlan(
      subscription.guildId,
      subscription.planId,
      {
        days,
        source: "subscription_renewal",
        updatedBy: options.updatedBy,
        reference: subscription.id
      }
    );
  }

  const updatedServer = storage.getServer(subscription.guildId);
  updatedServer.plan.subscriptionId = subscription.id;

  subscription.status = "active";
  subscription.durationDays = days;
  subscription.expiresAt = result.expiresAt;
  subscription.renewedAt = Date.now();

  addHistory(subscription, "renewed", { days });

  await storage.save();

  return { ...subscription };
}

async function cancelSubscription(subscriptionId, options = {}) {
  const subscription = getSubscription(subscriptionId);

  if (!subscription) {
    throw new Error("Assinatura não encontrada.");
  }

  if (subscription.status === "cancelled") {
    return { ...subscription };
  }

  const server = storage.getServer(subscription.guildId);

  subscription.status = "cancelled";
  subscription.cancelledAt = Date.now();
  subscription.cancelReason = String(
    options.reason || "Cancelada manualmente."
  ).slice(0, 300);
  subscription.cancelledBy = options.cancelledBy
    ? String(options.cancelledBy)
    : null;

  /*
   * Se esta ainda for a assinatura que controla o plano,
   * o servidor volta ao plano Free.
   */
  if (
    server.plan &&
    server.plan.subscriptionId === subscription.id
  ) {
    await plans.removeServerPlan(
      subscription.guildId,
      {
        source: "subscription_cancelled",
        updatedBy: options.cancelledBy
      }
    );
  }

  addHistory(subscription, "cancelled", {
    reason: subscription.cancelReason
  });

  await storage.save();

  return { ...subscription };
}

async function expireSubscriptions() {
  const subscriptions = getSubscriptions();
  let expiredCount = 0;

  for (const subscription of Object.values(subscriptions)) {
    if (
      subscription.status !== "active" ||
      !subscription.expiresAt ||
      Date.now() < Number(subscription.expiresAt)
    ) {
      continue;
    }

    subscription.status = "expired";
    subscription.expiredAt = Date.now();

    const server = storage.getServer(subscription.guildId);

    if (
      server.plan &&
      server.plan.subscriptionId === subscription.id
    ) {
      await plans.removeServerPlan(
        subscription.guildId,
        { source: "subscription_expired" }
      );
    }

    addHistory(subscription, "expired");

    expiredCount++;
  }

  if (expiredCount > 0) {
    await storage.save();
  }

  return expiredCount;
}

function getSubscriptionHistory(guildId, limit = 50) {
  const max = Math.max(1, Math.min(Number(limit) || 50, 200));

  return getHistory()
    .filter(item =>
      !guildId || item.guildId === String(guildId)
    )
    .slice(-max)
    .reverse();
}

module.exports = {
  createSubscription,
  activateSubscription,
  renewSubscription,
  cancelSubscription,
  expireSubscriptions,
  getSubscription,
  getServerSubscription,
  listSubscriptions,
  getSubscriptionHistory
};

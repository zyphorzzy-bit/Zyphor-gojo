"use strict";

const storage = require("./storage");
const config = require("./config");

const DEFAULT_PLANS = {
  free: {
    id: "free",
    name: "Free",
    description: "Plano gratuito com funções normais do Gojo.",
    durationDays: null,
    features: [
      "basic_commands",
      "basic_moderation",
      "basic_logs",
      "basic_tickets"
    ],
    limits: {
      ticketPanels: 1,
      products: 0,
      giveaways: 2,
      customPanels: 0
    },
    active: true
  },

  vip: {
    id: "vip",
    name: "VIP",
    description: "Acesso VIP e personalização completa do Gojo.",
    durationDays: 30,
    prices: {
      monthly: 7.90,
      yearly: 90.70
    },
    features: [
      "basic_commands",
      "basic_moderation",
      "basic_logs",
      "basic_tickets",
      "advanced_moderation",
      "advanced_logs",
      "username_sniper",
      "giveaways",
      "welcome",
      "shop",
      "pix_payments",
      "automatic_delivery",
      "economy",
      "advanced_panels",
      "security",
      "ai",
      "custom_avatar",
      "custom_banner",
      "custom_name",
      "custom_bio",
      "custom_prefix"
    ],
    limits: {
      ticketPanels: 25,
      products: 100,
      giveaways: 100,
      customPanels: 25
    },
    active: true
  }
};

function getData() {
  const data = storage.getData();

  if (!data.global || typeof data.global !== "object") {
    data.global = {};
  }

  if (!data.global.plans || typeof data.global.plans !== "object") {
    data.global.plans = {};
  }

  return data.global.plans;
}

function getPlanDefinition(planId) {
  const id = String(planId || "").toLowerCase();
  const customPlans = getData();

  if (id === "basic" || id === "premium") {
    return null;
  }

  if (customPlans[id]) {
    return customPlans[id];
  }

  return DEFAULT_PLANS[id] || null;
}

function listPlans(includeInactive = false) {
  return Object.values(DEFAULT_PLANS).filter(plan => {
    return includeInactive || plan.active !== false;
  });
}

function getServerPlan(guildId) {
  if (!guildId) {
    throw new Error("ID do servidor não informado.");
  }

  const server = storage.getServer(String(guildId));

  if (!server.plan || typeof server.plan !== "object") {
    server.plan = {
      id: "free",
      status: "active",
      startedAt: null,
      expiresAt: null,
      source: "default",
      updatedAt: Date.now()
    };
  }

  const savedId = String(server.plan.id || "free").toLowerCase();

  if (savedId === "basic" || savedId === "premium") {
    server.plan = {
      id: "free",
      status: "active",
      startedAt: null,
      expiresAt: null,
      source: "legacy_migration",
      updatedAt: Date.now()
    };

    storage.save().catch(error => {
      console.error("[PLANS MIGRATION]", error);
    });
  }

  const plan = getPlanDefinition(server.plan.id);

  if (!plan) {
    return {
      id: "free",
      status: "active",
      expired: false,
      definition: DEFAULT_PLANS.free
    };
  }

  const expiresAt = server.plan.expiresAt;

  const expired =
    expiresAt !== null &&
    expiresAt !== undefined &&
    Date.now() >= Number(expiresAt);

  return {
    id: expired ? "free" : plan.id,
    status: expired ? "expired" : server.plan.status,
    expired,
    startedAt: server.plan.startedAt,
    expiresAt: server.plan.expiresAt,
    source: server.plan.source,
    definition: expired ? DEFAULT_PLANS.free : plan
  };
}

function hasFeature(guildId, feature) {
  if (!guildId || !feature) return false;

  const ownerId = String(config.OWNER_ID || "");
  const server = storage.getServer(String(guildId));

  if (
    server.ownerUserId &&
    String(server.ownerUserId) === ownerId
  ) {
    return true;
  }

  const current = getServerPlan(guildId);

  if (current.status !== "active") return false;

  return current.definition.features.includes(
    String(feature).toLowerCase()
  );
}

function getLimit(guildId, limitName) {
  const current = getServerPlan(guildId);

  if (current.status !== "active") return 0;

  const value = current.definition.limits?.[limitName];

  return Number.isFinite(Number(value))
    ? Number(value)
    : 0;
}

async function setServerPlan(guildId, planId, options = {}) {
  if (!guildId) {
    throw new Error("ID do servidor não informado.");
  }

  const id = String(planId || "").toLowerCase();

  if (id === "basic" || id === "premium") {
    throw new Error("Esse plano não existe mais.");
  }

  const plan = getPlanDefinition(id);

  if (!plan || plan.active === false) {
    throw new Error("Plano inexistente ou desativado.");
  }

  const days = id === "free"
    ? null
    : Number(options.days || 30);

  if (
    id === "vip" &&
    ![30, 365].includes(days)
  ) {
    throw new Error("O VIP deve ter duração de 30 ou 365 dias.");
  }

  const server = storage.getServer(String(guildId));
  const now = Date.now();

  server.plan = {
    id: plan.id,
    status: "active",
    startedAt: now,
    expiresAt: id === "free"
      ? null
      : now + days * 24 * 60 * 60 * 1000,
    source: String(options.source || "manual"),
    updatedAt: now,
    updatedBy: options.updatedBy
      ? String(options.updatedBy)
      : null,
    reference: options.reference
      ? String(options.reference)
      : null
  };

  await storage.save();

  return getServerPlan(guildId);
}

async function renewServerPlan(guildId, options = {}) {
  const server = storage.getServer(String(guildId));
  const currentPlan = server.plan;

  if (!currentPlan || currentPlan.id !== "vip") {
    throw new Error("O servidor não possui VIP para renovar.");
  }

  const days = Number(options.days || 30);

  if (![30, 365].includes(days)) {
    throw new Error("A renovação deve ser de 30 ou 365 dias.");
  }

  const now = Date.now();
  const previousExpiration = Number(currentPlan.expiresAt || 0);

  currentPlan.expiresAt =
    Math.max(now, previousExpiration) +
    days * 24 * 60 * 60 * 1000;

  currentPlan.status = "active";
  currentPlan.updatedAt = now;

  if (options.updatedBy) {
    currentPlan.updatedBy = String(options.updatedBy);
  }

  await storage.save();

  return getServerPlan(guildId);
}

async function removeServerPlan(guildId, options = {}) {
  const server = storage.getServer(String(guildId));

  server.plan = {
    id: "free",
    status: "active",
    startedAt: Date.now(),
    expiresAt: null,
    source: String(options.source || "manual_removal"),
    updatedAt: Date.now(),
    updatedBy: options.updatedBy
      ? String(options.updatedBy)
      : null
  };

  await storage.save();

  return getServerPlan(guildId);
}

async function createCustomPlan(planId, definition) {
  throw new Error("Planos personalizados foram desativados.");
}

async function setPlanStatus(planId, active) {
  throw new Error("Somente Free e VIP estão disponíveis.");
}

async function cleanExpiredPlans() {
  const data = storage.getData();
  let changed = 0;

  for (const [guildId, server] of Object.entries(data.servers || {})) {
    if (!server.plan) continue;

    if (
      server.plan.id === "basic" ||
      server.plan.id === "premium"
    ) {
      server.plan = {
        id: "free",
        status: "active",
        startedAt: null,
        expiresAt: null,
        source: "legacy_migration",
        updatedAt: Date.now()
      };

      changed++;
      continue;
    }

    if (server.plan.id !== "vip") continue;

    const expiresAt = Number(server.plan.expiresAt || 0);

    if (
      server.plan.status === "active" &&
      expiresAt > 0 &&
      Date.now() >= expiresAt
    ) {
      server.plan.status = "expired";
      server.plan.expiredAt = Date.now();
      changed++;
    }
  }

  if (changed > 0) {
    await storage.save();
  }

  return changed;
}

module.exports = {
  DEFAULT_PLANS,
  getPlanDefinition,
  listPlans,
  getServerPlan,
  hasFeature,
  getLimit,
  setServerPlan,
  renewServerPlan,
  removeServerPlan,
  createCustomPlan,
  setPlanStatus,
  cleanExpiredPlans
};

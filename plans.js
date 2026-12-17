
"use strict";

const storage = require("./storage");
const config = require("./config");

const DEFAULT_PLANS = {
  free: {
    id: "free",
    name: "Free",
    description: "Plano gratuito do Gojo.",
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

  basic: {
    id: "basic",
    name: "Basic",
    description: "Recursos adicionais para servidores.",
    durationDays: 30,
    features: [
      "basic_commands",
      "basic_moderation",
      "basic_logs",
      "basic_tickets",
      "advanced_moderation",
      "advanced_logs",
      "giveaways",
      "welcome"
    ],
    limits: {
      ticketPanels: 5,
      products: 25,
      giveaways: 20,
      customPanels: 5
    },
    active: true
  },

  premium: {
    id: "premium",
    name: "Premium",
    description: "Acesso ampliado aos recursos do Gojo.",
    durationDays: 30,
    features: [
      "basic_commands",
      "basic_moderation",
      "basic_logs",
      "basic_tickets",
      "advanced_moderation",
      "advanced_logs",
      "giveaways",
      "welcome",
      "shop",
      "pix_payments",
      "automatic_delivery",
      "economy",
      "advanced_panels",
      "security",
      "ai"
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

  if (customPlans[id]) {
    return customPlans[id];
  }

  return DEFAULT_PLANS[id] || null;
}

function listPlans(includeInactive = false) {
  const customPlans = getData();

  const combined = {
    ...DEFAULT_PLANS,
    ...customPlans
  };

  return Object.values(combined).filter(plan => {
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

  const plan = getPlanDefinition(server.plan.id);

  if (!plan) {
    return {
      id: "free",
      status: "active",
      expired: false,
      definition: DEFAULT_PLANS.free
    };
  }

  const expired =
    server.plan.expiresAt !== null &&
    server.plan.expiresAt !== undefined &&
    Date.now() >= Number(server.plan.expiresAt);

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

  const plan = getPlanDefinition(planId);

  if (!plan || plan.active === false) {
    throw new Error("Plano inexistente ou desativado.");
  }

  const days = options.days !== undefined
    ? Number(options.days)
    : Number(plan.durationDays);

  if (
    plan.id !== "free" &&
    (!Number.isInteger(days) || days < 1 || days > 3650)
  ) {
    throw new Error("Duração do plano inválida.");
  }

  const server = storage.getServer(String(guildId));
  const now = Date.now();

  server.plan = {
    id: plan.id,
    status: "active",
    startedAt: now,
    expiresAt: plan.id === "free"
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

  if (!currentPlan || !currentPlan.id || currentPlan.id === "free") {
    throw new Error("O servidor não possui um plano pago para renovar.");
  }

  const plan = getPlanDefinition(currentPlan.id);

  if (!plan) {
    throw new Error("Plano atual não encontrado.");
  }

  const days = Number(options.days || plan.durationDays || 30);

  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new Error("Duração da renovação inválida.");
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
  const id = String(planId || "").toLowerCase().trim();

  if (!/^[a-z0-9_-]{2,30}$/.test(id)) {
    throw new Error("Identificador do plano inválido.");
  }

  if (DEFAULT_PLANS[id]) {
    throw new Error("Não é permitido substituir um plano padrão.");
  }

  if (!definition || typeof definition !== "object") {
    throw new Error("Definição do plano inválida.");
  }

  if (!Array.isArray(definition.features)) {
    throw new Error("Informe os recursos do plano.");
  }

  const durationDays = definition.durationDays === null
    ? null
    : Number(definition.durationDays);

  if (
    durationDays !== null &&
    (!Number.isInteger(durationDays) ||
      durationDays < 1 ||
      durationDays > 3650)
  ) {
    throw new Error("Duração do plano inválida.");
  }

  const limits = {};

  for (const [name, value] of Object.entries(definition.limits || {})) {
    const number = Number(value);

    if (!Number.isInteger(number) || number < 0) {
      throw new Error(`Limite inválido: ${name}`);
    }

    limits[name] = number;
  }

  const plans = getData();

  plans[id] = {
    id,
    name: String(definition.name || id).slice(0, 60),
    description: String(definition.description || "").slice(0, 300),
    durationDays,
    features: [...new Set(
      definition.features.map(item =>
        String(item).toLowerCase().trim()
      )
    )],
    limits,
    active: definition.active !== false,
    createdAt: Date.now()
  };

  await storage.save();

  return plans[id];
}

async function setPlanStatus(planId, active) {
  const id = String(planId || "").toLowerCase();
  const plans = getData();

  if (DEFAULT_PLANS[id]) {
    throw new Error("O status dos planos padrão não pode ser alterado aqui.");
  }

  if (!plans[id]) {
    throw new Error("Plano personalizado não encontrado.");
  }

  plans[id].active = Boolean(active);
  plans[id].updatedAt = Date.now();

  await storage.save();

  return plans[id];
}

async function cleanExpiredPlans() {
  const data = storage.getData();
  let changed = 0;

  for (const [guildId, server] of Object.entries(data.servers || {})) {
    if (!server.plan || server.plan.id === "free") continue;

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

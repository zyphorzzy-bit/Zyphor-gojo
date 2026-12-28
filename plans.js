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
  const all = [...Object.values(DEFAULT_PLANS), ...Object.values(getData())];
  return all.filter(plan => includeInactive || plan.active !== false);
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
    : options.days === null
      ? null
      : Number(options.days || plan.durationDays || 30);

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
    expiresAt: id === "free" || days === null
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

  if (!currentPlan || currentPlan.id === "free") {
    throw new Error("O servidor não possui um plano pago para renovar.");
  }
  const definition = getPlanDefinition(currentPlan.id);
  if (!definition) throw new Error("O plano atual não existe mais.");
  const days = Number(options.days || definition.durationDays || 30);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new Error("A renovação deve ser de 1 a 3650 dias.");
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
  const id = String(planId || "").trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,32}$/.test(id) || ["free", "vip", "basic", "premium"].includes(id)) {
    throw new Error("Use um identificador único de 3 a 32 caracteres.");
  }
  if (getPlanDefinition(id)) throw new Error("Já existe um plano com esse identificador.");
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) throw new Error("Definição do plano inválida.");
  const name = String(definition.name || "").trim().slice(0, 60);
  if (!name) throw new Error("Informe o nome do plano.");
  const durationDays = definition.durationDays == null || definition.durationDays === "" ? null : Number(definition.durationDays);
  if (durationDays !== null && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650)) throw new Error("A duração deve ser de 1 a 3650 dias ou permanente.");
  const features = Array.isArray(definition.features) ? [...new Set(definition.features.map(value => String(value).trim().toLowerCase()).filter(value => /^[a-z0-9_-]{2,60}$/.test(value)))].slice(0, 100) : [];
  const rawLimits = definition.limits && typeof definition.limits === "object" ? definition.limits : {};
  const limits = {};
  for (const key of ["ticketPanels", "products", "giveaways", "customPanels"]) {
    const value = Number(rawLimits[key] ?? 0);
    if (!Number.isInteger(value) || value < 0 || value > 100000) throw new Error("Limite inválido: " + key);
    limits[key] = value;
  }
  const price = definition.price == null || definition.price === "" ? null : Number(definition.price);
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 100000)) throw new Error("Preço inválido.");
  const plan = { id, name, description: String(definition.description || "").trim().slice(0, 500), durationDays, price, features, limits, active: definition.active !== false, createdAt: Date.now(), updatedAt: Date.now() };
  getData()[id] = plan;
  await storage.save();
  return plan;
}

async function updateCustomPlan(planId, definition) {
  const id = String(planId || "").trim().toLowerCase();
  const current = getData()[id];
  if (!current) throw new Error("Plano personalizado não encontrado.");
  const merged = { ...current, ...definition, id, updatedAt: Date.now() };
  delete merged.createdAt;
  const saved = await createOrUpdateCustomPlan(id, merged);
  return saved;
}

async function createOrUpdateCustomPlan(id, definition) {
  const current = getData()[id];
  delete getData()[id];
  try {
    return await createCustomPlan(id, definition);
  } catch (error) {
    if (current) getData()[id] = current;
    throw error;
  }
}

async function setPlanStatus(planId, active) {
  const id = String(planId || "").toLowerCase();
  if (["free", "vip"].includes(id)) throw new Error("Os planos Free e VIP não podem ser desativados por aqui.");
  const plan = getData()[id];
  if (!plan) throw new Error("Plano personalizado não encontrado.");
  plan.active = Boolean(active);
  plan.updatedAt = Date.now();
  await storage.save();
  return plan;
}

async function deleteCustomPlan(planId) {
  const id = String(planId || "").toLowerCase();
  if (["free", "vip"].includes(id)) throw new Error("Os planos padrão não podem ser excluídos.");
  const custom = getData();
  if (!custom[id]) throw new Error("Plano personalizado não encontrado.");
  const data = storage.getData();
  for (const server of Object.values(data.servers || {})) {
    if (String(server.plan?.id || "").toLowerCase() === id) {
      server.plan = { id: "free", status: "active", startedAt: Date.now(), expiresAt: null, source: "plan_deleted", updatedAt: Date.now() };
    }
  }
  delete custom[id];
  await storage.save();
  return true;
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
  updateCustomPlan,
  deleteCustomPlan,
  cleanExpiredPlans
};

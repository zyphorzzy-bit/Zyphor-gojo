
"use strict";

const crypto = require("crypto");
const storage = require("./storage");
const config = require("./config");

const LICENSE_DAYS = 30;

const FEATURES = {
  vip: ["vip"],
  tools: ["tools"],
  orbs: ["orbs"],
  bundle: ["tools", "orbs"]
};

const PROFILE_FEATURES = [
  "avatar",
  "banner",
  "name",
  "bio"
];

function getData() {
  const data = storage.getData();

  if (!data.licenses || typeof data.licenses !== "object") {
    data.licenses = {};
  }

  if (!data.plans || typeof data.plans !== "object") {
    data.plans = {};
  }

  if (!data.userPlans || typeof data.userPlans !== "object") {
    data.userPlans = {};
  }

  if (!Array.isArray(data.licenseHistory)) {
    data.licenseHistory = [];
  }

  return data;
}

function getLicenseData() {
  return getData().licenses;
}

function hashKey(key) {
  return crypto
    .createHash("sha256")
    .update(String(key).trim())
    .digest("hex");
}

function normalizeFeature(feature) {
  return String(feature || "").trim().toLowerCase();
}

function normalizeFeatures(features) {
  if (!Array.isArray(features)) return [];

  return [...new Set(
    features
      .map(normalizeFeature)
      .filter(feature =>
        /^[a-z0-9_-]{1,50}$/.test(feature)
      )
  )];
}

function isOwner(userId) {
  return String(userId) === String(config.OWNER_ID);
}

function isExpired(item) {
  if (item.permanent === true) return false;

  if (
    item.expiresAt === null ||
    item.expiresAt === undefined
  ) {
    return false;
  }

  return Date.now() >= Number(item.expiresAt);
}

function getDuration(options = {}, fallback = LICENSE_DAYS) {
  if (options.permanent === true) {
    return {
      permanent: true,
      days: null
    };
  }

  if (
    options.days === null ||
    options.days === 0 ||
    options.days === "permanent"
  ) {
    return {
      permanent: true,
      days: null
    };
  }

  const days = Number(
    options.days === undefined ? fallback : options.days
  );

  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new Error("Duração inválida. Use de 1 a 3650 dias ou permanente.");
  }

  return {
    permanent: false,
    days
  };
}

function addHistory(action, details = {}) {
  const data = getData();

  data.licenseHistory.push({
    id: crypto.randomUUID(),
    action,
    timestamp: Date.now(),
    ...details
  });

  if (data.licenseHistory.length > 5000) {
    data.licenseHistory.splice(
      0,
      data.licenseHistory.length - 5000
    );
  }
}

function generateKey(type) {
  const prefix = {
    vip: "GOJO-VIP",
    tools: "GOJO-TOOLS",
    orbs: "GOJO-ORBS",
    bundle: "GOJO-FULL"
  }[type];

  if (!prefix) {
    throw new Error("Tipo de licença inválido.");
  }

  const parts = [];

  for (let i = 0; i < 3; i++) {
    parts.push(
      crypto.randomBytes(3).toString("hex").toUpperCase()
    );
  }

  return `${prefix}-${parts.join("-")}`;
}

// ========================================
// KEYS DE LICENÇA
// ========================================

async function createLicense(options = {}) {
  const type = normalizeFeature(options.type);
  const duration = getDuration(options);

  if (!FEATURES[type]) {
    throw new Error("Tipo de licença inválido.");
  }

  const key = generateKey(type);
  const keyHash = hashKey(key);
  const licenses = getLicenseData();

  licenses[keyHash] = {
    id: crypto.randomUUID(),
    type,
    features: [...FEATURES[type]],
    status: "available",
    createdAt: Date.now(),
    expiresAt: null,
    permanent: duration.permanent,
    durationDays: duration.days,
    activatedAt: null,
    userId: options.userId ? String(options.userId) : null,
    guildId: options.guildId ? String(options.guildId) : null,
    createdBy: options.createdBy ? String(options.createdBy) : null,
    note: String(options.note || "").slice(0, 300)
  };

  addHistory("license_created", {
    licenseId: licenses[keyHash].id,
    type,
    createdBy: licenses[keyHash].createdBy
  });

  await storage.save();

  return {
    key,
    id: licenses[keyHash].id,
    type,
    permanent: duration.permanent,
    durationDays: duration.days
  };
}

async function activateLicense(key, userId, guildId = null) {
  if (!key || !userId) {
    throw new Error("Informe a key e o usuário.");
  }

  const licenses = getLicenseData();
  const license = licenses[hashKey(key)];

  if (!license) {
    throw new Error("Key inválida.");
  }

  if (license.status === "revoked") {
    throw new Error("Esta licença foi revogada.");
  }

  if (license.status === "active") {
    if (isExpired(license)) {
      license.status = "expired";
      await storage.save();
      throw new Error("Esta licença expirou.");
    }

    if (license.userId !== String(userId)) {
      throw new Error("Esta licença já está vinculada a outro usuário.");
    }

    return {
      success: true,
      alreadyActive: true,
      license: {
        id: license.id,
        type: license.type,
        features: license.features,
        expiresAt: license.expiresAt,
        permanent: license.permanent === true
      }
    };
  }

  if (license.status !== "available") {
    throw new Error("Esta licença não pode ser ativada.");
  }

  if (license.userId && license.userId !== String(userId)) {
    throw new Error("Esta key foi reservada para outro usuário.");
  }

  if (
    license.guildId &&
    license.guildId !== String(guildId)
  ) {
    throw new Error("Esta key foi reservada para outro servidor.");
  }

  const now = Date.now();

  license.status = "active";
  license.userId = String(userId);
  license.guildId = guildId ? String(guildId) : null;
  license.activatedAt = now;

  license.expiresAt = license.permanent
    ? null
    : now + Number(license.durationDays || LICENSE_DAYS) * 86400000;

  addHistory("license_activated", {
    licenseId: license.id,
    userId: String(userId)
  });

  await storage.save();

  return {
    success: true,
    alreadyActive: false,
    license: {
      id: license.id,
      type: license.type,
      features: license.features,
      activatedAt: license.activatedAt,
      expiresAt: license.expiresAt,
      permanent: license.permanent === true
    }
  };
}

async function revokeLicense(key, reason = "Revogada pelo administrador.") {
  const licenses = getLicenseData();
  const license = licenses[hashKey(key)];

  if (!license) {
    throw new Error("Licença não encontrada.");
  }

  license.status = "revoked";
  license.revokedAt = Date.now();
  license.revokeReason = String(reason).slice(0, 300);

  addHistory("license_revoked", {
    licenseId: license.id,
    userId: license.userId,
    reason: license.revokeReason
  });

  await storage.save();

  return {
    success: true,
    id: license.id,
    userId: license.userId
  };
}

async function renewLicense(key, days = LICENSE_DAYS) {
  const duration = getDuration({ days });

  const licenses = getLicenseData();
  const license = licenses[hashKey(key)];

  if (!license) {
    throw new Error("Licença não encontrada.");
  }

  if (
    license.status === "revoked" ||
    license.status === "available"
  ) {
    throw new Error("Esta licença não pode ser renovada.");
  }

  const now = Date.now();

  if (duration.permanent) {
    license.permanent = true;
    license.expiresAt = null;
  } else {
    const base = Math.max(now, Number(license.expiresAt || 0));

    license.permanent = false;
    license.expiresAt = base + duration.days * 86400000;
    license.durationDays = Number(license.durationDays || 0) + duration.days;
  }

  license.status = "active";

  addHistory("license_renewed", {
    licenseId: license.id,
    userId: license.userId,
    permanent: duration.permanent,
    days: duration.days
  });

  await storage.save();

  return {
    success: true,
    expiresAt: license.expiresAt,
    permanent: license.permanent
  };
}

// ========================================
// PLANOS PERSONALIZADOS
// ========================================

async function createPlan(options = {}) {
  const data = getData();

  const id = String(
    options.id || crypto.randomBytes(5).toString("hex")
  )
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");

  if (!id || id.length > 40) {
    throw new Error("ID do plano inválido.");
  }

  if (data.plans[id]) {
    throw new Error("Já existe um plano com esse ID.");
  }

  const name = String(options.name || "").trim();

  if (!name || name.length > 60) {
    throw new Error("Informe um nome de plano de até 60 caracteres.");
  }

  const features = normalizeFeatures(options.features);

  data.plans[id] = {
    id,
    name,
    description: String(options.description || "").slice(0, 300),
    features,
    enabled: options.enabled !== false,
    createdAt: Date.now(),
    createdBy: options.createdBy
      ? String(options.createdBy)
      : null
  };

  addHistory("plan_created", {
    planId: id,
    name,
    createdBy: data.plans[id].createdBy
  });

  await storage.save();

  return { ...data.plans[id] };
}

async function updatePlan(planId, updates = {}) {
  const data = getData();
  const id = String(planId || "").trim().toLowerCase();
  const plan = data.plans[id];

  if (!plan) {
    throw new Error("Plano não encontrado.");
  }

  if (updates.name !== undefined) {
    const name = String(updates.name).trim();

    if (!name || name.length > 60) {
      throw new Error("Nome de plano inválido.");
    }

    plan.name = name;
  }

  if (updates.description !== undefined) {
    plan.description = String(updates.description).slice(0, 300);
  }

  if (updates.features !== undefined) {
    plan.features = normalizeFeatures(updates.features);
  }

  if (updates.enabled !== undefined) {
    plan.enabled = Boolean(updates.enabled);
  }

  plan.updatedAt = Date.now();

  addHistory("plan_updated", {
    planId: id,
    features: plan.features
  });

  await storage.save();

  return { ...plan };
}

async function deletePlan(planId) {
  const data = getData();
  const id = String(planId || "").trim().toLowerCase();

  if (!data.plans[id]) {
    throw new Error("Plano não encontrado.");
  }

  // As concessões existentes mantêm seus benefícios.
  delete data.plans[id];

  addHistory("plan_deleted", {
    planId: id
  });

  await storage.save();

  return true;
}

function getPlans() {
  const data = getData();

  return Object.values(data.plans).map(plan => ({
    ...plan,
    features: [...(plan.features || [])]
  }));
}

function getPlan(planId) {
  const data = getData();
  const plan = data.plans[String(planId || "").toLowerCase()];

  if (!plan) return null;

  return {
    ...plan,
    features: [...(plan.features || [])]
  };
}

// ========================================
// CONCEDER PLANO DIRETAMENTE A UM USUÁRIO
// ========================================

async function grantPlan(userId, planId, options = {}) {
  if (!userId) {
    throw new Error("Informe o ID do usuário.");
  }

  const data = getData();
  const id = String(planId || "").trim().toLowerCase();
  const plan = data.plans[id];

  if (!plan) {
    throw new Error("Plano não encontrado.");
  }

  if (!plan.enabled) {
    throw new Error("Este plano está desativado.");
  }

  const targetUser = String(userId);
  const duration = getDuration(options, 30);

  if (!data.userPlans[targetUser]) {
    data.userPlans[targetUser] = [];
  }

  const features = options.features === undefined
    ? [...plan.features]
    : normalizeFeatures(options.features);

  const grant = {
    id: crypto.randomUUID(),
    planId: id,
    planName: plan.name,
    features,
    status: "active",
    createdAt: Date.now(),
    activatedAt: Date.now(),
    expiresAt: duration.permanent
      ? null
      : Date.now() + duration.days * 86400000,
    permanent: duration.permanent,
    durationDays: duration.days,
    createdBy: options.createdBy
      ? String(options.createdBy)
      : null,
    note: String(options.note || "").slice(0, 300)
  };

  data.userPlans[targetUser].push(grant);

  addHistory("plan_granted", {
    grantId: grant.id,
    planId: id,
    userId: targetUser,
    features,
    permanent: grant.permanent,
    days: grant.durationDays,
    createdBy: grant.createdBy
  });

  await storage.save();

  return { ...grant };
}

async function renewUserPlan(userId, grantId, options = {}) {
  const data = getData();
  const targetUser = String(userId || "");
  const grant = (data.userPlans[targetUser] || []).find(item => item.id === String(grantId));
  if (!grant) throw new Error("Concessão de plano não encontrada.");
  if (grant.status === "revoked") throw new Error("Um plano revogado não pode ser renovado.");
  const duration = getDuration(options, Number(grant.durationDays) || 30);
  const now = Date.now();
  grant.status = "active";
  grant.permanent = duration.permanent;
  grant.durationDays = duration.days;
  grant.expiresAt = duration.permanent ? null : Math.max(now, Number(grant.expiresAt || 0)) + duration.days * 86400000;
  grant.renewedAt = now;
  addHistory("plan_renewed", { grantId: grant.id, planId: grant.planId, userId: targetUser, permanent: duration.permanent, days: duration.days, renewedBy: options.renewedBy || null });
  await storage.save();
  return { ...grant };
}

async function revokeUserPlan(userId, grantId, reason = "Plano revogado pelo administrador.") {
  const data = getData();
  const targetUser = String(userId || "");
  const grants = data.userPlans[targetUser] || [];

  const grant = grants.find(item => item.id === String(grantId));

  if (!grant) {
    throw new Error("Concessão de plano não encontrada.");
  }

  grant.status = "revoked";
  grant.revokedAt = Date.now();
  grant.revokeReason = String(reason).slice(0, 300);

  addHistory("plan_revoked", {
    grantId: grant.id,
    planId: grant.planId,
    userId: targetUser,
    reason: grant.revokeReason
  });

  await storage.save();

  return {
    success: true,
    grantId: grant.id,
    userId: targetUser
  };
}

function getUserPlans(userId) {
  const data = getData();
  const grants = data.userPlans[String(userId)] || [];

  return grants.map(grant => ({
    ...grant,
    features: [...(grant.features || [])],
    status: grant.status === "active" && isExpired(grant)
      ? "expired"
      : grant.status
  }));
}

// ========================================
// PERMISSÕES E BENEFÍCIOS
// ========================================

function getUserEntitlements(userId, guildId = null) {
  if (isOwner(userId)) {
    return {
      owner: true,
      features: ["*"],
      sources: []
    };
  }

  const wantedUser = String(userId);
  const features = new Set();
  const sources = [];

  // Licenças ativadas por key.
  for (const license of Object.values(getLicenseData())) {
    if (license.status !== "active") continue;
    if (isExpired(license)) continue;
    if (license.userId !== wantedUser) continue;

    if (
      license.guildId &&
      license.guildId !== String(guildId)
    ) {
      continue;
    }

    for (const feature of license.features || []) {
      features.add(feature);
    }

    sources.push({
      type: "license",
      id: license.id,
      name: license.type,
      expiresAt: license.expiresAt,
      permanent: license.permanent === true
    });
  }

  // Planos concedidos diretamente pelo Owner Panel.
  const grants = getData().userPlans[wantedUser] || [];

  for (const grant of grants) {
    if (grant.status !== "active") continue;
    if (isExpired(grant)) continue;

    for (const feature of grant.features || []) {
      features.add(feature);
    }

    sources.push({
      type: "plan",
      id: grant.id,
      planId: grant.planId,
      name: grant.planName,
      expiresAt: grant.expiresAt,
      permanent: grant.permanent === true
    });
  }

  return {
    owner: false,
    features: [...features],
    sources
  };
}

function hasFeature(userId, feature, guildId = null) {
  if (isOwner(userId)) return true;

  const wantedFeature = normalizeFeature(feature);
  const entitlements = getUserEntitlements(userId, guildId);

  return entitlements.features.includes("*") ||
    entitlements.features.includes(wantedFeature);
}

function getUserLicenses(userId) {
  const licenses = Object.values(getLicenseData())
    .filter(license => license.userId === String(userId))
    .map(license => ({
      id: license.id,
      type: license.type,
      status: license.status === "active" && isExpired(license)
        ? "expired"
        : license.status,
      features: license.features,
      activatedAt: license.activatedAt,
      expiresAt: license.expiresAt,
      permanent: license.permanent === true
    }));

  const plans = getUserPlans(userId).map(grant => ({
    id: grant.id,
    type: "plan",
    planId: grant.planId,
    planName: grant.planName,
    status: grant.status,
    features: grant.features,
    activatedAt: grant.activatedAt,
    expiresAt: grant.expiresAt,
    permanent: grant.permanent === true
  }));

  return [...licenses, ...plans];
}

// ========================================
// MANUTENÇÃO E CONSULTAS
// ========================================

async function cleanExpiredLicenses() {
  const data = getData();
  let changed = 0;

  for (const license of Object.values(data.licenses)) {
    if (
      license.status === "active" &&
      isExpired(license)
    ) {
      license.status = "expired";
      license.expiredAt = Date.now();
      changed++;
    }
  }

  for (const grants of Object.values(data.userPlans)) {
    if (!Array.isArray(grants)) continue;

    for (const grant of grants) {
      if (
        grant.status === "active" &&
        isExpired(grant)
      ) {
        grant.status = "expired";
        grant.expiredAt = Date.now();
        changed++;
      }
    }
  }

  if (changed > 0) {
    addHistory("expired_items_cleaned", {
      count: changed
    });

    await storage.save();
  }

  return changed;
}

function getLicenseById(id) {
  const licenses = getLicenseData();

  const license = Object.values(licenses).find(
    item => item.id === String(id)
  );

  if (!license) return null;

  return {
    id: license.id,
    type: license.type,
    status: license.status,
    userId: license.userId,
    guildId: license.guildId,
    features: license.features,
    createdAt: license.createdAt,
    activatedAt: license.activatedAt,
    expiresAt: license.expiresAt,
    durationDays: license.durationDays,
    permanent: license.permanent === true,
    note: license.note
  };
}

function getLicenseHistory(limit = 100) {
  const history = getData().licenseHistory;

  const amount = Math.max(
    1,
    Math.min(500, Number(limit) || 100)
  );

  return history.slice(-amount).reverse();
}

module.exports = {
  LICENSE_DAYS,
  FEATURES,
  PROFILE_FEATURES,

  createLicense,
  activateLicense,
  hasFeature,
  getUserLicenses,
  revokeLicense,
  renewLicense,
  cleanExpiredLicenses,
  getLicenseById,

  createPlan,
  updatePlan,
  deletePlan,
  getPlans,
  getPlan,

  grantPlan,
  revokeUserPlan,
  renewUserPlan,
  getUserPlans,
  getUserEntitlements,

  getLicenseHistory,
  isOwner
};

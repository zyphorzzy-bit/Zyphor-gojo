
"use strict";

const express = require("express");
const { EmbedBuilder } = require("discord.js");
const crypto = require("crypto");
const dns = require("node:dns").promises;
const net = require("node:net");

const storage = require("./storage");
const config = require("./config");
const plans = require("./plans");
const permissions = require("./permissions");
const payments = require("./payments");
const security = require("./security");
const logs = require("./logs");
const usernameSniper = require("./username_sniper");
const ai = require("./ai");
const instagram = require("./instagram");
const moderation = require("./moderation");
const prefixes = require("./prefixes");
const welcome = require("./welcome");
const verification = require("./verification");
const tickets = require("./tickets");
const giveaways = require("./giveaways");
const economy = require("./economy");
const progression = require("./progression");
const reports = require("./reports");
const licenses = require("./licenses");
const communityModules = require("./community_modules");

const MAX_PROFILE_IMAGE_BYTES = 8 * 1024 * 1024;

function isPrivateAddress(address) {
  const value = String(address || "").toLowerCase();
  const version = net.isIP(value);
  if (version === 4) {
    const octets = value.split(".").map(Number);
    const [a, b, c] = octets;
    return a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224;
  }
  if (version === 6) {
    return value === "::" || value === "::1" ||
      value.startsWith("::ffff:") ||
      value.startsWith("fc") || value.startsWith("fd") ||
      /^fe[89ab]/.test(value) || value.startsWith("ff") ||
      value.startsWith("2001:db8:");
  }
  return true;
}

async function fetchGuildProfileImage(source, field) {
  let url;
  try {
    url = new URL(source);
  } catch {
    throw new Error("URL inválida para " + field + ".");
  }

  if (url.protocol !== "https:" || url.username || url.password ||
      (url.port && url.port !== "443")) {
    throw new Error("Use uma URL HTTPS pública para " + field + ".");
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await dns.lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addresses.length || addresses.some(item => isPrivateAddress(item.address))) {
    throw new Error("O endereço de " + field + " não é um host público permitido.");
  }

  const response = await fetch(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: { Accept: "image/png,image/jpeg,image/webp,image/gif" }
  });

  if (!response.ok) throw new Error("Não foi possível baixar a imagem de " + field + ".");
  const contentType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(contentType)) {
    throw new Error("A imagem de " + field + " precisa ser PNG, JPG, WEBP ou GIF.");
  }

  const declaredSize = Number(response.headers.get("content-length") || 0);
  if (declaredSize > MAX_PROFILE_IMAGE_BYTES) {
    throw new Error("A imagem de " + field + " ultrapassa 8 MB.");
  }

  if (!response.body) throw new Error("A imagem de " + field + " veio vazia.");
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PROFILE_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error("A imagem de " + field + " ultrapassa 8 MB.");
    }
    chunks.push(Buffer.from(value));
  }
  if (!total) throw new Error("A imagem de " + field + " veio vazia.");
  return Buffer.concat(chunks, total);
}

const router = express.Router();

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 60;
const MAX_BODY_SIZE = 1_000_000;
const OWNER_ID = "1533306874513068093";

const requestCounts = new Map();

const SUPABASE_URL = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || "");

const ALLOWED_ORIGINS = new Set([
  "https://zyphorzzy-bit.github.io"
]);

const ALLOWED_SETTINGS = new Set([
  "prefix", "language", "timezone", "welcome", "tickets",
  "logs", "moderation", "automod", "shop", "economy",
  "ai", "panels", "managerUserId", "managerRoleId"
]);

const PRIVATE_KEYS = new Set([
  "apikey", "api_key", "secret", "secrets", "webhooksecret",
  "webhook_secret", "paymentcredentials", "payment_credentials",
  "internaltokens", "internal_tokens", "token", "password",
  "authorization", "access_token", "refresh_token",
  "privatekey", "private_key", "clientsecret", "client_secret"
]);

function safeEqual(a, b) {
  const first = Buffer.from(String(a || ""));
  const second = Buffer.from(String(b || ""));
  return first.length === second.length &&
    crypto.timingSafeEqual(first, second);
}

function cors(req, res, next) {
  const origin = req.headers.origin;

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return res.status(403).json({
      success: false,
      error: "Origem não autorizada."
    });
  }

  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, apikey");
  res.setHeader("Access-Control-Max-Age", "86400");

  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const key = String(req.ip || "unknown");
  let record = requestCounts.get(key);

  if (!record || now - record.startedAt >= WINDOW_MS) {
    record = { startedAt: now, count: 0 };
  }

  record.count++;
  requestCounts.set(key, record);

  if (record.count > MAX_REQUESTS) {
    return res.status(429).json({
      success: false,
      error: "Muitas requisições. Tente novamente."
    });
  }

  if (requestCounts.size > 10000) {
    for (const [ip, item] of requestCounts.entries()) {
      if (now - item.startedAt >= WINDOW_MS) requestCounts.delete(ip);
    }
  }

  next();
}

function getBearerToken(req) {
  const header = String(req.headers.authorization || "");
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function getDiscordId(user) {
  const identities = Array.isArray(user?.identities) ? user.identities : [];
  const identity = identities.find(item => item.provider === "discord");

  const candidates = [
    identity?.identity_data?.sub,
    identity?.identity_data?.provider_id,
    identity?.identity_data?.id,
    identity?.provider_id,
    user?.user_metadata?.provider_id,
    user?.user_metadata?.sub,
    user?.user_metadata?.id
  ];

  return candidates.map(value => String(value || ""))
    .find(id => /^\d{17,20}$/.test(id)) || "";
}

async function authenticate(req, res, next) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return res.status(503).json({
      success: false,
      error: "Autenticação do Dashboard não configurada."
    });
  }

  const token = getBearerToken(req);

  if (!token || token.length > 8192) {
    return res.status(401).json({
      success: false,
      error: "Login necessário."
    });
  }

  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      return res.status(401).json({
        success: false,
        error: "Sessão inválida ou expirada."
      });
    }

    const user = await response.json();
    const discordUserId = getDiscordId(user);

    if (!user?.id || !discordUserId) {
      return res.status(403).json({
        success: false,
        error: "Conta Discord não vinculada."
      });
    }

    req.authenticatedUser = {
      supabaseUserId: String(user.id),
      discordUserId
    };

    req.discordUserId = discordUserId;
    next();
  } catch (error) {
    console.error("[DASHBOARD AUTH]", error.message);
    return res.status(503).json({
      success: false,
      error: "Não foi possível validar o login."
    });
  }
}


function getOAuthEncryptionKey() {
  const secret = process.env.OAUTH_TOKEN_ENCRYPTION_KEY || process.env.DISCORD_CLIENT_SECRET || process.env.DISCORD_TOKEN || process.env.BOT_TOKEN;
  if (!secret) throw new Error("Configure OAUTH_TOKEN_ENCRYPTION_KEY na hospedagem para proteger os tokens OAuth.");
  return crypto.createHash("sha256").update(String(secret)).digest();
}
function encryptOAuthToken(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getOAuthEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), data: encrypted.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}
function decryptOAuthToken(value) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", getOAuthEncryptionKey(), Buffer.from(value.iv, "base64"));
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(value.data, "base64")), decipher.final()]).toString("utf8");
}

function getDiscordClient(req) {
  return req.app.locals.discordClient || null;
}

function requireGlobalOwner(req, res, next) {
  if (!safeEqual(req.discordUserId, OWNER_ID)) {
    return res.status(403).json({
      success: false,
      error: "Acesso restrito ao proprietário global."
    });
  }

  next();
}

function requireGuildAccess(req, res, next) {
  const guildId = String(req.params.guildId || "");

  if (!/^\d{17,20}$/.test(guildId)) {
    return res.status(400).json({
      success: false,
      error: "ID do servidor inválido."
    });
  }

  req.guildId = guildId;
  next();
}

async function verifyGuildMember(req, res, next) {
  try {
    const client = getDiscordClient(req);
    if (!client) {
      return res.status(503).json({ success: false, error: "Cliente Discord indisponível." });
    }
    const guild = await client.guilds.fetch(req.guildId);
    const member = await guild.members.fetch(req.discordUserId).catch(() => null);
    if (!member) {
      return res.status(403).json({ success: false, error: "Entre no servidor para continuar com a compra." });
    }
    req.guild = guild;
    req.member = member;
    next();
  } catch (error) {
    console.error("[DASHBOARD GUILD MEMBER]", error.message);
    return res.status(500).json({ success: false, error: "Não foi possível verificar sua participação no servidor." });
  }
}

async function verifyGuildMembership(req, res, next) {
  try {
    if (!safeEqual(req.discordUserId, OWNER_ID)) {
      return res.status(403).json({
        success: false,
        error: "Somente o proprietário global do Gojo pode alterar configurações pelo Dashboard."
      });
    }

    const client = getDiscordClient(req);
    if (!client) {
      return res.status(503).json({
        success: false,
        error: "Cliente Discord indisponível."
      });
    }

    const guild = await client.guilds.fetch(req.guildId);
    if (!guild) {
      return res.status(404).json({
        success: false,
        error: "Servidor não encontrado ou o Gojo não está nele."
      });
    }

    // O proprietário global pode administrar qualquer servidor em que o Gojo esteja,
    // mesmo que sua conta pessoal não tenha cargo administrativo naquele servidor.
    const member = await guild.members.fetch(req.discordUserId).catch(() => null);
    req.guild = guild;
    req.member = member;
    next();
  } catch (error) {
    console.error("[DASHBOARD GUILD]", error.message);
    return res.status(500).json({
      success: false,
      error: "Não foi possível verificar o servidor."
    });
  }
}

function validateJsonValue(value, depth = 0) {
  if (depth > 8) throw new Error("Configuração muito profunda.");
  if (value === null || typeof value === "boolean") return value;

  if (typeof value === "string") {
    if (value.length > 10000) throw new Error("Texto de configuração muito longo.");
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Número inválido.");
    return value;
  }

  if (Array.isArray(value)) {
    if (value.length > 500) throw new Error("Lista de configuração muito grande.");
    return value.map(item => validateJsonValue(item, depth + 1));
  }

  if (
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new Error("Formato de configuração inválido.");
  }

  const result = {};

  for (const [key, item] of Object.entries(value)) {
    const normalized = key.toLowerCase();

    if (["__proto__", "prototype", "constructor"].includes(key)) {
      throw new Error("Propriedade não permitida.");
    }

    if (PRIVATE_KEYS.has(normalized)) {
      throw new Error("Não envie credenciais nas configurações.");
    }

    if (key.length > 80) throw new Error("Nome de configuração muito longo.");
    result[key] = validateJsonValue(item, depth + 1);
  }

  return result;
}

function sanitizeValue(value, depth = 0) {
  if (depth > 10) return null;
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, depth + 1));
  if (!value || typeof value !== "object") return value;

  const result = {};

  for (const [key, item] of Object.entries(value)) {
    if (
      PRIVATE_KEYS.has(key.toLowerCase()) ||
      ["__proto__", "constructor", "prototype"].includes(key)
    ) continue;

    result[key] = sanitizeValue(item, depth + 1);
  }

  return result;
}

function sanitizeServer(server) {
  return sanitizeValue(JSON.parse(JSON.stringify(server || {})));
}

function getAllowedSettings(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.getPrototypeOf(body) !== Object.prototype
  ) {
    throw new Error("Configurações inválidas.");
  }

  const updates = {};

  for (const [key, value] of Object.entries(body)) {
    if (!ALLOWED_SETTINGS.has(key)) {
      throw new Error(`Configuração não permitida: ${key}.`);
    }
    updates[key] = validateJsonValue(value);
  }

  if (!Object.keys(updates).length) {
    throw new Error("Nenhuma configuração permitida foi enviada.");
  }

  if (updates.prefix !== undefined) {
    if (typeof updates.prefix !== "string" || !/^[^\s]{1,5}$/.test(updates.prefix)) {
      throw new Error("Prefixo inválido.");
    }
  }

  if (updates.language !== undefined) {
    if (typeof updates.language !== "string" || !["pt-BR", "en-US"].includes(updates.language)) {
      throw new Error("Idioma inválido.");
    }
  }

  if (updates.timezone !== undefined) {
    if (typeof updates.timezone !== "string" || updates.timezone.length > 80) {
      throw new Error("Fuso horário inválido.");
    }

    try {
      new Intl.DateTimeFormat("pt-BR", { timeZone: updates.timezone });
    } catch {
      throw new Error("Fuso horário não reconhecido.");
    }
  }

  for (const key of ["managerUserId", "managerRoleId"]) {
    if (updates[key] === undefined || updates[key] === null || updates[key] === "") continue;

    if (typeof updates[key] !== "string" || !/^\d{17,20}$/.test(updates[key])) {
      throw new Error("ID de usuário ou cargo inválido.");
    }
  }

  return updates;
}

function requireVipForPrefix(req, res, next) {
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, "prefix") &&
    !plans.hasFeature(req.guildId, "custom_prefix")
  ) {
    return res.status(403).json({
      success: false,
      error: "O prefixo personalizado é exclusivo do VIP."
    });
  }

  next();
}

/* ROTAS PÚBLICAS */

router.use(cors);

router.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "ZYPhor Dashboard API",
    status: "online"
  });
});

/* ROTAS AUTENTICADAS */

router.use(rateLimit);

/* ZYPHOR CHECKOUT — acesso pelo identificador UUID imprevisível do pedido */
router.get("/public/checkout/:orderId", async (req, res) => {
  try {
    const orderId = String(req.params.orderId || "");
    if (!/^[a-f0-9-]{36}$/i.test(orderId)) {
      return res.status(400).json({ success: false, error: "Checkout inválido." });
    }
    const order = storage.getOrder(orderId);
    if (!order || order.type !== "vip" || order.paymentProvider !== "a4therpay") {
      return res.status(404).json({ success: false, error: "Checkout não encontrado." });
    }
    if (!order.a4therpay?.pixCode) {
      return res.status(409).json({ success: false, error: "Os dados Pix ainda não estão disponíveis." });
    }
    // Checkouts antigos podem não ter a imagem salva; recupera o QR pelo código Pix.
    if (!order.a4therpay.qrCode) {
      const pix = await payments.createPixCharge(order.id);
      order.a4therpay.qrCode = pix.qrCode;
    }
    if (order.paymentStatus === "pending" && order.a4therpay?.createdAt) {
      const createdAt = new Date(order.a4therpay.createdAt).getTime();
      const providerExpiry = new Date(order.a4therpay.expiresAt || "").getTime();
      const deadline = Number.isFinite(providerExpiry) && providerExpiry > 0 ? providerExpiry : createdAt + 300000;
      if (Number.isFinite(createdAt) && Date.now() >= deadline) {
        order.paymentStatus = "expired";
        order.status = "expired";
        order.expiredAt = order.expiredAt || new Date().toISOString();
        await storage.setOrder(order.id, order);
      }
    }
    return res.json({
      success: true,
      orderId: order.id,
      guildName: order.guildName || "Servidor",
      plan: "VIP",
      duration: Number(order.planDays || 30),
      amount: Number(order.totalCents || 0) / 100,
      pixCode: order.a4therpay.pixCode,
      qrCode: order.a4therpay.qrCode || null,
      expiresAt: order.a4therpay.expiresAt || null,
      paymentStatus: order.paymentStatus || "pending",
      vipActivated: order.vipActivated === true,
      roleDeliveryStatus: order.roleDeliveryStatus || "not_configured",
      paidAt: order.paidAt || null
    });
  } catch (error) {
    console.error("[PUBLIC CHECKOUT]", error);
    return res.status(500).json({ success: false, error: "Não foi possível carregar o checkout." });
  }
});

router.use(authenticate);

/* STATUS DO PAGAMENTO VIP — somente o comprador do pedido pode consultar */
router.get("/orders/:orderId/status", async (req, res) => {
  try {
    const orderId = String(req.params.orderId || "");
    if (!/^[a-f0-9-]{36}$/i.test(orderId)) {
      return res.status(400).json({ success: false, error: "Pedido inválido." });
    }
    const order = storage.getOrder(orderId);
    if (!order || String(order.userId) !== String(req.discordUserId)) {
      return res.status(404).json({ success: false, error: "Pedido não encontrado." });
    }
    if (order.paymentStatus === "paid" && order.type === "vip" && order.vipActivated &&
        ["pending", "not_configured"].includes(order.roleDeliveryStatus || "not_configured") &&
        storage.getServer(String(order.guildId)).planRoleId) {
      await payments.assignVipRole(order, getDiscordClient(req));
    }
    if (order.paymentStatus === "pending" && order.a4therpay?.createdAt) {
      const createdAt = new Date(order.a4therpay.createdAt).getTime();
      const providerExpiry = new Date(order.a4therpay.expiresAt || "").getTime();
      const deadline = Number.isFinite(providerExpiry) && providerExpiry > 0
        ? providerExpiry
        : createdAt + 300000;
      if (Number.isFinite(createdAt) && Date.now() >= deadline) {
        order.paymentStatus = "expired";
        order.status = "expired";
        order.expiredAt = new Date().toISOString();
        await storage.setOrder(order.id, order);
      }
    }
    return res.json({
      success: true,
      orderId: order.id,
      paymentStatus: order.paymentStatus || order.status || "pending",
      deliveryStatus: order.deliveryStatus || "pending",
      vipActivated: order.vipActivated === true,
      roleDeliveryStatus: order.roleDeliveryStatus || "not_configured",
      amount: Number(order.totalCents || 0) / 100,
      paidAt: order.paidAt || null
    });
  } catch (error) {
    console.error("[ORDER STATUS]", error);
    return res.status(500).json({ success: false, error: "Não foi possível consultar o pagamento." });
  }
});

/* HISTÓRICO DE COMPRAS DO USUÁRIO AUTENTICADO */
router.get("/orders", (req, res) => {
  try {
    const data = storage.getData();
    const orders = Object.values(data.orders || {})
      .filter(order => String(order.userId) === String(req.discordUserId))
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      .slice(0, 50)
      .map(order => ({
        id: order.id,
        type: order.type || "store",
        guildName: order.guildName || "Servidor",
        amount: Number(order.totalCents || 0) / 100,
        paymentStatus: order.paymentStatus || order.status || "pending",
        deliveryStatus: order.deliveryStatus || "pending",
        createdAt: order.createdAt || null,
        paidAt: order.paidAt || null
      }));
    return res.json({ success: true, orders });
  } catch (error) {
    console.error("[ORDER HISTORY]", error);
    return res.status(500).json({ success: false, error: "Não foi possível carregar o histórico de pagamentos." });
  }
});

/* SERVIDORES */

router.get("/servers", async (req, res) => {
  try {
    const client = getDiscordClient(req);

    if (!client) {
      return res.status(503).json({
        success: false,
        error: "Cliente Discord indisponível."
      });
    }

    const results = [];

    for (const guild of client.guilds.cache.values()) {
      const member = await guild.members.fetch(req.discordUserId).catch(() => null);
      if (!member || !permissions.canManageServer(guild, member)) continue;

      results.push({
        id: guild.id,
        name: guild.name,
        icon: guild.iconURL({ extension: "png", size: 128 }),
        memberCount: guild.memberCount,
        plan: plans.getServerPlan(guild.id).id
      });
    }

    res.json({ success: true, servers: results });
  } catch (error) {
    console.error("[DASHBOARD SERVERS]", error);
    res.status(500).json({
      success: false,
      error: "Erro ao listar servidores."
    });
  }
});

router.get(
  "/servers/:guildId",
  requireGuildAccess,
  verifyGuildMembership,
  (req, res) => {
    try {
      const server = storage.getServer(req.guildId);

      res.json({
        success: true,
        server: {
          id: req.guild.id,
          name: req.guild.name,
          icon: req.guild.iconURL({ extension: "png", size: 128 }),
          memberCount: req.guild.memberCount,
          plan: plans.getServerPlan(req.guildId),
          settings: sanitizeServer(server)
        }
      });
    } catch (error) {
      console.error("[DASHBOARD SERVER]", error);
      res.status(500).json({
        success: false,
        error: "Não foi possível carregar o servidor."
      });
    }
  }
);

router.get(
  "/servers/:guildId/options",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      await Promise.all([
        req.guild.channels.fetch().catch(() => null),
        req.guild.roles.fetch().catch(() => null)
      ]);

      const channels = [...req.guild.channels.cache.values()]
        .filter(channel => !channel.isThread?.())
        .filter(channel => channel.isTextBased?.() || channel.isVoiceBased?.())
        .map(channel => ({
          id: channel.id,
          name: channel.name,
          type: channel.type,
          parentId: channel.parentId || null
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

      const roles = [...req.guild.roles.cache.values()]
        .filter(role => role.id !== req.guild.id && !role.managed)
        .map(role => ({
          id: role.id,
          name: role.name,
          position: role.position,
          color: role.hexColor
        }))
        .sort((a, b) => b.position - a.position);

      let members = [];
      try {
        const fetched = await req.guild.members.list({ limit: 1000 });
        members = [...fetched.values()]
          .filter(member => !member.user.bot)
          .map(member => ({
            id: member.id,
            username: member.user.username,
            displayName: member.displayName
          }))
          .sort((a, b) => a.displayName.localeCompare(b.displayName, "pt-BR"));
      } catch (error) {
        console.warn("[DASHBOARD OPTIONS] Não foi possível listar membros:", error.message);
      }

      return res.json({
        success: true,
        channels,
        roles,
        members,
        permissions: permissions.getManager(req.guildId),
        canSetManager: permissions.isGuildOwner(req.guild, req.discordUserId)
      });
    } catch (error) {
      console.error("[DASHBOARD OPTIONS]", error);
      return res.status(500).json({
        success: false,
        error: "Não foi possível carregar os canais, cargos e membros."
      });
    }
  }
);

router.get(
  "/servers/:guildId/features/:feature",
  requireGuildAccess,
  verifyGuildMembership,
  (req, res) => {
    const feature = String(req.params.feature || "").toLowerCase();

    if (!/^[a-z0-9_-]{2,50}$/.test(feature)) {
      return res.status(400).json({
        success: false,
        error: "Recurso inválido."
      });
    }

    res.json({
      success: true,
      feature,
      enabled: plans.hasFeature(req.guildId, feature)
    });
  }
);


/* MÓDULOS DE COMUNIDADE — configurações isoladas por servidor */

router.get(
  "/servers/:guildId/community-modules",
  requireGuildAccess,
  verifyGuildMembership,
  (req, res) => {
    try {
      const result = communityModules.getConfig(req.guildId);
      return res.json({ success: true, ...result });
    } catch (error) {
      console.error("[COMMUNITY MODULES]", error);
      return res.status(500).json({ success: false, error: "Não foi possível carregar os módulos." });
    }
  }
);

router.put(
  "/servers/:guildId/community-modules/:moduleId",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      const moduleId = String(req.params.moduleId || "");
      const module = await communityModules.updateModule(req.guildId, moduleId, req.body);
      if (moduleId === "invites" && module.enabled) {
        const client = getDiscordClient(req);
        const guild = client?.guilds?.cache?.get(req.guildId) || await client?.guilds?.fetch(req.guildId).catch(() => null);
        if (guild) await require("./community_runtime").cacheGuildInvites(guild);
      }
      return res.json({ success: true, moduleId, module });
    } catch (error) {
      return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o módulo." });
    }
  }
);

/* SEGURANÇA / ANTI */

router.get(
  "/servers/:guildId/security",
  requireGuildAccess,
  verifyGuildMembership,
  (req, res) => {
    try {
      return res.json({
        success: true,
        security: sanitizeValue(security.getConfig(req.guildId))
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: "Não foi possível carregar a segurança."
      });
    }
  }
);

router.put(
  "/servers/:guildId/security",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("Configuração inválida.");
      }

      const allowedSections = ["antiSpam", "antiFlood", "antiLinks", "antiMentions", "blockedWords"];
      const allowedRoot = ["enabled", "logChannelId", "ignoredChannels", "ignoredRoles", "whitelist"];
      const updates = {};

      for (const [key, value] of Object.entries(body)) {
        // O histórico de ocorrências é interno e somente leitura para o Dashboard.
        // Clientes antigos podem enviar a configuração completa; ignoramos esse campo.
        if (key === "incidents") {
          if (!Array.isArray(value)) throw new Error("Registro interno de segurança inválido.");
          continue;
        }
        if (allowedRoot.includes(key)) {
          updates[key] = value;
          continue;
        }
        if (!allowedSections.includes(key) || !value || typeof value !== "object" || Array.isArray(value)) {
          throw new Error("Campo de segurança não permitido: " + key);
        }
        updates[key] = value;
      }

      if (!Object.keys(updates).length) throw new Error("Nenhuma alteração enviada.");

      const actions = new Set(["delete", "warn", "timeout", "kick", "ban", "log"]);
      for (const section of allowedSections) {
        const value = updates[section];
        if (!value) continue;
        const defaults = {
          antiSpam: ["enabled", "maxMessages", "intervalMs", "deleteMessages", "action"],
          antiFlood: ["enabled", "maxDuplicates", "intervalMs", "deleteMessages", "action"],
          antiLinks: ["enabled", "blockInvites", "blockExternalLinks", "allowedDomains", "deleteMessages", "action"],
          antiMentions: ["enabled", "maxMentions", "deleteMessages", "action"],
          blockedWords: ["enabled", "words", "deleteMessages", "action"]
        }[section];
        for (const field of Object.keys(value)) {
          if (!defaults.includes(field)) throw new Error("Campo inválido em " + section + ": " + field);
        }
        if (value.enabled !== undefined && typeof value.enabled !== "boolean") throw new Error("Ativação inválida.");
        if (value.deleteMessages !== undefined && typeof value.deleteMessages !== "boolean") throw new Error("Opção de apagar mensagens inválida.");
        if (value.action !== undefined && !actions.has(value.action)) throw new Error("Ação automática inválida.");
        if (value.words !== undefined && (!Array.isArray(value.words) || value.words.length > 200 || value.words.some(word => typeof word !== "string" || word.trim().length < 2 || word.length > 80))) throw new Error("Lista de palavras inválida.");
        for (const field of ["maxMessages", "maxDuplicates", "maxMentions"]) {
          if (value[field] !== undefined && (!Number.isInteger(value[field]) || value[field] < 2 || value[field] > 100)) {
            throw new Error("Limite inválido: " + field);
          }
        }
        if (value.intervalMs !== undefined && (!Number.isInteger(value.intervalMs) || value.intervalMs < 1000 || value.intervalMs > 60000)) {
          throw new Error("Intervalo deve ficar entre 1 e 60 segundos.");
        }
        for (const field of ["blockInvites", "blockExternalLinks"]) {
          if (value[field] !== undefined && typeof value[field] !== "boolean") throw new Error("Opção de links inválida.");
        }
        if (value.allowedDomains !== undefined && (!Array.isArray(value.allowedDomains) || value.allowedDomains.length > 100 || value.allowedDomains.some(domain => typeof domain !== "string" || domain.length > 253 || !/^[a-z0-9.-]+$/i.test(domain)))) {
          throw new Error("Lista de domínios permitidos inválida.");
        }
      }

      for (const field of ["ignoredChannels", "ignoredRoles", "whitelist"]) {
        if (updates[field] !== undefined && (!Array.isArray(updates[field]) || updates[field].length > 500 || updates[field].some(id => typeof id !== "string" || !/^\d{17,20}$/.test(id)))) {
          throw new Error("Lista inválida: " + field);
        }
      }

      if (updates.logChannelId !== undefined && updates.logChannelId !== null && updates.logChannelId !== "" && (typeof updates.logChannelId !== "string" || !/^\d{17,20}$/.test(updates.logChannelId))) {
        throw new Error("Canal de logs inválido.");
      }

      for (const id of [...(updates.ignoredChannels || []), ...(updates.logChannelId ? [updates.logChannelId] : [])]) {
        if (!req.guild.channels.cache.has(id)) throw new Error("Um dos canais selecionados não pertence ao servidor.");
      }
      for (const id of updates.ignoredRoles || []) {
        if (!req.guild.roles.cache.has(id)) throw new Error("Um dos cargos selecionados não pertence ao servidor.");
      }
      for (const id of updates.whitelist || []) {
        if (!req.guild.members.cache.has(id)) {
          const member = await req.guild.members.fetch(id).catch(() => null);
          if (!member) throw new Error("Um dos usuários da lista não pertence ao servidor.");
        }
      }

      const saved = await security.configure(req.guildId, updates);
      return res.json({ success: true, message: "Segurança salva.", security: sanitizeValue(saved) });
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error.message || "Configuração de segurança inválida."
      });
    }
  }
);

/* CONFIGURAÇÃO DE IA, INSTAGRAM E ANTI-BAN */

router.get("/servers/:guildId/ai", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await Promise.all([req.guild.channels.fetch().catch(() => null), req.guild.roles.fetch().catch(() => null)]);
    const config = ai.getGuildConfig(req.guildId);
    return res.json({
      success: true,
      configured: ai.getAIStatus().configured,
      voiceConfigured: require("./voice").isConfigured(),
      voiceOptions: [
        { id: "vh-s3-ptbr-beatriz", name: "Beatriz · Feminina · Português BR" },
      ],
      ai: sanitizeValue(config),
      channels: [...req.guild.channels.cache.values()].filter(ch => ch.isTextBased?.() && !ch.isThread?.()).map(ch => ({ id: ch.id, name: ch.name }))
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Não foi possível carregar a configuração da IA." });
  }
});

router.put("/servers/:guildId/ai", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await req.guild.channels.fetch().catch(() => null);
    const body = req.body || {};
    const changes = {};
    for (const key of ["enabled", "mentionEnabled", "ticketEnabled", "allowConfigurationActions", "voiceEnabled"]) {
      if (body[key] !== undefined) {
        if (typeof body[key] !== "boolean") throw new Error("Configuração inválida.");
        changes[key] = body[key];
      }
    }
    for (const key of ["channelId", "staffChannelId"]) {
      if (body[key] !== undefined) {
        if (body[key] !== null && (typeof body[key] !== "string" || !req.guild.channels.cache.get(body[key])?.isTextBased?.())) {
          await req.guild.channels.fetch().catch(() => null);
          if (body[key] !== null && !req.guild.channels.cache.get(body[key])?.isTextBased?.()) throw new Error("Selecione um canal de texto deste servidor.");
        }
        changes[key] = body[key];
      }
    }
    for (const key of ["voiceId", "responseIntervalSeconds"]) {
      if (body[key] !== undefined) changes[key] = body[key];
    }
    const saved = await ai.configureGuild(req.guildId, changes);
    return res.json({ success: true, ai: sanitizeValue(saved) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar a IA." });
  }
});

router.get("/servers/:guildId/instagram", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await req.guild.channels.fetch().catch(() => null);
    return res.json({
      success: true,
      instagram: sanitizeValue(instagram.getInstagramStatus(req.guildId)),
      emojiSettings: sanitizeValue(instagram.getEmojiSettings(req.guildId)),
      channels: [...req.guild.channels.cache.values()].filter(ch => ch.isTextBased?.() && !ch.isThread?.()).map(ch => ({ id: ch.id, name: ch.name }))
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Não foi possível carregar o Instagram." });
  }
});

router.get("/servers/:guildId/instagram/posts", requireGuildAccess, verifyGuildMembership, (req, res) => {
  return res.json({ success: true, posts: sanitizeValue(instagram.listPosts(req.guildId, { includePending: true, limit: 50 })) });
});

router.post("/servers/:guildId/instagram/posts/:postId/approve", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const post = await instagram.approvePost(req.guildId, req.params.postId, req.discordUserId);
    const config = instagram.getInstagramStatus(req.guildId);
    const channel = config.feedChannelId ? await req.guild.channels.fetch(config.feedChannelId).catch(() => null) : null;
    if (channel?.isTextBased()) {
      const author = await req.guild.members.fetch(post.authorId).catch(() => null);
      const mediaUrls = Array.isArray(post.mediaUrls) && post.mediaUrls.length ? post.mediaUrls : (post.mediaUrl ? [post.mediaUrl] : []);
      const card = new EmbedBuilder()
        .setColor(0x2563eb)
        .setAuthor({
          name: author?.displayName || "Membro da comunidade",
          iconURL: author?.displayAvatarURL({ extension: "png", size: 128 })
        })
        .setDescription(post.caption || "*Publicação sem legenda.*")
        .setFooter({ text: "Instagram da comunidade • " + req.guild.name })
        .setTimestamp(new Date(post.createdAt));
      if (mediaUrls[0]) card.setImage(mediaUrls[0]);
      const embeds = [card, ...mediaUrls.slice(1, 4).map(url => new EmbedBuilder().setColor(0x2563eb).setImage(url))];
      const sent = await channel.send({
        content: (instagram.getEmojiSettings(req.guildId).instagram || "📸") + " **Publicação da comunidade**",
        embeds,
        allowedMentions: { parse: [] }
      });
      const emojis = instagram.getEmojiSettings(req.guildId);
      await sent.react(emojis.like).catch(() => null);
      if (emojis.heart !== emojis.like) await sent.react(emojis.heart).catch(() => null);
    }
    return res.json({ success: true, post: sanitizeValue(post) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível aprovar a publicação." });
  }
});

router.put("/servers/:guildId/instagram", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    if ((body.feedChannelId !== undefined && body.feedChannelId !== null) || (body.submissionChannelId !== undefined && body.submissionChannelId !== null)) {
      await req.guild.channels.fetch().catch(() => null);
      for (const field of ["feedChannelId", "submissionChannelId"]) {
        const id = body[field];
        if (id !== undefined && id !== null && !req.guild.channels.cache.get(id)?.isTextBased?.()) throw new Error("Selecione um canal de texto válido para " + field + ".");
      }
    }
    const config = await instagram.configureInstagram(req.guildId, {
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(typeof body.approvalRequired === "boolean" ? { approvalRequired: body.approvalRequired } : {}),
      ...(body.feedChannelId !== undefined ? { feedChannelId: body.feedChannelId } : {}),
      ...(body.submissionChannelId !== undefined ? { submissionChannelId: body.submissionChannelId } : {})
    });
    const emojis = body.emojis && typeof body.emojis === "object" ? await instagram.configureEmojiSettings(req.guildId, body.emojis) : instagram.getEmojiSettings(req.guildId);
    return res.json({ success: true, instagram: sanitizeValue(instagram.getInstagramStatus(req.guildId)), emojiSettings: sanitizeValue(emojis) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o Instagram." });
  }
});

router.get("/servers/:guildId/anti-ban", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await req.guild.roles.fetch().catch(() => null);
    return res.json({
      success: true,
      antiBan: sanitizeValue(moderation.getAntiBanConfig(req.guildId)),
      roles: [...req.guild.roles.cache.values()].filter(role => role.id !== req.guild.id && !role.managed).map(role => ({ id: role.id, name: role.name, position: role.position }))
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Não foi possível carregar o anti-ban." });
  }
});

router.put("/servers/:guildId/anti-ban", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new Error("Estado da proteção inválido.");
    await req.guild.roles.fetch().catch(() => null);
    for (const key of ["protectedRoleId", "authorizedRoleId"]) {
      if (body[key] !== undefined && body[key] !== null && !req.guild.roles.cache.has(body[key])) throw new Error("Um dos cargos selecionados não pertence ao servidor.");
    }
    const protectedRoleId = body.protectedRoleId !== undefined ? body.protectedRoleId : moderation.getAntiBanConfig(req.guildId).protectedRoleId;
    const authorizedRoleId = body.authorizedRoleId !== undefined ? body.authorizedRoleId : moderation.getAntiBanConfig(req.guildId).authorizedRoleId;
    if ((body.enabled === true || moderation.getAntiBanConfig(req.guildId).enabled) && protectedRoleId && authorizedRoleId) {
      const me = req.guild.members.me || await req.guild.members.fetchMe();
      const protectedRole = req.guild.roles.cache.get(protectedRoleId);
      if (!me.permissions.has("ManageRoles")) throw new Error("O Gojo precisa da permissão Gerenciar Cargos.");
      if (protectedRole && protectedRole.position >= me.roles.highest.position) throw new Error("O cargo protegido precisa ficar abaixo do cargo mais alto do Gojo.");
      if (protectedRoleId === authorizedRoleId) throw new Error("Escolha cargos diferentes para proteção e autorização.");
    }
    const saved = await moderation.configureAntiBan(req.guildId, body);
    return res.json({ success: true, antiBan: sanitizeValue(saved) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o anti-ban." });
  }
});

/* PERSONALIZAÇÃO DAS DMs DE PUNIÇÃO */
router.get("/servers/:guildId/punishment-dm", requireGuildAccess, verifyGuildMembership, (req, res) => {
  try { return res.json({ success: true, punishmentDm: sanitizeValue(moderation.getPunishmentDmConfig(req.guildId)) }); }
  catch (_) { return res.status(500).json({ success: false, error: "Não foi possível carregar as DMs de punição." }); }
});
router.put("/servers/:guildId/punishment-dm", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try { const body = req.body || {}; if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Configuração inválida."); const saved = await moderation.configurePunishmentDm(req.guildId, body); return res.json({ success: true, punishmentDm: sanitizeValue(saved) }); }
  catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar as DMs de punição." }); }
});
/* LOGS AUTOMÁTICOS E USERNAME SNIPER */

router.get(
  "/servers/:guildId/logs",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      await Promise.all([req.guild.channels.fetch().catch(() => null), req.guild.roles.fetch().catch(() => null)]);
      const config = logs.getConfig(req.guildId);
      return res.json({
        success: true,
        logs: sanitizeValue(config),
        roles: [...req.guild.roles.cache.values()].filter(role => role.id !== req.guild.id && !role.managed).map(role => ({ id: role.id, name: role.name })),
        channels: [...req.guild.channels.cache.values()].filter(channel => (channel.isTextBased?.() || channel.type === 15 || channel.type === 16) && !channel.isThread?.()).map(channel => ({ id: channel.id, name: channel.name, type: channel.type, isForum: channel.type === 15 || channel.type === 16 }))
      });
    } catch (error) {
      return res.status(500).json({ success: false, error: "Não foi possível carregar os logs." });
    }
  }
);

router.put(
  "/servers/:guildId/logs",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      const body = req.body || {};
      if (typeof body !== "object" || Array.isArray(body)) throw new Error("Configuração inválida.");
      if (body.channelMode !== undefined && !["normal", "forum"].includes(body.channelMode)) throw new Error("Escolha canal normal ou fórum.");
      if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new Error("Estado dos logs inválido.");
      const updates = {};
      if (body.enabled !== undefined) updates.enabled = body.enabled;
      if (body.channelMode !== undefined) updates.channelMode = body.channelMode;
      if (body.enabledTypes !== undefined) {
        if (!body.enabledTypes || typeof body.enabledTypes !== "object" || Array.isArray(body.enabledTypes)) throw new Error("Tipos de log inválidos.");
        updates.enabledTypes = body.enabledTypes;
      }
      if (body.channels !== undefined) {
        if (!body.channels || typeof body.channels !== "object" || Array.isArray(body.channels)) throw new Error("Canais de log inválidos.");
        for (const [key, id] of Object.entries(body.channels)) {
          const channel = typeof id === "string" ? req.guild.channels.cache.get(id) : null;
          if (!["messages", "members", "moderation", "server", "voice", "security", "economy", "tickets"].includes(key) || (id !== null && (!(channel?.isTextBased?.() || channel?.type === 15 || channel?.type === 16) || channel.isThread?.()))) throw new Error("Selecione um canal de texto ou fórum válido para os logs.");
        }
        updates.channels = body.channels;
      }
      if (body.accessRoleIds !== undefined) {
        if (!Array.isArray(body.accessRoleIds) || body.accessRoleIds.length > 50 || body.accessRoleIds.some(id => typeof id !== "string" || !req.guild.roles.cache.has(id))) throw new Error("Selecione cargos válidos deste servidor.");
        updates.accessRoleIds = body.accessRoleIds;
      }
      if (body.ignoredChannels !== undefined) {
        if (!Array.isArray(body.ignoredChannels) || body.ignoredChannels.length > 100 || body.ignoredChannels.some(id => typeof id !== "string" || !req.guild.channels.cache.has(id))) throw new Error("Selecione canais válidos deste servidor.");
        updates.ignoredChannels = body.ignoredChannels;
      }
      if (body.retentionDays !== undefined) updates.retentionDays = Number(body.retentionDays);
      const saved = Object.keys(updates).length ? await logs.configure(req.guildId, updates) : logs.getConfig(req.guildId);
      // Só cria a estrutura quando o administrador solicita explicitamente setup=true
      // e os logs já estão ativados. Salvar opções/cargos nunca cria canais.
      if (body.setup === true) {
        if (saved.enabled !== true) throw new Error("Ative os logs antes de criar a estrutura.");
        await logs.setupGuild(req.guild, body.channelMode);
      }
      return res.json({ success: true, logs: sanitizeValue(logs.getConfig(req.guildId)) });
    } catch (error) {
      return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar os logs." });
    }
  }
);

router.get(
  "/servers/:guildId/username-sniper",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    const available = plans.hasFeature(req.guildId, "username_sniper");
    let config = usernameSniper.getConfig(req.guildId);
    if (!available && config.enabled) config = await usernameSniper.disable(req.guildId);
    return res.json({
      success: true,
      available,
      sniper: sanitizeValue(config)
    });
  }
);

router.put(
  "/servers/:guildId/username-sniper",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      if (!plans.hasFeature(req.guildId, "username_sniper")) {
        return res.status(403).json({ success: false, error: "Username Sniper exige VIP ativo." });
      }
      if (typeof req.body?.enabled !== "boolean") throw new Error("Informe se o Username Sniper deve ficar ativado ou desativado.");
      const config = req.body.enabled
        ? await usernameSniper.enable(req.guild)
        : await usernameSniper.disable(req.guildId);
      return res.json({ success: true, sniper: sanitizeValue(config) });
    } catch (error) {
      return res.status(400).json({ success: false, error: error.message || "Não foi possível atualizar o Username Sniper." });
    }
  }
);

/* VERIFICAÇÃO */
router.get("/servers/:guildId/verification", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    // Busca canais e cargos atualizados do Discord; usa o cache do servidor
    // como fallback para não deixar os seletores vazios se a chamada REST falhar.
    const client = getDiscordClient(req);
    let channelsResult = [];
    let rolesResult = [];
    try {
      const [channelResponse, roleResponse] = await Promise.all([
        client.rest.get(`/guilds/${req.guildId}/channels`),
        client.rest.get(`/guilds/${req.guildId}/roles`)
      ]);
      channelsResult = Array.isArray(channelResponse) ? channelResponse : [];
      rolesResult = Array.isArray(roleResponse) ? roleResponse : [];
    } catch (restError) {
      console.warn("[VERIFICATION OPTIONS] REST fallback:", restError.message);
      const [channelCache, roleCache] = await Promise.all([
        req.guild.channels.fetch(),
        req.guild.roles.fetch()
      ]);
      channelsResult = [...channelCache.values()].map(ch => ({ id: ch.id, name: ch.name, type: ch.type }));
      rolesResult = [...roleCache.values()].map(role => ({ id: role.id, name: role.name, position: role.position, managed: role.managed }));
    }
    const channels = channelsResult
      .filter(ch => ch && (Number(ch.type) === 0 || Number(ch.type) === 5))
      .map(ch => ({ id: String(ch.id), name: String(ch.name || "canal"), type: Number(ch.type) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    const roles = rolesResult
      .filter(role => role && String(role.id) !== req.guildId && !role.managed)
      .map(role => ({ id: String(role.id), name: String(role.name || "cargo"), position: Number(role.position || 0) }))
      .sort((a, b) => b.position - a.position);
    return res.json({ success: true, verification: sanitizeValue(verification.getConfig(req.guildId)), channels, roles });
  } catch (error) {
    console.error("[VERIFICATION OPTIONS]", error);
    return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar canais e cargos da verificação." });
  }
});
router.put("/servers/:guildId/verification", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Configuração inválida.");
    const [channels, roles] = await Promise.all([req.guild.channels.fetch(), req.guild.roles.fetch()]);
    if (body.channelId) {
      const channel = channels.get(String(body.channelId));
      if (!channel || ![0, 5].includes(channel.type) || channel.isThread?.()) throw new Error("Selecione um canal de texto válido para publicar o painel.");
    }
    for (const key of ["logChannelId", "pendingLogChannelId", "acceptedLogChannelId", "rejectedLogChannelId"]) {
      if (!body[key]) continue;
      const channel = channels.get(String(body[key]));
      if (!channel || ![0, 5].includes(channel.type) || channel.isThread?.()) throw new Error("Selecione um canal de texto válido para " + key + ".");
    }
    if (body.reviewRoleIds !== undefined) {
      if (!Array.isArray(body.reviewRoleIds) || body.reviewRoleIds.length > 20) throw new Error("Selecione até 20 cargos autorizados.");
      const uniqueIds = [...new Set(body.reviewRoleIds.map(String))];
      if (uniqueIds.length !== body.reviewRoleIds.length) throw new Error("Remova cargos repetidos da lista de revisão.");
      for (const id of uniqueIds) {
        const role = roles.get(id);
        if (!role || role.managed || role.id === req.guild.id) throw new Error("Um dos cargos de revisão não é válido.");
      }
      body.reviewRoleIds = uniqueIds;
    }
    if (body.mode !== undefined && !["code", "approval"].includes(body.mode)) throw new Error("Escolha código por DM ou aprovação da equipe.");
    if (body.rejectAction !== undefined && !["none", "kick", "ban"].includes(body.rejectAction)) throw new Error("Ação de recusa inválida.");
    const botMember = req.guild.members.me || await req.guild.members.fetchMe();
    if (body.rejectAction === "kick" && !botMember.permissions.has("KickMembers")) throw new Error("O Gojo precisa da permissão Expulsar Membros para usar essa ação.");
    if (body.rejectAction === "ban" && !botMember.permissions.has("BanMembers")) throw new Error("O Gojo precisa da permissão Banir Membros para usar essa ação.");
    for (const key of ["channelId", "pendingLogChannelId", "acceptedLogChannelId", "rejectedLogChannelId"]) {
      const channelId = body[key];
      if (!channelId) continue;
      const channel = channels.get(String(channelId));
      if (channel && !channel.permissionsFor(botMember)?.has(["ViewChannel", "SendMessages"])) throw new Error("O Gojo precisa de Ver Canal e Enviar Mensagens no canal selecionado (" + channel.name + ").");
    }
    if (body.verifiedRoleId) {
      const role = roles.get(String(body.verifiedRoleId));
      if (!role || role.managed || role.id === req.guild.id) throw new Error("Selecione um cargo válido.");
      if (!botMember.permissions.has("ManageRoles") || role.position >= botMember.roles.highest.position) throw new Error("O cargo escolhido precisa ficar abaixo do cargo mais alto do Gojo, e o bot precisa de Gerenciar Cargos.");
    }
    const config = await verification.updateConfig(req.guildId, body);
    return res.json({ success: true, verification: sanitizeValue(config), message: "Configuração de verificação salva." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar a verificação." });
  }
});
router.post("/servers/:guildId/verification/publish", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const config = verification.getConfig(req.guildId);
    if (!config.enabled) throw new Error("Ative a verificação antes de publicar o painel.");
    if (!config.verifiedRoleId) throw new Error("Selecione o cargo de verificado antes de publicar.");
    if (config.mode === "approval" && !config.pendingLogChannelId && !config.logChannelId) throw new Error("Configure o canal de solicitações pendentes para a equipe analisar as verificações.");
    if (!config.acceptedLogChannelId && !config.logChannelId) throw new Error("Configure o canal de logs das verificações concluídas.");
    if (config.mode === "approval" && !config.rejectedLogChannelId) throw new Error("Configure o canal de logs das verificações recusadas.");
    const channelId = String(req.body?.channelId || config.channelId || "");
    if (!channelId) throw new Error("Selecione o canal do painel.");
    const channel = await req.guild.channels.fetch(channelId).catch(() => null);
    const botMember = req.guild.members.me || await req.guild.members.fetchMe();
    if (!channel || ![0, 5].includes(channel.type) || channel.isThread?.()) throw new Error("O canal selecionado para o painel não é válido.");
    if (!channel.permissionsFor(botMember)?.has(["ViewChannel", "SendMessages"])) throw new Error("O Gojo precisa de Ver Canal e Enviar Mensagens no canal do painel.");
    const role = await req.guild.roles.fetch(config.verifiedRoleId).catch(() => null);
    if (!role || !botMember.permissions.has("ManageRoles") || botMember.roles.highest.comparePositionTo(role) <= 0) throw new Error("Verifique a existência e a posição do cargo de verificado.");
    const message = await verification.publishPanel(req.guild, channelId);
    return res.json({ success: true, messageId: message.id, channelId: message.channelId, message: "Painel publicado." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível publicar o painel." });
  }
});

/* TRIBUNAL / PROXY — disponível em todos os planos */
router.get("/servers/:guildId/tribunal", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const client = getDiscordClient(req);
    const config = storage.getData().servers?.[req.guildId]?.tribunal || { enabled:false, destinationGuildId:"", destinationChannelId:"", judgeRoleIds:[], staffRoleIds:[], cases:[] };
    const destinationGuildId = String(req.query.destinationGuildId || config.destinationGuildId || req.guildId);
    const [sourceChannelRows, sourceRoleRows, destinationChannelRows, destinationRoleRows] = await Promise.all([
      client.rest.get("/guilds/" + req.guildId + "/channels"),
      client.rest.get("/guilds/" + req.guildId + "/roles"),
      client.rest.get("/guilds/" + destinationGuildId + "/channels").catch(()=>[]),
      client.rest.get("/guilds/" + destinationGuildId + "/roles").catch(()=>[])
    ]);
    const guilds = [...client.guilds.cache.values()].map(g => ({ id: g.id, name: g.name })).sort((a,b)=>a.name.localeCompare(b.name,"pt-BR"));
    const channels = (Array.isArray(destinationChannelRows) ? destinationChannelRows : []).filter(ch => [0,5].includes(Number(ch.type))).map(ch=>({id:String(ch.id),name:String(ch.name),guildId:destinationGuildId}));
    const sourceRoles = (Array.isArray(sourceRoleRows) ? sourceRoleRows : []).filter(role=>role.id!==req.guildId&&!role.managed).map(role=>({id:String(role.id),name:String(role.name),scope:"source"}));
    const destinationRoles = (Array.isArray(destinationRoleRows) ? destinationRoleRows : []).filter(role=>role.id!==destinationGuildId&&!role.managed).map(role=>({id:String(role.id),name:String(role.name),scope:"destination"}));
    const roles = [...sourceRoles,...destinationRoles];
    return res.json({success:true,tribunal:sanitizeValue(config),channels,roles,guilds});
  } catch(error) { return res.status(400).json({success:false,error:error.message||"Não foi possível carregar o Tribunal."}); }
});
router.put("/servers/:guildId/tribunal", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body=req.body||{};
    const client=getDiscordClient(req);
    const destinationGuildId=String(body.destinationGuildId||"");
    const destinationChannelId=String(body.destinationChannelId||"");
    if(body.enabled && (!destinationGuildId||!destinationChannelId)) throw new Error("Selecione o servidor e o canal de destino.");
    if(body.enabled && !client.guilds.cache.has(destinationGuildId)) throw new Error("O Gojo precisa estar no servidor de Tribunal selecionado.");
    if(body.enabled) {
      const destination=await client.guilds.fetch(destinationGuildId);
      const channel=await destination.channels.fetch(destinationChannelId).catch(()=>null);
      const botMember=destination.members.me||await destination.members.fetchMe();
      if(!channel||!channel.isTextBased()||channel.isThread?.()) throw new Error("Canal de destino inválido.");
      if(!channel.permissionsFor(botMember)?.has(["ViewChannel","SendMessages","EmbedLinks"])) throw new Error("O Gojo precisa de Ver Canal, Enviar Mensagens e Incorporar Links no canal do Tribunal.");
    }
    const validIds=async ids=>{
      if(!Array.isArray(ids)) return [];
      if(ids.length>20) throw new Error("Você pode selecionar até 20 cargos por grupo.");
      return [...new Set(ids.map(String))];
    };
    const judgeRoleIds=await validIds(body.judgeRoleIds);
    const staffRoleIds=await validIds(body.staffRoleIds);
    const data=storage.getData();
    data.servers=data.servers||{};
    const current=data.servers[req.guildId]?.tribunal||{};
    data.servers[req.guildId].tribunal={...current,enabled:Boolean(body.enabled),destinationGuildId,destinationChannelId,judgeRoleIds,staffRoleIds,cases:Array.isArray(current.cases)?current.cases:[],updatedAt:new Date().toISOString(),updatedBy:req.discordUserId};
    await storage.save();
    return res.json({success:true,tribunal:sanitizeValue(data.servers[req.guildId].tribunal)});
  } catch(error) { return res.status(400).json({success:false,error:error.message||"Não foi possível salvar o Tribunal."}); }
});

/* BOAS-VINDAS E DESPEDIDAS */
router.get("/servers/:guildId/welcome", requireGuildAccess, verifyGuildMembership, (req, res) => {
  try {
    return res.json({ success: true, welcome: sanitizeValue(welcome.getWelcomeConfig(req.guildId)) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar as mensagens." });
  }
});
router.put("/servers/:guildId/welcome", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Configuração inválida.");
    const config = await welcome.updateWelcomeConfig(req.guildId, body);
    return res.json({ success: true, welcome: sanitizeValue(config), message: "Mensagens atualizadas." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar as mensagens." });
  }
});


/* CARGO AUTOMÁTICO DO PLANO VIP */
router.get("/servers/:guildId/plan-role", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await req.guild.roles.fetch().catch(() => null);
    const server = storage.getServer(req.guildId);
    return res.json({
      success: true,
      roleId: server.planRoleId || null,
      roles: [...req.guild.roles.cache.values()].filter(role => role.id !== req.guild.id && !role.managed).map(role => ({ id: role.id, name: role.name, position: role.position })).sort((a,b) => b.position-a.position)
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Não foi possível carregar o cargo do plano." });
  }
});
router.put("/servers/:guildId/plan-role", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await req.guild.roles.fetch().catch(() => null);
    const roleId = req.body?.roleId ? String(req.body.roleId) : null;
    const server = storage.getServer(req.guildId);
    if (roleId) {
      const role = req.guild.roles.cache.get(roleId);
      if (!role || role.managed) throw new Error("Selecione um cargo válido deste servidor.");
      const me = req.guild.members.me || await req.guild.members.fetchMe();
      if (!me.permissions.has("ManageRoles")) throw new Error("O Gojo precisa da permissão Gerenciar Cargos.");
      if (role.position >= me.roles.highest.position) throw new Error("O cargo escolhido precisa ficar abaixo do cargo mais alto do Gojo.");
    }
    server.planRoleId = roleId;
    await storage.save();
    return res.json({ success: true, roleId });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o cargo." });
  }
});

/* CONFIGURAÇÃO DE TICKETS */
router.get("/servers/:guildId/tickets", requireGuildAccess, verifyGuildMembership, (req, res) => {
  try {
    const config = tickets.getTicketConfig(req.guildId);
    return res.json({
      success: true,
      tickets: sanitizeValue(config),
      channels: [...req.guild.channels.cache.values()]
        .filter(channel => channel.type === 0)
        .map(channel => ({ id: channel.id, name: channel.name })),
      categories: [...req.guild.channels.cache.values()]
        .filter(channel => channel.type === 4)
        .map(channel => ({ id: channel.id, name: channel.name })),
      roles: [...req.guild.roles.cache.values()]
        .filter(role => role.id !== req.guild.id && !role.managed)
        .map(role => ({ id: role.id, name: role.name }))
    });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar os tickets." });
  }
});
router.put("/servers/:guildId/tickets", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    const changes = {};
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") throw new Error("Ativação inválida.");
      changes.enabled = body.enabled;
    }
    if (body.creationMode !== undefined) {
      if (!["channel", "thread"].includes(body.creationMode)) throw new Error("Escolha canal ou tópico privado.");
      changes.creationMode = body.creationMode;
    }
    if (body.categoryId !== undefined) {
      const category = body.categoryId ? req.guild.channels.cache.get(body.categoryId) : null;
      if (body.categoryId && category?.type !== 4) throw new Error("Selecione uma categoria válida.");
      changes.categoryId = body.categoryId || null;
    }
    if (body.parentChannelId !== undefined) {
      const parent = body.parentChannelId ? req.guild.channels.cache.get(body.parentChannelId) : null;
      if (body.parentChannelId && parent?.type !== 0) throw new Error("Para tópicos, selecione um canal de texto válido.");
      changes.parentChannelId = body.parentChannelId || null;
    }
    for (const key of ["supportRoleId", "logChannelId"]) {
      if (body[key] !== undefined) {
        const value = body[key] || null;
        if (value && (key === "supportRoleId" ? (value === req.guild.id || !req.guild.roles.cache.has(value)) : !req.guild.channels.cache.get(value)?.isTextBased?.())) throw new Error("Cargo de suporte ou canal de logs inválido. @everyone não pode ser usado como equipe de suporte.");
        changes[key] = value;
      }
    }
    if (body.supportRoleIds !== undefined) {
      if (!Array.isArray(body.supportRoleIds) || body.supportRoleIds.length > 4) throw new Error("Selecione no máximo 4 cargos de suporte.");
      const roleIds = [...new Set(body.supportRoleIds.map(value => String(value || "")).filter(Boolean))];
      if (roleIds.length !== body.supportRoleIds.length) throw new Error("Não repita cargos de suporte.");
      for (const roleId of roleIds) {
        const role = req.guild.roles.cache.get(roleId);
        if (!role || role.id === req.guild.id || role.managed) throw new Error("Um dos cargos de suporte selecionados é inválido.");
      }
      changes.supportRoleIds = roleIds;
      changes.supportRoleId = roleIds[0] || null;
    }
    if (body.managementMode !== undefined) {
      if (!["buttons", "select"].includes(body.managementMode)) throw new Error("Escolha botões ou menu de seleção para gerenciar tickets.");
      changes.managementMode = body.managementMode;
    }
    if (body.managementEmojis !== undefined) {
      if (!body.managementEmojis || typeof body.managementEmojis !== "object" || Array.isArray(body.managementEmojis)) throw new Error("Emojis de gerenciamento inválidos.");
      const emojiKeys=["rename","assume","release","transfer","add","remove","close"];
      changes.managementEmojis=Object.fromEntries(emojiKeys.map(key=>[key,String(body.managementEmojis[key]||"").slice(0,100)]));
    }
    if (body.managementActions !== undefined) {
      if (!body.managementActions || typeof body.managementActions !== "object" || Array.isArray(body.managementActions)) throw new Error("Ações de gerenciamento inválidas.");
      const allowedActions = ["rename", "assume", "release", "transfer", "add", "remove", "close"];
      changes.managementActions = Object.fromEntries(allowedActions.map(action => [action, body.managementActions[action] !== false]));
      if (!Object.values(changes.managementActions).some(Boolean)) throw new Error("Ative pelo menos uma ação de gerenciamento.");
    }
    const saved = await tickets.configureTickets(req.guildId, changes);
    return res.json({ success: true, tickets: sanitizeValue(saved) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar os tickets." });
  }
});


router.post("/servers/:guildId/tickets/close-all", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const member = req.guild.members.me || await req.guild.members.fetchMe().catch(() => null);
    if (!member?.permissions?.has("ManageChannels")) {
      throw new Error("O Gojo precisa da permissão Gerenciar canais para fechar todos os tickets.");
    }
    const result = await tickets.closeAllOpenTickets(req.guild, {
      id: req.discordUserId,
      tag: req.user?.tag || "Dashboard"
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível fechar todos os tickets." });
  }
});


router.post("/servers/:guildId/tickets/panels", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    const panelId = String(body.panelId || "").trim();
    const panel = await tickets.createPanel(req.guildId, panelId, body.panel || {});
    return res.json({ success: true, panel: sanitizeValue(panel), panelId });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível criar o painel." });
  }
});
router.put("/servers/:guildId/tickets/panels/:panelId", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    if (body.channelId !== undefined && body.channelId !== null) {
      const channel = await req.guild.channels.fetch(body.channelId).catch(() => null);
      if (!channel?.isTextBased?.()) throw new Error("Selecione um canal de publicação válido.");
    }
    const changes = { ...body };
    delete changes.channelId;
    const panel = await tickets.updatePanel(req.guildId, req.params.panelId, changes);
    return res.json({ success: true, panel: sanitizeValue(panel) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o painel." });
  }
});
router.delete("/servers/:guildId/tickets/panels/:panelId", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await tickets.deletePanel(req.guildId, req.params.panelId);
    return res.json({ success: true });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível excluir o painel." });
  }
});
router.post("/servers/:guildId/tickets/panels/:panelId/publish", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const channelId = String(req.body?.channelId || "");
    if (!/^\d{17,20}$/.test(channelId)) throw new Error("Selecione o canal onde o painel será publicado.");
    const message = await tickets.publishTicketPanel(req.guild, req.params.panelId, channelId);
    return res.json({ success: true, messageId: message.id, channelId: message.channelId });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível publicar o painel." });
  }
});

/* IDENTIDADE PERSONALIZADA POR SERVIDOR */

router.get(
  "/servers/:guildId/identity",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      const server = storage.getServer(req.guildId);
      const me = req.guild.members.me || await req.guild.members.fetchMe().catch(() => null);
      return res.json({
        success: true,
        identity: sanitizeValue(server.identity || {
          avatarUrl: "",
          bannerUrl: "",
          name: "",
          bio: "",
          enabled: { avatar: false, banner: false, name: false, bio: false }
        }),
        profile: me ? {
          avatarUrl: me.displayAvatarURL({ extension: "png", size: 256 }),
          bannerUrl: me.displayBannerURL({ extension: "png", size: 512 }) || "",
          name: me.nickname || "",
          bio: me.bio || ""
        } : null,
        capabilities: {
          avatar: plans.hasFeature(req.guildId, "custom_avatar"),
          banner: plans.hasFeature(req.guildId, "custom_banner"),
          name: plans.hasFeature(req.guildId, "custom_name"),
          bio: plans.hasFeature(req.guildId, "custom_bio")
        },
        note: "Avatar, banner, bio e apelido são aplicados ao perfil do Gojo dentro deste servidor. Cada servidor pode ter sua própria identidade."
      });
    } catch (error) {
      return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar o perfil do Gojo." });
    }
  }
);

router.put(
  "/servers/:guildId/identity",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      const body = req.body || {};
      const allowed = ["avatarUrl", "bannerUrl", "name", "bio", "enabled"];
      for (const key of Object.keys(body)) {
        if (!allowed.includes(key)) throw new Error("Campo de identidade não permitido: " + key);
      }

      const current = storage.getServer(req.guildId);
      const identity = {
        avatarUrl: String(current.identity?.avatarUrl || ""),
        bannerUrl: String(current.identity?.bannerUrl || ""),
        name: String(current.identity?.name || ""),
        bio: String(current.identity?.bio || ""),
        enabled: {
          avatar: Boolean(current.identity?.enabled?.avatar),
          banner: Boolean(current.identity?.enabled?.banner),
          name: Boolean(current.identity?.enabled?.name),
          bio: Boolean(current.identity?.enabled?.bio)
        }
      };

      const featureMap = {
        avatarUrl: "custom_avatar",
        bannerUrl: "custom_banner",
        name: "custom_name",
        bio: "custom_bio"
      };

      for (const field of ["avatarUrl", "bannerUrl"]) {
        if (body[field] === undefined) continue;
        if (!plans.hasFeature(req.guildId, featureMap[field])) {
          throw new Error("Este recurso exige VIP ativo: " + field);
        }
        const value = String(body[field] || "").trim();
        if (value && (value.length > 2048 || !/^https:\/\//i.test(value))) {
          throw new Error("Use um endereço HTTPS válido para " + field + ".");
        }
        identity[field] = value;
      }

      if (body.name !== undefined) {
        if (!plans.hasFeature(req.guildId, "custom_name")) throw new Error("Nome personalizado exige VIP ativo.");
        const value = String(body.name || "").trim();
        if (value.length > 32) throw new Error("O nome pode ter no máximo 32 caracteres.");
        identity.name = value;
      }

      if (body.bio !== undefined) {
        if (!plans.hasFeature(req.guildId, "custom_bio")) throw new Error("Bio personalizada exige VIP ativo.");
        const value = String(body.bio || "").trim();
        if (value.length > 190) throw new Error("A bio pode ter no máximo 190 caracteres.");
        identity.bio = value;
      }

      if (body.enabled !== undefined) {
        if (!body.enabled || typeof body.enabled !== "object" || Array.isArray(body.enabled)) {
          throw new Error("Controles de identidade inválidos.");
        }
        for (const key of ["avatar", "banner", "name", "bio"]) {
          if (body.enabled[key] === undefined) continue;
          if (!plans.hasFeature(req.guildId, "custom_" + key)) {
            throw new Error("Este controle exige VIP ativo: " + key);
          }
          if (typeof body.enabled[key] !== "boolean") throw new Error("Controle inválido: " + key);
          identity.enabled[key] = body.enabled[key];
        }
      }

      if (identity.enabled.avatar && !identity.avatarUrl) throw new Error("Informe a URL do avatar antes de ativá-lo.");
      if (identity.enabled.banner && !identity.bannerUrl) throw new Error("Informe a URL do banner antes de ativá-lo.");
      if (identity.enabled.name && !identity.name) throw new Error("Informe o nome antes de ativá-lo.");

      const edit = {};
      if (identity.enabled.avatar) edit.avatar = await fetchGuildProfileImage(identity.avatarUrl, "avatar");
      else edit.avatar = null;
      if (identity.enabled.banner) edit.banner = await fetchGuildProfileImage(identity.bannerUrl, "banner");
      else edit.banner = null;
      edit.bio = identity.enabled.bio ? (identity.bio || null) : null;
      edit.nick = identity.enabled.name ? identity.name : null;
      edit.reason = "Personalização do Gojo pelo ZYPhor Dashboard";

      if (identity.enabled.name) {
        const me = req.guild.members.me || await req.guild.members.fetchMe().catch(() => null);
        if (!me) throw new Error("Não consegui localizar o Gojo neste servidor.");
        if (!me.permissions.has("ChangeNickname")) {
          throw new Error("O Gojo precisa da permissão Alterar apelido.");
        }
      }

      await req.guild.members.editMe(edit);
      current.identity = identity;
      await storage.save();

      const updated = await req.guild.members.fetchMe().catch(() => null);
      return res.json({
        success: true,
        message: "Perfil do Gojo atualizado neste servidor.",
        identity: sanitizeValue(identity),
        profile: updated ? {
          avatarUrl: updated.displayAvatarURL({ extension: "png", size: 256 }),
          bannerUrl: updated.displayBannerURL({ extension: "png", size: 512 }) || "",
          name: updated.nickname || "",
          bio: updated.bio || ""
        } : null
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error.message || "Não foi possível atualizar o perfil do Gojo."
      });
    }
  }
);

/* CHECKOUT VIP - PIX A4THERPAY PAY */

router.post(
  "/servers/:guildId/vip/checkout",
  requireGuildAccess,
  verifyGuildMember,
  async (req, res) => {
    try {
      const duration = Number(req.body?.duration);
      const couponCode = String(req.body?.couponCode || "").trim().toUpperCase();

      if (![30, 365].includes(duration)) {
        return res.status(400).json({
          success: false,
          error: "Escolha VIP mensal (30 dias) ou anual (365 dias)."
        });
      }

      const current = plans.getServerPlan(req.guildId);

      if (current.id === "vip" && current.status === "active") {
        return res.status(409).json({
          success: false,
          error: "Este servidor já possui VIP ativo."
        });
      }

      // Reaproveita uma cobrança pendente válida para evitar Pix duplicado.
      const existingOrder = Object.values(storage.getData().orders || {})
        .filter(order =>
          order.type === "vip" &&
          String(order.guildId) === String(req.guildId) &&
          String(order.userId) === String(req.discordUserId) &&
          order.paymentStatus === "pending" &&
          String(order.couponCode || "") === couponCode &&
          order.paymentProvider === "a4therpay" &&
          order.a4therpay?.chargeId &&
          order.a4therpay?.pixCode
        )
        .sort((a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
        )[0];

      if (existingOrder) {
        const createdAt = new Date(
          existingOrder.a4therpay.createdAt || existingOrder.createdAt
        ).getTime();
        const providerExpiry = new Date(
          existingOrder.a4therpay.expiresAt || ""
        ).getTime();
        const expiresAt = Number.isFinite(providerExpiry) && providerExpiry > 0
          ? providerExpiry
          : createdAt + 300000;

        if (Number.isFinite(expiresAt) && Date.now() < expiresAt) {
          if (Number(existingOrder.planDays) !== duration) {
            return res.status(409).json({
              success: false,
              error: "Já existe um Pix pendente para outro período VIP. Aguarde expirar ou conclua esse pagamento antes de escolher outro período."
            });
          }

          const existingPix = await payments.createPixCharge(existingOrder.id);
          return res.status(200).json({
            success: true,
            reused: true,
            orderId: existingOrder.id,
            plan: "vip",
            duration: Number(existingOrder.planDays),
            amount: Number(existingOrder.totalCents) / 100,
            totalCents: Number(existingOrder.totalCents),
            pixCode: existingPix.pixCode,
            qrCode: existingPix.qrCode,
            expiresAt: existingPix.expiresAt || new Date(expiresAt).toISOString()
          });
        }

        existingOrder.paymentStatus = "expired";
        existingOrder.status = "expired";
        existingOrder.expiredAt = existingOrder.expiredAt || new Date().toISOString();
        await storage.setOrder(existingOrder.id, existingOrder);
      }

      const definition = plans.getPlanDefinition("vip");
      const amount = duration === 365
        ? Number(definition.prices?.yearly)
        : Number(definition.prices?.monthly);

      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Preço do VIP não configurado.");
      }

      let discountCents = 0;
      if (couponCode) {
        const coupon = storage.getData().global?.coupons?.[couponCode];
        if (!coupon || coupon.active !== true) throw new Error("Cupom inválido ou desativado.");
        if (coupon.expiresAt && Date.now() >= new Date(coupon.expiresAt).getTime()) throw new Error("Este cupom expirou.");
        if (coupon.maxUses != null && Number(coupon.uses || 0) >= Number(coupon.maxUses)) throw new Error("Este cupom atingiu o limite de utilizações.");
        discountCents = coupon.type === "percent"
          ? Math.round(Math.round(amount * 100) * Number(coupon.value) / 100)
          : Math.round(Number(coupon.value) * 100);
        discountCents = Math.min(discountCents, Math.round(amount * 100) - 100);
      }
      const subtotalCents = Math.round(amount * 100);
      const totalCents = subtotalCents - discountCents;
      const orderId = crypto.randomUUID();

      const order = {
        id: orderId,
        type: "vip",
        guildId: req.guildId,
        guildName: String(req.guild.name || "").slice(0, 100),
        userId: req.discordUserId,
        planId: "vip",
        planDays: duration,
        amount: totalCents / 100,
        subtotalCents,
        discountCents,
        couponCode: couponCode || null,
        couponUsageRecorded: false,
        totalCents,
        currency: "BRL",
        status: "created",
        paymentStatus: "pending",
        deliveryStatus: "pending",
        paymentProvider: "a4therpay",
        createdAt: new Date().toISOString()
      };

      await storage.setOrder(orderId, order);

      try {
        const pix = await payments.createPixCharge(orderId);

        return res.status(201).json({
          success: true,
          orderId,
          plan: "vip",
          duration,
          amount,
          totalCents,
          pixCode: pix.pixCode,
          qrCode: pix.qrCode,
          expiresAt: pix.expiresAt
        });
      } catch (error) {
        order.status = "payment_creation_failed";
        order.paymentStatus = "failed";
        order.paymentError = String(error.message || "Falha ao criar cobrança").slice(0, 300);
        await storage.setOrder(orderId, order);
        throw error;
      }
    } catch (error) {
      const errorMessage = typeof error?.message === "string" &&
        error.message.trim() && error.message !== "[object Object]"
        ? error.message.trim()
        : "Falha ao gerar cobrança Pix. A resposta da A4therPay não trouxe uma mensagem legível.";
      console.error("[VIP CHECKOUT]", {
        message: errorMessage,
        httpStatus: error?.httpStatus || null,
        providerCode: error?.providerCode || null
      });
      return res.status(400).json({
        success: false,
        error: errorMessage,
        diagnostic: {
          stage: "a4therpay_pix_charge",
          httpStatus: error?.httpStatus || null,
          providerCode: error?.providerCode || null
        }
      });
    }
  }
);

/* CONFIGURAÇÕES DO SERVIDOR */

router.put(
  "/servers/:guildId/settings",
  requireGuildAccess,
  verifyGuildMembership,
  requireVipForPrefix,
  async (req, res) => {
    try {
      const updates = getAllowedSettings(req.body);
      const server = storage.getServer(req.guildId);

      const managerUserProvided = Object.prototype.hasOwnProperty.call(updates, "managerUserId");
      const managerRoleProvided = Object.prototype.hasOwnProperty.call(updates, "managerRoleId");

      if (managerUserProvided || managerRoleProvided) {
        if (!permissions.isGuildOwner(req.guild, req.discordUserId)) {
          return res.status(403).json({
            success: false,
            error: "Somente o dono do servidor pode alterar a posse."
          });
        }

        const current = server.permissions || {};
        const managerUserId = managerUserProvided ? updates.managerUserId : current.managerUserId;
        const managerRoleId = managerRoleProvided ? updates.managerRoleId : current.managerRoleId;

        if (managerUserId && managerRoleId) {
          return res.status(400).json({
            success: false,
            error: "Escolha um usuário ou um cargo."
          });
        }

        if (managerUserId && !req.guild.members.cache.has(managerUserId)) {
          return res.status(400).json({
            success: false,
            error: "O usuário precisa estar no servidor."
          });
        }

        if (managerRoleId && !req.guild.roles.cache.has(managerRoleId)) {
          return res.status(400).json({
            success: false,
            error: "O cargo não existe neste servidor."
          });
        }

        server.permissions = {
          managerUserId: managerUserId ? String(managerUserId) : null,
          managerRoleId: managerRoleId ? String(managerRoleId) : null
        };

        delete updates.managerUserId;
        delete updates.managerRoleId;
      }

      if (updates.prefix !== undefined) {
        await prefixes.setPrefixes(req.guildId, [updates.prefix]);
        delete updates.prefix;
      }

      server.settings = { ...(server.settings || {}), ...updates };
      await storage.save();

      res.json({
        success: true,
        message: "Configurações salvas.",
        settings: sanitizeServer(server)
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        error: error.message || "Configuração inválida."
      });
    }
  }
);

/* PAINEL GLOBAL DO PROPRIETÁRIO */


/* REGISTRO SEGURO DO CONSENTIMENTO OAUTH DO DISCORD */
router.post("/oauth/discord", async (req, res) => {
  try {
    const accessToken = String(req.body?.accessToken || "");
    const refreshToken = String(req.body?.refreshToken || "");
    if (!accessToken || accessToken.length > 4096) return res.status(400).json({ success: false, error: "Token OAuth ausente ou inválido." });
    const response = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: "Bearer " + accessToken }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return res.status(401).json({ success: false, error: "O consentimento OAuth expirou. Entre novamente com o Discord." });
    const discordUser = await response.json();
    if (String(discordUser.id) !== String(req.discordUserId)) return res.status(403).json({ success: false, error: "O token OAuth não corresponde à conta autenticada." });
    const data = storage.getData();
    data.global ||= {};
    data.global.discordOAuthMembers ||= {};
    data.global.discordOAuthMembers[String(req.discordUserId)] = {
      accessToken: encryptOAuthToken(accessToken),
      ...(refreshToken ? { refreshToken: encryptOAuthToken(refreshToken) } : {}),
      username: String(discordUser.global_name || discordUser.username || "Membro").slice(0, 100),
      avatar: discordUser.avatar || null,
      updatedAt: new Date().toISOString()
    };
    await storage.save();
    return res.json({ success: true, registered: true });
  } catch (error) {
    console.error("[OAUTH MEMBER REGISTER]", error.message);
    return res.status(503).json({ success: false, error: error.message || "Não foi possível registrar a autorização." });
  }
});

async function getMemberOAuthAccessToken(record) {
  let accessToken = decryptOAuthToken(record.accessToken);
  let check = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: "Bearer " + accessToken }, signal: AbortSignal.timeout(10000) });
  if (check.ok) return accessToken;
  if (!record.refreshToken) throw new Error("Autorização expirada; o membro precisa entrar novamente no Dashboard.");
  const clientId = process.env.DISCORD_CLIENT_ID || "1565501078001426432";
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  if (!clientSecret) throw new Error("DISCORD_CLIENT_SECRET não configurado para renovar autorizações.");
  const refreshed = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: decryptOAuthToken(record.refreshToken) }),
    signal: AbortSignal.timeout(10000)
  });
  if (!refreshed.ok) throw new Error("Não foi possível renovar a autorização OAuth.");
  const payload = await refreshed.json();
  if (!payload.access_token) throw new Error("A renovação OAuth não retornou um token.");
  record.accessToken = encryptOAuthToken(payload.access_token);
  if (payload.refresh_token) record.refreshToken = encryptOAuthToken(payload.refresh_token);
  record.updatedAt = new Date().toISOString();
  return payload.access_token;
}

router.get("/owner/servers", requireGlobalOwner, async (req, res) => {
  try {
    const client = getDiscordClient(req);
    if (!client) throw new Error("Cliente Discord indisponível.");
    await client.guilds.fetch().catch(() => null);
    const guilds = [...client.guilds.cache.values()]
      .map(guild => ({ id: guild.id, name: guild.name, icon: guild.iconURL({ size: 64 }) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    return res.json({ success: true, servers: guilds });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message || "Não foi possível listar os servidores do Gojo." });
  }
});

/* CARGO AUTOMÁTICO PARA MEMBROS ADICIONADOS PELO OWNER PANEL */
router.get("/owner/servers/:guildId/auto-role", requireGlobalOwner, async (req, res) => {
  try {
    const guildId = String(req.params.guildId || "");
    if (!/^\d{17,20}$/.test(guildId)) throw new Error("Servidor inválido.");
    const client = getDiscordClient(req);
    if (!client) throw new Error("Cliente Discord indisponível.");
    const guild = await client.guilds.fetch(guildId);
    await guild.roles.fetch().catch(() => null);
    const server = storage.getServer(guildId);
    const roles = [...guild.roles.cache.values()]
      .filter(role => role.id !== guild.id && !role.managed)
      .map(role => ({ id: role.id, name: role.name, position: role.position }))
      .sort((a, b) => b.position - a.position);
    return res.json({ success: true, roleId: server.ownerAutoRoleId || null, roles });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar os cargos." });
  }
});

router.put("/owner/servers/:guildId/auto-role", requireGlobalOwner, async (req, res) => {
  try {
    const guildId = String(req.params.guildId || "");
    if (!/^\d{17,20}$/.test(guildId)) throw new Error("Servidor inválido.");
    const roleId = req.body?.roleId ? String(req.body.roleId) : null;
    const client = getDiscordClient(req);
    if (!client) throw new Error("Cliente Discord indisponível.");
    const guild = await client.guilds.fetch(guildId);
    await guild.roles.fetch().catch(() => null);
    const server = storage.getServer(guildId);
    if (roleId) {
      const role = guild.roles.cache.get(roleId);
      if (!role || role.managed) throw new Error("Selecione um cargo válido deste servidor.");
      const me = guild.members.me || await guild.members.fetchMe();
      if (!me.permissions.has("ManageRoles")) throw new Error("O Gojo precisa da permissão Gerenciar Cargos.");
      if (role.position >= me.roles.highest.position) throw new Error("O cargo escolhido precisa ficar abaixo do cargo mais alto do Gojo.");
    }
    server.ownerAutoRoleId = roleId;
    await storage.save();
    return res.json({ success: true, roleId });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o cargo." });
  }
});

router.get("/owner/members", requireGlobalOwner, (req, res) => {
  try {
    const members = Object.entries(storage.getData().global?.discordOAuthMembers || {}).map(([id, item]) => ({
      id, username: item.username || "Membro", avatar: item.avatar || null, updatedAt: item.updatedAt || null
    }));
    return res.json({ success: true, members });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Não foi possível carregar os membros autorizados." });
  }
});

router.post("/owner/members/join", requireGlobalOwner, async (req, res) => {
  try {
    const guildId = String(req.body?.guildId || "");
    const userIds = Array.isArray(req.body?.userIds) ? [...new Set(req.body.userIds.map(String))] : [];
    if (!/^\d{17,20}$/.test(guildId)) throw new Error("Selecione um servidor válido.");
    if (!userIds.length || userIds.length > 50 || userIds.some(id => !/^\d{17,20}$/.test(id))) throw new Error("Selecione de 1 a 50 membros autorizados.");
    const client = getDiscordClient(req);
    if (!client) throw new Error("Cliente Discord indisponível.");
    const guild = await client.guilds.fetch(guildId);
    const data = storage.getData();
    const saved = data.global?.discordOAuthMembers || {};
    const results = [];
    for (const userId of userIds) {
      const record = saved[userId];
      if (!record?.accessToken) { results.push({ id: userId, status: "not_authorized" }); continue; }
      try {
        const accessToken = await getMemberOAuthAccessToken(record);
        const member = await guild.members.add(userId, { accessToken });
        let roleStatus = "not_configured";
        const autoRoleId = storage.getServer(guildId).ownerAutoRoleId;
        if (autoRoleId) {
          try {
            await member.roles.add(autoRoleId, "Cargo automático configurado no Owner Panel");
            roleStatus = "assigned";
          } catch (roleError) {
            roleStatus = "failed";
            console.error("[OWNER AUTO ROLE]", guildId, userId, roleError.message);
          }
        }
        results.push({ id: userId, status: "joined", roleStatus });
      } catch (error) {
        results.push({ id: userId, status: "failed", error: String(error.message || error).slice(0, 180) });
      }
    }
    await storage.save();
    return res.json({ success: true, results, joined: results.filter(item => item.status === "joined").length, failed: results.filter(item => item.status !== "joined").length });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível adicionar os membros." });
  }
});

/* COLEÇÃO GLOBAL DE EMOJIS — sincronizada com o Dashboard e os comandos do Gojo */
router.get("/owner/emojis", requireGlobalOwner, (req, res) => {
  const customEmojis = storage.getData().global.settings?.customEmojis || {};
  return res.json({ success: true, emojis: sanitizeValue(customEmojis) });
});

router.put("/owner/emojis", requireGlobalOwner, async (req, res) => {
  try {
    const input = req.body?.emojis;
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Envie uma coleção válida de emojis.");
    const entries = Object.entries(input);
    if (entries.length > 150) throw new Error("A coleção aceita até 150 emojis.");
    const clean = {};
    for (const [rawName, rawEmoji] of entries) {
      const name = String(rawName).trim().toLowerCase();
      const emoji = String(rawEmoji || "").trim();
      if (!/^[a-z0-9_-]{2,32}$/.test(name)) throw new Error("Nome inválido: use 2 a 32 caracteres.");
      if (!/^<a?:[A-Za-z0-9_]{2,32}:\d{17,20}>$/.test(emoji)) throw new Error("Emoji inválido em " + name + ". Use um emoji personalizado do Discord.");
      clean[name] = emoji;
    }
    const global = storage.getData().global;
    global.settings ||= {};
    global.settings.customEmojis = clean;
    await storage.save();
    return res.json({ success: true, emojis: sanitizeValue(clean), message: "Coleção salva e sincronizada com o Gojo." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar os emojis." });
  }
});

/* CENTRAL GLOBAL DE GIFS — exclusivo do Owner Panel */
router.get("/owner/gifs", requireGlobalOwner, async (req, res) => {
  try {
    const global = storage.getData().global;
    if (!Array.isArray(global.gifCategories)) global.gifCategories = [];
    const defaults = ["abraco", "soco", "carinho", "danca", "comemorar", "chorar", "rir"];
    let changed = false;
    for (const key of defaults) {
      if (!global.gifCategories.some(category => String(category?.key || "").toLowerCase() === key)) {
        global.gifCategories.push({ key, name: key.charAt(0).toUpperCase() + key.slice(1), items: [] });
        changed = true;
      }
    }
    if (global.settings?.interactionCategories) {
      delete global.settings.interactionCategories;
      changed = true;
    }
    if (changed) await storage.save();
    return res.json({ success: true, categories: sanitizeValue(global.gifCategories) });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Não foi possível carregar a Central de GIFs." });
  }
});

router.put("/owner/gifs", requireGlobalOwner, async (req, res) => {
  try {
    const categories = req.body?.categories;
    if (!Array.isArray(categories) || categories.length > 50) {
      throw new Error("Envie até 50 categorias válidas.");
    }
    const seen = new Set();
    const clean = categories.map((category, index) => {
      const name = String(category?.name || "").trim().slice(0, 40);
      const key = String(category?.key || "").trim().toLowerCase();
      if (!name || !/^[a-z0-9_-]{2,40}$/.test(key) || seen.has(key)) {
        throw new Error("Cada categoria precisa ter nome e identificador único válido.");
      }
      seen.add(key);
      const items = Array.isArray(category.items) ? category.items : [];
      if (items.length > 50) throw new Error("Cada categoria aceita até 50 GIFs.");
      const itemIds = new Set();
      const cleanItems = items.map(item => {
        const id = String(item?.id || "").trim().slice(0, 64);
        const label = String(item?.label || "").trim().slice(0, 60);
        const rawUrl = String(item?.url || "").trim();
        let parsed;
        try { parsed = new URL(rawUrl); } catch { throw new Error("Um dos links de GIF é inválido."); }
        if (!id || itemIds.has(id) || !label || parsed.protocol !== "https:" || parsed.username || parsed.password) {
          throw new Error("Cada GIF precisa de nome, ID único e link HTTPS válido.");
        }
        itemIds.add(id);
        return { id, label, url: parsed.toString() };
      });
      return { key, name, items: cleanItems };
    });
    storage.getData().global.gifCategories = clean;
    await storage.save();
    return res.json({ success: true, categories: sanitizeValue(clean) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar os GIFs." });
  }
});

router.get("/owner/streaming", requireGlobalOwner, (req, res) => {
  const saved = storage.getData().global.settings?.streaming || {};
  const savedUrl = String(saved.url || "https://www.twitch.tv/discord");
  const validUrl = config.isValidStreamingUrl(savedUrl);
  return res.json({ success: true, streaming: {
    enabled: saved.enabled !== false && validUrl,
    url: validUrl ? savedUrl : "https://www.twitch.tv/discord",
    interval: Math.max(15, Math.min(300, Number(saved.interval) || 30))
  }});
});

router.put("/owner/streaming", requireGlobalOwner, async (req, res) => {
  try {
    const input = req.body?.streaming;
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Configuração inválida.");
    const enabled = input.enabled !== false;
    const url = String(input.url || "https://www.twitch.tv/discord").trim();
    const interval = Number(input.interval);
    if (enabled && !config.isValidStreamingUrl(url)) throw new Error("Informe um link HTTPS válido do YouTube ou Twitch.");
    if (!Number.isInteger(interval) || interval < 15 || interval > 300) throw new Error("O intervalo deve ficar entre 15 e 300 segundos.");
    storage.getData().global.settings.streaming = { enabled, url, interval };
    config.CONFIG.streaming = { enabled, url, interval: interval * 1000 };
    const client = getDiscordClient(req);
    if (client?.user) {
      const activity = { name: "ZYPhor • Gojo", type: enabled ? 1 : 0 };
      if (enabled) activity.url = url;
      client.user.setPresence({ status: "online", activities: [activity] });
    }
    await storage.save();
    if (client) client.emit("gojoStreamingUpdated");
    return res.json({ success: true, streaming: { enabled, url, interval }, message: "Streaming salvo e aplicado ao perfil do Gojo." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar o streaming." });
  }
});

router.get("/owner/logs-automation", requireGlobalOwner, (req, res) => {
  const owner = require("./owner");
  return res.json({ automaticLogSetup: owner.getGlobalSetting("automaticLogSetup", false) === true });
});

router.put("/owner/logs-automation", requireGlobalOwner, async (req, res) => {
  try {
    const enabled = req.body?.automaticLogSetup;
    if (typeof enabled !== "boolean") throw new Error("Informe se a criação automática deve ficar ativada ou desativada.");
    const owner = require("./owner");
    await owner.setGlobalSetting(req.discordUserId, "automaticLogSetup", enabled);
    return res.json({
      success: true,
      automaticLogSetup: enabled,
      message: enabled
        ? "Criação automática ativada somente para servidores que o Gojo entrar daqui em diante. Nenhum servidor atual será alterado em massa."
        : "Criação automática desativada. Os logs existentes e as configurações individuais foram preservados."
    });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar a configuração." });
  }
});

/* ACESSOS DIRETOS POR DISCORD — sem Keys para concessões feitas pelo Owner */
router.get("/owner/entitlement-plans", requireGlobalOwner, (req, res) => {
  return res.json({ success: true, plans: sanitizeValue(licenses.getPlans()) });
});

router.post("/owner/entitlement-plans", requireGlobalOwner, async (req, res) => {
  try {
    const plan = await licenses.createPlan({ ...req.body, createdBy: req.discordUserId });
    return res.status(201).json({ success: true, plan, plans: sanitizeValue(licenses.getPlans()) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível criar o plano de acesso." }); }
});

router.put("/owner/entitlement-plans/:planId", requireGlobalOwner, async (req, res) => {
  try {
    const plan = await licenses.updatePlan(req.params.planId, req.body || {});
    return res.json({ success: true, plan, plans: sanitizeValue(licenses.getPlans()) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível editar o plano de acesso." }); }
});

router.delete("/owner/entitlement-plans/:planId", requireGlobalOwner, async (req, res) => {
  try {
    await licenses.deletePlan(req.params.planId);
    return res.json({ success: true, plans: sanitizeValue(licenses.getPlans()) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível excluir o plano de acesso." }); }
});

router.get("/owner/users/:userId/entitlements", requireGlobalOwner, (req, res) => {
  try {
    const userId = String(req.params.userId || "");
    if (!/^\d{17,20}$/.test(userId)) throw new Error("ID Discord inválido.");
    return res.json({ success: true, userId, grants: sanitizeValue(licenses.getUserLicenses(userId)), entitlements: sanitizeValue(licenses.getUserEntitlements(userId)) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar os acessos." }); }
});

router.post("/owner/users/:userId/plans", requireGlobalOwner, async (req, res) => {
  try {
    const userId = String(req.params.userId || "");
    if (!/^\d{17,20}$/.test(userId)) throw new Error("ID Discord inválido.");
    const grant = await licenses.grantPlan(userId, req.body?.planId, { days: req.body?.days, permanent: req.body?.permanent === true, features: req.body?.features, note: req.body?.note, createdBy: req.discordUserId });
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: "user_plan_granted", planId: grant.planId, actorId: req.discordUserId, userId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.status(201).json({ success: true, grant, grants: sanitizeValue(licenses.getUserLicenses(userId)) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível conceder o acesso." }); }
});

router.post("/owner/users/:userId/plans/:grantId/renew", requireGlobalOwner, async (req, res) => {
  try {
    const userId = String(req.params.userId || "");
    if (!/^\d{17,20}$/.test(userId)) throw new Error("ID Discord inválido.");
    const grant = await licenses.renewUserPlan(userId, req.params.grantId, { days: req.body?.days, permanent: req.body?.permanent === true, renewedBy: req.discordUserId });
    return res.json({ success: true, grant, grants: sanitizeValue(licenses.getUserLicenses(userId)) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível renovar o acesso." }); }
});

router.delete("/owner/users/:userId/plans/:grantId", requireGlobalOwner, async (req, res) => {
  try {
    const userId = String(req.params.userId || "");
    if (!/^\d{17,20}$/.test(userId)) throw new Error("ID Discord inválido.");
    await licenses.revokeUserPlan(userId, req.params.grantId, String(req.body?.reason || "Revogado pelo Owner Panel."));
    return res.json({ success: true, grants: sanitizeValue(licenses.getUserLicenses(userId)) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível revogar o acesso." }); }
});

router.get("/owner/coupons", requireGlobalOwner, (req, res) => {
  const global = storage.getData().global;
  global.coupons = global.coupons && typeof global.coupons === "object" ? global.coupons : {};
  return res.json({ success: true, coupons: sanitizeValue(Object.values(global.coupons).sort((a,b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))) });
});

router.post("/owner/coupons", requireGlobalOwner, async (req, res) => {
  try {
    const code = String(req.body?.code || "").trim().toUpperCase();
    const type = String(req.body?.type || "percent");
    const value = Number(req.body?.value);
    const maxUses = req.body?.maxUses === "" || req.body?.maxUses == null ? null : Number(req.body.maxUses);
    const expiresAt = req.body?.expiresAt ? new Date(req.body.expiresAt).toISOString() : null;
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw new Error("O código deve ter de 3 a 24 caracteres.");
    if (!["percent", "fixed"].includes(type)) throw new Error("Tipo de desconto inválido.");
    if (!Number.isFinite(value) || value <= 0 || (type === "percent" && value > 90) || (type === "fixed" && value > 100000)) throw new Error("Valor de desconto inválido.");
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000000)) throw new Error("Limite de usos inválido.");
    const global = storage.getData().global;
    global.coupons = global.coupons && typeof global.coupons === "object" ? global.coupons : {};
    if (global.coupons[code]) throw new Error("Esse cupom já existe.");
    const coupon = { code, type, value, maxUses, uses: 0, expiresAt, active: true, createdAt: Date.now(), updatedAt: Date.now() };
    global.coupons[code] = coupon;
    global.ownerPlanAudit = Array.isArray(global.ownerPlanAudit) ? global.ownerPlanAudit : [];
    global.ownerPlanAudit.unshift({ action: "coupon_create", planId: code, actorId: req.discordUserId, at: Date.now() });
    global.ownerPlanAudit = global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.status(201).json({ success: true, coupon, coupons: sanitizeValue(Object.values(global.coupons)) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível criar o cupom." }); }
});

router.patch("/owner/coupons/:code", requireGlobalOwner, async (req, res) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const coupon = storage.getData().global.coupons?.[code];
    if (!coupon) throw new Error("Cupom não encontrado.");
    if (typeof req.body?.active !== "boolean") throw new Error("Informe o novo estado do cupom.");
    coupon.active = req.body.active;
    coupon.updatedAt = Date.now();
    const global = storage.getData().global;
    global.ownerPlanAudit = Array.isArray(global.ownerPlanAudit) ? global.ownerPlanAudit : [];
    global.ownerPlanAudit.unshift({ action: req.body.active ? "coupon_activate" : "coupon_deactivate", planId: code, actorId: req.discordUserId, at: Date.now() });
    global.ownerPlanAudit = global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, coupon });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível atualizar o cupom." }); }
});

router.delete("/owner/coupons/:code", requireGlobalOwner, async (req, res) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const global = storage.getData().global;
    if (!global.coupons?.[code]) throw new Error("Cupom não encontrado.");
    delete global.coupons[code];
    global.ownerPlanAudit = Array.isArray(global.ownerPlanAudit) ? global.ownerPlanAudit : [];
    global.ownerPlanAudit.unshift({ action: "coupon_delete", planId: code, actorId: req.discordUserId, at: Date.now() });
    global.ownerPlanAudit = global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, coupons: sanitizeValue(Object.values(global.coupons)) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível excluir o cupom." }); }
});

router.get("/owner/audit", requireGlobalOwner, (req, res) => {
  const data = storage.getData();
  const global = data.global || {};
  const plansAudit = Array.isArray(global.ownerPlanAudit) ? global.ownerPlanAudit : [];
  const actions = Array.isArray(global.logs) ? global.logs : [];
  const licenseHistory = Array.isArray(data.licenseHistory) ? data.licenseHistory : [];
  const subscriptionHistory = Array.isArray(data.subscriptionHistory) ? data.subscriptionHistory : [];
  const entries = [
    ...plansAudit,
    ...actions.map(item => ({ ...item, action: item.action || "owner_action", at: item.timestamp })),
    ...licenseHistory.map(item => ({ ...item, at: item.timestamp || item.createdAt, actorId: item.createdBy || item.renewedBy || null })),
    ...subscriptionHistory.map(item => ({ ...item, at: item.createdAt, actorId: item.updatedBy || item.cancelledBy || null }))
  ].sort((a,b) => Number(b.at || 0) - Number(a.at || 0)).slice(0, 500);
  return res.json({ success: true, entries: sanitizeValue(entries) });
});

router.get("/owner/status", requireGlobalOwner, (req, res) => {
  res.json({
    success: true,
    owner: true,
    botReady: Boolean(getDiscordClient(req)?.isReady())
  });
});

router.get("/owner/plans", requireGlobalOwner, (req, res) => {
  try {
    const data = storage.getData();
    const serversById = new Map();
    const client = getDiscordClient(req);

    for (const [guildId, server] of Object.entries(data.servers || {})) {
      const plan = plans.getServerPlan(guildId);
      const guild = client?.guilds?.cache?.get(guildId) || null;
      serversById.set(guildId, {
        guildId,
        plan: plan.id,
        status: plan.status,
        expiresAt: plan.expiresAt || null,
        serverName: guild?.name || server.name || guildId
      });
    }

    // Inclui também servidores em que o Gojo está, mesmo que ainda não tenham configuração salva.
    for (const guild of client?.guilds?.cache?.values?.() || []) {
      if (serversById.has(guild.id)) continue;
      const plan = plans.getServerPlan(guild.id);
      serversById.set(guild.id, {
        guildId: guild.id,
        plan: plan.id,
        status: plan.status,
        expiresAt: plan.expiresAt || null,
        serverName: guild.name
      });
    }
    const servers = [...serversById.values()].sort((x, y) => x.serverName.localeCompare(y.serverName, "pt-BR"));

    res.json({
      success: true,
      plans: plans.listPlans(),
      servers
    });
  } catch (error) {
    console.error("[OWNER PLANS]", error);
    res.status(500).json({
      success: false,
      error: "Não foi possível carregar os planos."
    });
  }
});

router.post("/owner/plans/definitions", requireGlobalOwner, async (req, res) => {
  try {
    const definition = req.body?.plan || {};
    const plan = await plans.createCustomPlan(definition.id, definition);
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: "create", planId: plan.id, actorId: req.discordUserId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, plan, plans: plans.listPlans(true) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível criar o plano." }); }
});

router.put("/owner/plans/definitions/:planId", requireGlobalOwner, async (req, res) => {
  try {
    const planId = String(req.params.planId || "").toLowerCase();
    if (["free", "vip"].includes(planId)) throw new Error("Os planos padrão são protegidos contra edição estrutural.");
    const plan = await plans.updateCustomPlan(planId, req.body?.plan || {});
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: "update", planId, actorId: req.discordUserId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, plan, plans: plans.listPlans(true) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível editar o plano." }); }
});

router.patch("/owner/plans/definitions/:planId/status", requireGlobalOwner, async (req, res) => {
  try {
    if (typeof req.body?.active !== "boolean") throw new Error("Informe o status do plano.");
    const plan = await plans.setPlanStatus(req.params.planId, req.body.active);
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: req.body.active ? "activate" : "deactivate", planId: plan.id, actorId: req.discordUserId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, plan, plans: plans.listPlans(true) });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível alterar o status." }); }
});

router.delete("/owner/plans/definitions/:planId", requireGlobalOwner, async (req, res) => {
  try {
    const planId = String(req.params.planId || "").toLowerCase();
    await plans.deleteCustomPlan(planId);
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: "delete", planId, actorId: req.discordUserId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, plans: plans.listPlans(true), message: "Plano removido; servidores vinculados voltaram ao Free." });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível remover o plano." }); }
});

router.post("/owner/plans/:guildId", requireGlobalOwner, async (req, res) => {
  try {
    const guildId = String(req.params.guildId || "");

    if (!/^\d{17,20}$/.test(guildId)) {
      return res.status(400).json({
        success: false,
        error: "ID do servidor inválido."
      });
    }

    const planId = String(req.body?.planId || "").toLowerCase();

    const definition = plans.getPlanDefinition(planId);
    if (!definition || definition.active === false) throw new Error("Escolha um plano ativo.");
    const rawDays = req.body?.days;
    const days = planId === "free" ? null : planId === "vip"
      ? Number(rawDays || 30)
      : rawDays === null || Number(rawDays) === 0 || (rawDays === undefined && definition.durationDays == null)
        ? null
        : Number(rawDays || definition.durationDays);
    if (planId === "vip" && ![30, 365].includes(days)) throw new Error("O VIP deve ter duração de 30 ou 365 dias.");
    if (planId !== "free" && planId !== "vip" && days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) throw new Error("A duração deve ser de 1 a 3650 dias.");

    const result = await plans.setServerPlan(guildId, planId, {
      days,
      source: "owner_panel",
      updatedBy: req.discordUserId
    });
    const global = storage.getData().global;
    global.ownerPlanAudit = Array.isArray(global.ownerPlanAudit) ? global.ownerPlanAudit : [];
    global.ownerPlanAudit.unshift({ action: "server_plan_assign", planId, guildId, actorId: req.discordUserId, at: Date.now() });
    global.ownerPlanAudit = global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    res.json({ success: true, plan: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: error.message || "Não foi possível alterar o plano."
    });
  }
});

router.post("/owner/plans/:guildId/renew", requireGlobalOwner, async (req, res) => {
  try {
    const guildId = String(req.params.guildId || "");
    if (!/^\d{17,20}$/.test(guildId)) throw new Error("ID do servidor inválido.");
    const result = await plans.renewServerPlan(guildId, { days: req.body?.days, updatedBy: req.discordUserId });
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: "renew", guildId, actorId: req.discordUserId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    return res.json({ success: true, plan: result });
  } catch (error) { return res.status(400).json({ success: false, error: error.message || "Não foi possível renovar o plano." }); }
});

router.delete("/owner/plans/:guildId", requireGlobalOwner, async (req, res) => {
  try {
    const guildId = String(req.params.guildId || "");

    if (!/^\d{17,20}$/.test(guildId)) {
      return res.status(400).json({
        success: false,
        error: "ID do servidor inválido."
      });
    }

    const result = await plans.removeServerPlan(guildId, {
      source: "owner_panel",
      updatedBy: req.discordUserId
    });
    const data = storage.getData();
    data.global.ownerPlanAudit = Array.isArray(data.global.ownerPlanAudit) ? data.global.ownerPlanAudit : [];
    data.global.ownerPlanAudit.unshift({ action: "server_plan_remove", guildId, actorId: req.discordUserId, at: Date.now() });
    data.global.ownerPlanAudit = data.global.ownerPlanAudit.slice(0, 500);
    await storage.save();
    res.json({ success: true, plan: result });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: error.message || "Não foi possível remover o VIP."
    });
  }
});

router.get("/owner/sales", requireGlobalOwner, (req, res) => {
  try {
    const data = storage.getData();
    const orders = Object.values(data.orders || {})
      .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
    const paid = orders.filter(order => order.paymentStatus === "paid" && order.status !== "refunded");
    const revenueCents = paid.reduce((total, order) => total + Number(order.totalCents || Math.round(Number(order.amount || 0) * 100)), 0);
    const refundedCents = orders.filter(order => order.paymentStatus === "refunded" || order.status === "refunded").reduce((total, order) => total + Number(order.totalCents || 0), 0);
    const hasFeeData = paid.length > 0 && paid.every(order => Number.isFinite(Number(order.providerFeeCents ?? order.feeCents ?? order.feesCents)));
    const feeCents = hasFeeData ? paid.reduce((total, order) => total + Number(order.providerFeeCents ?? order.feeCents ?? order.feesCents), 0) : null;
    res.json({
      success: true,
      sales: orders,
      revenue: revenueCents / 100,
      finance: { grossCents: revenueCents, refundedCents, feeCents, netCents: hasFeeData ? revenueCents - feeCents : null, feesKnown: hasFeeData, totalOrders: orders.length, paidOrders: paid.length, pendingOrders: orders.filter(order => order.paymentStatus === "pending").length }
    });
  } catch (error) {
    console.error("[OWNER SALES]", error);
    res.status(500).json({
      success: false,
      error: "Não foi possível carregar as vendas."
    });
  }
});


/* SORTEIOS — gerenciamento pelo ZYPhor Dashboard */
router.get("/servers/:guildId/giveaways", requireGuildAccess, verifyGuildMembership, (req, res) => {
  try {
    const config = giveaways.getConfig(req.guildId);
    const active = Object.values(config.active || {}).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    const history = Object.values(config.history || {}).sort((a, b) => Number(b.endedAt || b.createdAt || 0) - Number(a.endedAt || a.createdAt || 0)).slice(0, 100);
    const channels = [...req.guild.channels.cache.values()]
      .filter(channel => channel.type === 0 || channel.type === 5)
      .map(channel => ({ id: channel.id, name: channel.name, type: channel.type }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    return res.json({ success: true, active: sanitizeValue(active), history: sanitizeValue(history), channels });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message || "Não foi possível carregar os sorteios." });
  }
});

router.post("/servers/:guildId/giveaways", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    const channelId = String(body.channelId || "");
    if (!/^\d{17,20}$/.test(channelId)) throw new Error("Selecione um canal válido para publicar o sorteio.");
    const channel = await req.guild.channels.fetch(channelId).catch(() => null);
    if (!channel || ![0, 5].includes(channel.type) || channel.isThread?.()) throw new Error("O canal selecionado não aceita publicação de sorteios.");
    const botMember = req.guild.members.me || await req.guild.members.fetchMe();
    const perms = channel.permissionsFor(botMember);
    if (!perms?.has(["ViewChannel", "SendMessages"])) throw new Error("O Gojo precisa de Ver Canal e Enviar Mensagens no canal escolhido.");
    const giveaway = await giveaways.publishGiveaway(req.guild, channelId, {
      title: body.title,
      description: body.description,
      prize: body.prize,
      image: body.image,
      winnerCount: body.winnerCount,
      duration: body.duration,
      hostId: req.discordUserId
    });
    return res.status(201).json({ success: true, giveaway: sanitizeValue(giveaway) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível publicar o sorteio." });
  }
});

router.post("/servers/:guildId/giveaways/:giveawayId/end", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const id = String(req.params.giveawayId || "");
    const result = await giveaways.endGiveaway(req.guild, id);
    if (!result) throw new Error("Sorteio não encontrado ou já encerrado.");
    return res.json({ success: true, giveaway: sanitizeValue(result) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível encerrar o sorteio." });
  }
});

router.post("/servers/:guildId/giveaways/:giveawayId/reroll", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const id = String(req.params.giveawayId || "");
    const winners = await giveaways.rerollGiveaway(req.guild, id);
    return res.json({ success: true, winners });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível sortear novos ganhadores." });
  }
});

/* ECONOMIA ZCOINS — CONFIGURAÇÃO REAL COMPARTILHADA COM O BOT */
/* CONFIGURAÇÃO DE RANKINGS */
router.get("/servers/:guildId/rankings", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const [channelsResult, rolesResult] = await Promise.all([
      req.guild.channels.fetch().catch(() => req.guild.channels.cache),
      req.guild.roles.fetch().catch(() => req.guild.roles.cache)
    ]);
    const channels = [...channelsResult.values()]
      .filter(channel => channel && channel.type === 0 && channel.viewable !== false)
      .map(channel => ({ id: channel.id, name: channel.name }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    const roles = [...rolesResult.values()]
      .filter(role => role && role.id !== req.guild.id && !role.managed)
      .map(role => ({ id: role.id, name: role.name }))
      .sort((a, b) => a.position === b.position ? a.name.localeCompare(b.name, "pt-BR") : b.position - a.position);
    return res.json({
      success: true,
      rankings: sanitizeValue(progression.getRankConfig(req.guildId)),
      channels,
      roles
    });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar os rankings." });
  }
});
router.put("/servers/:guildId/rankings", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    const changes = {};
    const allowedPeriods = ["never", "daily", "weekly", "monthly"];
    for (const kind of ["economy", "messages", "calls"]) {
      if (body[kind] === undefined) continue;
      const item = body[kind];
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Configuração de ranking inválida.");
      const next = {};
      if (item.enabled !== undefined) {
        if (typeof item.enabled !== "boolean") throw new Error("Ativação inválida.");
        next.enabled = item.enabled;
      }
      if (item.channelId !== undefined) {
        const channel = item.channelId ? req.guild.channels.cache.get(item.channelId) : null;
        if (item.channelId && (!channel || channel.type !== 0)) throw new Error("Selecione um canal de texto válido.");
        next.channelId = item.channelId || null;
      }
      if (item.resetPeriod !== undefined) {
        if (!allowedPeriods.includes(item.resetPeriod)) throw new Error("Período de reset inválido.");
        next.resetPeriod = item.resetPeriod;
      }
      if (item.leaderboardLimit !== undefined) {
        const limit = Number(item.leaderboardLimit);
        if (!Number.isInteger(limit) || limit < 3 || limit > 100) throw new Error("Cada ranking deve exibir entre 3 e 100 posições.");
        next.leaderboardLimit = limit;
      }
      if (item.format !== undefined) {
        if (!["embed", "components", "photo"].includes(item.format)) throw new Error("Formato de ranking inválido.");
        next.format = item.format;
      }
      if (item.photoStyle !== undefined) {
        if (!["dark", "gradient", "minimal"].includes(item.photoStyle)) throw new Error("Modelo visual inválido.");
        next.photoStyle = item.photoStyle;
      }
      for (const key of ["photoBackground", "photoAccent"]) {
        if (item[key] !== undefined) {
          if (typeof item[key] !== "string" || !/^#[0-9a-fA-F]{6}$/.test(item[key])) throw new Error("Cor hexadecimal inválida.");
          next[key] = item[key];
        }
      }
      for (const key of ["showAvatars", "showBadges", "showValues"]) {
        if (item[key] !== undefined) {
          if (typeof item[key] !== "boolean") throw new Error("Opção visual inválida.");
          next[key] = item[key];
        }
      }
      for (const key of ["firstRoleId", "secondRoleId", "thirdRoleId"]) {
        if (item[key] !== undefined) {
          const roleId = item[key] || null;
          if (roleId && (!req.guild.roles.cache.has(roleId) || req.guild.roles.cache.get(roleId).managed || roleId === req.guild.id)) throw new Error("Selecione um cargo válido para o pódio.");
          next[key] = roleId;
        }
      }
      const currentCategory = progression.getRankConfig(req.guildId)[kind];
      const podiumIds = ["firstRoleId", "secondRoleId", "thirdRoleId"].map(key => next[key] !== undefined ? next[key] : currentCategory[key]).filter(Boolean);
      if (new Set(podiumIds).size !== podiumIds.length) throw new Error("Use um cargo diferente para cada posição do pódio.");
      changes[kind] = next;
    }
    const current = progression.getRankConfig(req.guildId);
    for (const kind of ["economy", "messages", "calls"]) current[kind] = { ...current[kind], ...(changes[kind] || {}) };
    const saved = await progression.updateRankConfig(req.guildId, current);
    return res.json({ success: true, rankings: sanitizeValue(saved), message: "Configurações dos três rankings salvas no Gojo." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar os rankings." });
  }
});

router.post("/servers/:guildId/rankings/:kind/publish", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const kind = String(req.params.kind || "");
    if (!["economy", "messages", "calls"].includes(kind)) throw new Error("Tipo de ranking inválido.");
    const settings = progression.getRankConfig(req.guildId)[kind];
    if (!settings?.channelId) throw new Error("Escolha e salve o canal deste ranking antes de publicar.");
    const channel = await req.guild.channels.fetch(settings.channelId).catch(() => null);
    if (!channel || channel.type !== 0 || typeof channel.send !== "function") throw new Error("O canal configurado não está disponível.");
    const { EmbedBuilder, PermissionFlagsBits, AttachmentBuilder } = require("discord.js");
    const botMember = req.guild.members.me || await req.guild.members.fetchMe();
    const channelPermissions = channel.permissionsFor(botMember);
    if (!channelPermissions?.has(PermissionFlagsBits.SendMessages)) {
      throw new Error("O Gojo precisa da permissão Enviar mensagens no canal do ranking.");
    }
    let rows = [];
    let rankedUsers = [];
    let title = "";
    await progression.applyRankResets(req.guildId);
    if (kind === "economy") {
      rankedUsers = progression.getEconomyRankLeaderboard(req.guildId, settings.leaderboardLimit || 10);
      rows = rankedUsers.map((item, i) => `**${i + 1}.** <@${item.userId}> — **${Math.max(0, Number(item.balance)).toLocaleString("pt-BR")} ZCoins no período**`);
      title = "Ranking de ZCoins";
    } else if (kind === "messages") {
      rankedUsers = progression.getMessageLeaderboard(req.guildId, settings.leaderboardLimit || 10);
      rows = rankedUsers.map((item, i) => `**${i + 1}.** <@${item.userId}> — **${Number(item.messages).toLocaleString("pt-BR")} mensagens** · ${Number(item.totalXp).toLocaleString("pt-BR")} XP total`);
      title = "Ranking de mensagens e XP";
    } else {
      rankedUsers = progression.getCallLeaderboard(req.guildId, settings.leaderboardLimit || 10);
      rows = rankedUsers.map((item, i) => {
        const minutes = Math.floor(Number(item.totalMs || 0) / 60000);
        return `**${i + 1}.** <@${item.userId}> — **${Math.floor(minutes / 60)}h ${minutes % 60}min**`;
      });
      title = "Ranking de chamadas";
    }
    let description = "";
    for (const row of rows) {
      const next = description ? description + "\n" + row : row;
      if (next.length > 3900) break;
      description = next;
    }
    if (description.length < rows.join("\n").length) {
      description += "\n\n*Lista limitada pelo tamanho máximo de mensagem do Discord.*";
    }
    const format = settings.format || "embed";
    let message;
    if (format === "components") {
      const components = [{ type: 10, content: "## " + title + String.fromCharCode(10) + req.guild.name }, { type: 14, divider: true, spacing: 1 }];
      components.push({ type: 10, content: description || "Ainda não há participantes registrados." });
      message = await channel.send({ flags: 1 << 15, components: [{ type: 17, components }], allowedMentions: { parse: [] } });
    } else if (format === "photo") {
      const { createRankingImage } = require("./ranking-image");
      const image = await createRankingImage(req.guild, kind, title, rankedUsers, settings);
      const attachment = new AttachmentBuilder(image, { name: "ranking-" + kind + ".png" });
      message = await channel.send({ files: [attachment], allowedMentions: { parse: [] } });
    } else {
      if (!channelPermissions.has(PermissionFlagsBits.EmbedLinks)) throw new Error("O Gojo precisa da permissão Incorporar links.");
      const embed = new EmbedBuilder().setColor(0x8296A5).setTitle(title).setDescription(description || "Ainda não há participantes registrados.").setFooter({ text: req.guild.name + " - ZYPhor Gojo" }).setTimestamp();
      message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    }

    // O painel continua publicado mesmo se a hierarquia de cargos impedir atualizar o pódio.
    const podiumWarnings = [];
    const podiumRoles = [settings.firstRoleId, settings.secondRoleId, settings.thirdRoleId].filter(Boolean);
    if (podiumRoles.length) {
      try {
        if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
          throw new Error("O Gojo precisa da permissão Gerenciar Cargos para atualizar o pódio.");
        }
        await req.guild.members.fetch();
        const assignments = [
          { roleId: settings.firstRoleId, userId: rankedUsers[0]?.userId },
          { roleId: settings.secondRoleId, userId: rankedUsers[1]?.userId },
          { roleId: settings.thirdRoleId, userId: rankedUsers[2]?.userId }
        ].filter(item => item.roleId);
        for (const item of assignments) {
          const role = await req.guild.roles.fetch(item.roleId).catch(() => null);
          if (!role || role.managed || role.position >= botMember.roles.highest.position) {
            podiumWarnings.push("Um cargo do pódio não existe ou está acima do cargo do Gojo.");
            continue;
          }
          for (const member of req.guild.members.cache.values()) {
            if (member.roles.cache.has(role.id) && member.id !== item.userId) {
              await member.roles.remove(role, "Atualização do pódio de ranking").catch(error => podiumWarnings.push("Não foi possível remover um cargo antigo: " + String(error.message || "permissão insuficiente")));
            }
          }
          if (item.userId) {
            const winner = await req.guild.members.fetch(item.userId).catch(() => null);
            if (winner && !winner.roles.cache.has(role.id)) {
              await winner.roles.add(role, "Pódio do ranking " + kind).catch(error => podiumWarnings.push("Não foi possível atribuir um cargo do pódio: " + String(error.message || "permissão insuficiente")));
            }
          }
        }
      } catch (roleError) {
        podiumWarnings.push(String(roleError.message || "Não foi possível atualizar os cargos do pódio."));
      }
    }
    return res.json({
      success: true,
      channelId: channel.id,
      messageId: message.id,
      message: podiumWarnings.length
        ? "Ranking publicado em #" + channel.name + ". Atenção: " + [...new Set(podiumWarnings)].join(" ")
        : "Ranking publicado em #" + channel.name + " e pódio atualizado."
    });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível publicar o ranking." });
  }
});

router.get("/servers/:guildId/economy", requireGuildAccess, verifyGuildMembership, (req, res) => {
  try {
    const status = economy.getEconomyStatus(req.guildId);
    return res.json({ success: true, economy: sanitizeValue(status), leaderboard: economy.getLeaderboard(req.guildId, 10) });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message || "Não foi possível carregar a economia." });
  }
});

router.put("/servers/:guildId/economy", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Configuração inválida.");
    const allowed = ["enabled", "transferEnabled", "currencyName", "dailyAmount", "startingBalance", "maxBalance"];
    for (const key of Object.keys(body)) {
      if (!allowed.includes(key)) throw new Error("Campo de economia não permitido: " + key);
    }
    if (!Object.keys(body).length) throw new Error("Nenhuma alteração enviada.");
    const saved = await economy.configureEconomy(req.guildId, body);
    return res.json({ success: true, economy: sanitizeValue(economy.getEconomyStatus(req.guildId)), message: "Economia salva e sincronizada com o Gojo." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar a economia." });
  }
});

/* CENTRAL DE RELATÓRIOS */
router.get("/servers/:guildId/reports", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    await Promise.all([req.guild.channels.fetch().catch(() => null), req.guild.roles.fetch().catch(() => null)]);
    const config = reports.getConfig(req.guildId);
    return res.json({
      success: true,
      reports: sanitizeValue(config),
      channels: [...req.guild.channels.cache.values()].filter(channel => channel.type === 0 || channel.type === 5).map(channel => ({ id: channel.id, name: channel.name })),
      roles: [...req.guild.roles.cache.values()].filter(role => role.id !== req.guild.id && !role.managed).map(role => ({ id: role.id, name: role.name }))
    });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível carregar os relatórios." });
  }
});
router.put("/servers/:guildId/reports", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const body = req.body || {};
    for (const [field, message] of [["channelId", "Selecione um canal de texto válido para receber os relatórios."], ["panelChannelId", "Selecione um canal de texto válido para publicar o painel."]]) {
      if (body[field] !== undefined && body[field] !== null && body[field] !== "") {
        const channel = await req.guild.channels.fetch(String(body[field])).catch(() => null);
        if (!channel?.isTextBased?.() || channel.isThread?.()) throw new Error(message);
      }
    }
    if (body.templates !== undefined) {
      if (!Array.isArray(body.templates)) throw new Error("Lista de modelos inválida.");
      for (const template of body.templates) {
        if (Array.isArray(template.submitRoleIds)) {
          if (template.submitRoleIds.length > 20 || template.submitRoleIds.some(id => !req.guild.roles.cache.has(String(id)) || String(id) === req.guild.id)) {
            throw new Error("Um dos cargos de preenchimento não pertence a este servidor.");
          }
        }
      }
    }
    const saved = await reports.saveConfig(req.guildId, body);
    return res.json({ success: true, reports: sanitizeValue(saved), message: "Central de Relatórios salva." });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível salvar a Central de Relatórios." });
  }
});
router.post("/servers/:guildId/reports/publish", requireGuildAccess, verifyGuildMembership, async (req, res) => {
  try {
    const channelId = String(req.body?.channelId || "");
    if (!/^\d{17,20}$/.test(channelId)) throw new Error("Selecione o canal onde o painel será publicado.");
    const message = await reports.publishPanel(req.guild, channelId);
    return res.json({ success: true, messageId: message.id, channelId: message.channelId });
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || "Não foi possível publicar o painel." });
  }
});

/* INICIALIZAÇÃO DA API */

async function startApiServer(client, options = {}) {
  if (!client) throw new Error("Cliente Discord não informado.");

  const port = Number(options.port);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Porta da API inválida.");
  }

  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.locals.discordClient = client;

  app.post(
    "/api/webhooks/a4therpay",
    express.raw({ type: "application/json", limit: 100000 }),
    async (req, res) => {
      try {
        await payments.handleWebhookRequest(req, res, client);
      } catch (error) {
        console.error("[A4THERPAY WEBHOOK]", error);

        if (!res.headersSent) {
          res.status(500).json({
            success: false,
            error: "Erro interno ao processar webhook."
          });
        }
      }
    }
  );

  app.use(express.json({
    limit: MAX_BODY_SIZE,
    strict: true
  }));

  app.use("/api", router);

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error instanceof SyntaxError && error.status === 400) {
      return res.status(400).json({
        success: false,
        error: "JSON da requisição inválido."
      });
    }

    if (error.type === "entity.too.large") {
      return res.status(413).json({
        success: false,
        error: "Requisição muito grande."
      });
    }

    console.error("[ZYPhor API]", error);
    res.status(500).json({
      success: false,
      error: "Erro interno da API."
    });
  });

  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(port, "0.0.0.0");
    instance.once("listening", () => resolve(instance));
    instance.once("error", reject);
  });

  return {
    app,
    server,
    port: server.address().port
  };
}

module.exports = {
  router,
  startApiServer
};

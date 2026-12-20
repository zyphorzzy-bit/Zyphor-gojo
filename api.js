
"use strict";

const express = require("express");
const crypto = require("crypto");

const storage = require("./storage");
const plans = require("./plans");
const permissions = require("./permissions");
const config = require("./config");

const router = express.Router();

const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 60;
const requestCounts = new Map();

const SUPABASE_URL = String(
  process.env.SUPABASE_URL || ""
).replace(/\/+$/, "");

const SUPABASE_ANON_KEY = String(
  process.env.SUPABASE_ANON_KEY || ""
);

const OWNER_ID = String(config.OWNER_ID || "");

function safeEqual(a, b) {
  const first = Buffer.from(String(a || ""));
  const second = Buffer.from(String(b || ""));

  return (
    first.length === second.length &&
    crypto.timingSafeEqual(first, second)
  );
}

function getBearerToken(req) {
  const header = String(req.headers.authorization || "");

  return header.startsWith("Bearer ")
    ? header.slice(7).trim()
    : "";
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const key = String(req.ip || "unknown");

  let record = requestCounts.get(key);

  if (!record || now - record.startedAt >= WINDOW_MS) {
    record = {
      startedAt: now,
      count: 0
    };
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
      if (now - item.startedAt >= WINDOW_MS) {
        requestCounts.delete(ip);
      }
    }
  }

  next();
}

function getDiscordId(user) {
  const identities = Array.isArray(user?.identities)
    ? user.identities
    : [];

  const identity = identities.find(
    item => item.provider === "discord"
  );

  const candidates = [
    identity?.identity_data?.sub,
    identity?.identity_data?.provider_id,
    user?.user_metadata?.provider_id,
    user?.user_metadata?.sub
  ];

  return candidates
    .map(value => String(value || ""))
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
    const response = await fetch(
      `${SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(10000)
      }
    );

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

function requireOAuthSession(req, res, next) {
  const id = String(
    req.authenticatedUser?.discordUserId || ""
  );

  if (!/^\d{17,20}$/.test(id)) {
    return res.status(401).json({
      success: false,
      error: "Sessão Discord inválida."
    });
  }

  req.discordUserId = id;
  next();
}

function getDiscordClient(req) {
  return req.app.locals.discordClient || null;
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

async function verifyGuildMembership(req, res, next) {
  try {
    const client = getDiscordClient(req);

    if (!client) {
      return res.status(503).json({
        success: false,
        error: "Cliente Discord indisponível."
      });
    }

    const guild = await client.guilds.fetch(req.guildId);

    const member = await guild.members
      .fetch(req.discordUserId)
      .catch(() => null);

    if (
      !member ||
      !permissions.canManageServer(guild, member)
    ) {
      return res.status(403).json({
        success: false,
        error: "Você não tem permissão para configurar este servidor."
      });
    }

    req.guild = guild;
    req.member = member;

    next();
  } catch (error) {
    console.error("[DASHBOARD GUILD]", error);

    return res.status(500).json({
      success: false,
      error: "Não foi possível verificar o servidor."
    });
  }
}

function requireGlobalOwner(req, res, next) {
  if (
    !OWNER_ID ||
    !safeEqual(req.discordUserId, OWNER_ID)
  ) {
    return res.status(403).json({
      success: false,
      error: "Acesso restrito ao proprietário global."
    });
  }

  next();
}

const PRIVATE_KEYS = new Set([
  "apikey",
  "api_key",
  "secret",
  "secrets",
  "webhooksecret",
  "webhook_secret",
  "paymentcredentials",
  "payment_credentials",
  "internaltokens",
  "internal_tokens",
  "token",
  "password",
  "authorization",
  "access_token",
  "refresh_token",
  "privatekey",
  "private_key"
]);

function sanitizeValue(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const result = {};

  for (const [key, item] of Object.entries(value)) {
    if (PRIVATE_KEYS.has(key.toLowerCase())) {
      continue;
    }

    result[key] = sanitizeValue(item);
  }

  return result;
}

function sanitizeServer(server) {
  return sanitizeValue(
    JSON.parse(JSON.stringify(server || {}))
  );
}

function getAllowedSettings(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw new Error("Configurações inválidas.");
  }

  const allowed = [
    "prefix",
    "language",
    "timezone",
    "welcome",
    "tickets",
    "logs",
    "moderation",
    "automod",
    "shop",
    "economy",
    "ai",
    "panels",
    "managerUserId",
    "managerRoleId"
  ];

  const updates = {};

  for (const key of allowed) {
    if (
      Object.prototype.hasOwnProperty.call(body, key)
    ) {
      updates[key] = body[key];
    }
  }

  if (!Object.keys(updates).length) {
    throw new Error(
      "Nenhuma configuração permitida foi enviada."
    );
  }

  if (updates.prefix !== undefined) {
    if (
      typeof updates.prefix !== "string" ||
      !/^[^\s]{1,5}$/.test(updates.prefix)
    ) {
      throw new Error("Prefixo inválido.");
    }
  }

  if (updates.language !== undefined) {
    if (
      typeof updates.language !== "string" ||
      !["pt-BR", "en-US"].includes(updates.language)
    ) {
      throw new Error("Idioma inválido.");
    }
  }

  return updates;
}

router.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "ZYPhor Dashboard API",
    status: "online"
  });
});

router.use(rateLimit);
router.use(authenticate);
router.use(requireOAuthSession);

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
      const member = await guild.members
        .fetch(req.discordUserId)
        .catch(() => null);

      if (
        !member ||
        !permissions.canManageServer(guild, member)
      ) {
        continue;
      }

      results.push({
        id: guild.id,
        name: guild.name,
        icon: guild.iconURL({
          extension: "png",
          size: 128
        }),
        memberCount: guild.memberCount,
        plan: plans.getServerPlan(guild.id).id
      });
    }

    res.json({
      success: true,
      servers: results
    });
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
    const server = storage.getServer(req.guildId);

    res.json({
      success: true,
      server: {
        id: req.guild.id,
        name: req.guild.name,
        icon: req.guild.iconURL({
          extension: "png",
          size: 128
        }),
        memberCount: req.guild.memberCount,
        plan: plans.getServerPlan(req.guildId),
        settings: sanitizeServer(server)
      }
    });
  }
);

router.get(
  "/servers/:guildId/features/:feature",
  requireGuildAccess,
  verifyGuildMembership,
  (req, res) => {
    const feature = String(
      req.params.feature || ""
    ).toLowerCase();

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

router.put(
  "/servers/:guildId/settings",
  requireGuildAccess,
  verifyGuildMembership,
  async (req, res) => {
    try {
      const updates = getAllowedSettings(req.body);
      const server = storage.getServer(req.guildId);

      const managerUserProvided =
        Object.prototype.hasOwnProperty.call(
          updates,
          "managerUserId"
        );

      const managerRoleProvided =
        Object.prototype.hasOwnProperty.call(
          updates,
          "managerRoleId"
        );

      if (managerUserProvided || managerRoleProvided) {
        if (
          !permissions.isGuildOwner(
            req.guild,
            req.discordUserId
          )
        ) {
          return res.status(403).json({
            success: false,
            error: "Somente o dono do servidor pode alterar a posse."
          });
        }

        const currentPermissions =
          server.permissions || {};

        const managerUserId = managerUserProvided
          ? updates.managerUserId
          : currentPermissions.managerUserId;

        const managerRoleId = managerRoleProvided
          ? updates.managerRoleId
          : currentPermissions.managerRoleId;

        if (managerUserId && managerRoleId) {
          return res.status(400).json({
            success: false,
            error: "Escolha um usuário ou um cargo."
          });
        }

        server.permissions = {
          managerUserId: managerUserId
            ? String(managerUserId)
            : null,
          managerRoleId: managerRoleId
            ? String(managerRoleId)
            : null
        };

        delete updates.managerUserId;
        delete updates.managerRoleId;
      }

      server.settings = {
        ...(server.settings || {}),
        ...updates
      };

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

router.get(
  "/owner/status",
  requireGlobalOwner,
  (req, res) => {
    res.json({
      success: true,
      owner: true,
      botReady: Boolean(
        getDiscordClient(req)?.isReady()
      )
    });
  }
);

router.get(
  "/owner/plans",
  requireGlobalOwner,
  (req, res) => {
    try {
      const data = storage.getData();
      const servers = [];

      for (
        const [guildId, server]
        of Object.entries(data.servers || {})
      ) {
        const plan = plans.getServerPlan(guildId);

        servers.push({
          guildId,
          plan: plan.id,
          status: plan.status,
          expiresAt: plan.expiresAt || null,
          serverName: server.name || null
        });
      }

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
  }
);

router.post(
  "/owner/plans/:guildId",
  requireGlobalOwner,
  async (req, res) => {
    try {
      const guildId = String(
        req.params.guildId || ""
      );

      if (!/^\d{17,20}$/.test(guildId)) {
        return res.status(400).json({
          success: false,
          error: "ID do servidor inválido."
        });
      }

      const planId = String(
        req.body?.planId || ""
      ).toLowerCase();

      if (!["free", "vip"].includes(planId)) {
        return res.status(400).json({
          success: false,
          error: "Escolha Free ou VIP."
        });
      }

      const days = planId === "vip"
        ? Number(req.body?.days || 30)
        : null;

      if (
        planId === "vip" &&
        ![30, 365].includes(days)
      ) {
        return res.status(400).json({
          success: false,
          error: "A duração VIP deve ser 30 ou 365 dias."
        });
      }

      const result = await plans.setServerPlan(
        guildId,
        planId,
        {
          days,
          source: "owner_panel",
          updatedBy: req.discordUserId
        }
      );

      res.json({
        success: true,
        plan: result
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        error: error.message || "Não foi possível alterar o plano."
      });
    }
  }
);

router.delete(
  "/owner/plans/:guildId",
  requireGlobalOwner,
  async (req, res) => {
    try {
      const guildId = String(
        req.params.guildId || ""
      );

      if (!/^\d{17,20}$/.test(guildId)) {
        return res.status(400).json({
          success: false,
          error: "ID do servidor inválido."
        });
      }

      const result = await plans.removeServerPlan(
        guildId,
        {
          source: "owner_panel",
          updatedBy: req.discordUserId
        }
      );

      res.json({
        success: true,
        plan: result
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        error: error.message || "Não foi possível remover o VIP."
      });
    }
  }
);

router.get(
  "/owner/sales",
  requireGlobalOwner,
  (req, res) => {
    try {
      const data = storage.getData();

      const sales = Object.values(data.orders || {})
        .filter(order => (
          order &&
          order.type === "vip"
        ))
        .sort((a, b) => (
          Number(b.createdAt || 0) -
          Number(a.createdAt || 0)
        ));

      const total = sales
        .filter(order => order.status === "paid")
        .reduce(
          (sum, order) => (
            sum + Number(order.amount || 0)
          ),
          0
        );

      res.json({
        success: true,
        sales: sales.map(sanitizeServer),
        revenue: total
      });
    } catch (error) {
      console.error("[OWNER SALES]", error);

      res.status(500).json({
        success: false,
        error: "Não foi possível carregar as vendas."
      });
    }
  }
);

function createApiApp(client, options = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.locals.discordClient = client || null;

  app.use(express.json({
    limit: "256kb"
  }));

  app.use("/api", router);

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: "Rota não encontrada."
    });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    console.error("[DASHBOARD API ERROR]", error);

    res.status(
      error.type === "entity.too.large" ? 413 : 400
    ).json({
      success: false,
      error: "Não foi possível processar a requisição."
    });
  });

  return app;
}

function startApiServer(client, options = {}) {
  const app = createApiApp(client, options);

  const port = Number(
    options.port ||
    process.env.DASHBOARD_API_PORT ||
    process.env.PORT
  );

  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error("Porta da API inválida.");
  }

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      console.log(
        `[ZYPhor API] Servidor iniciado na porta ${port}.`
      );

      resolve({
        app,
        server,
        port
      });
    });

    server.once("error", reject);
  });
}

module.exports = {
  router,
  createApiApp,
  startApiServer,
  authenticate,
  requireOAuthSession
};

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

function safeEqual(a, b) {
  const first = Buffer.from(String(a || ""));
  const second = Buffer.from(String(b || ""));

  if (first.length !== second.length) return false;

  return crypto.timingSafeEqual(first, second);
}

function getBearerToken(req) {
  const header = String(req.headers.authorization || "");

  if (!header.startsWith("Bearer ")) return "";

  return header.slice(7).trim();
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

  const discordIdentity = identities.find(
    identity => identity.provider === "discord"
  );

  const candidates = [
    discordIdentity?.identity_data?.sub,
    discordIdentity?.identity_data?.provider_id,
    user?.user_metadata?.provider_id,
    user?.user_metadata?.sub
  ];

  for (const value of candidates) {
    const id = String(value || "");

    if (/^\d{17,20}$/.test(id)) {
      return id;
    }
  }

  return "";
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
        method: "GET",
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

    if (!user || !user.id) {
      return res.status(401).json({
        success: false,
        error: "Usuário não autenticado."
      });
    }

    const discordUserId = getDiscordId(user);

    if (!discordUserId) {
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
  if (
    !req.authenticatedUser ||
    !/^\d{17,20}$/.test(
      String(req.authenticatedUser.discordUserId || "")
    )
  ) {
    return res.status(401).json({
      success: false,
      error: "Sessão Discord inválida."
    });
  }

  req.discordUserId =
    req.authenticatedUser.discordUserId;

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

    const member = await guild.members.fetch(
      req.discordUserId
    ).catch(() => null);

    if (!member) {
      return res.status(403).json({
        success: false,
        error: "Você não pertence a este servidor."
      });
    }

    if (!permissions.canManageServer(guild, member)) {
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

function sanitizeServer(server) {
  const copy = JSON.parse(
    JSON.stringify(server || {})
  );

  delete copy.apiKeys;
  delete copy.secrets;
  delete copy.webhookSecret;
  delete copy.paymentCredentials;
  delete copy.internalTokens;

  return copy;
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
      const member = await guild.members.fetch(
        req.discordUserId
      ).catch(() => null);

      if (!member) continue;

      if (!permissions.canManageServer(guild, member)) {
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

    return res.json({
      success: true,
      servers: results
    });
  } catch (error) {
    console.error("[DASHBOARD SERVERS]", error);

    return res.status(500).json({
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

    return res.json({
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
    const feature = String(req.params.feature || "")
      .toLowerCase();

    if (!/^[a-z0-9_-]{2,50}$/.test(feature)) {
      return res.status(400).json({
        success: false,
        error: "Recurso inválido."
      });
    }

    return res.json({
      success: true,
      feature,
      enabled: plans.hasFeature(req.guildId, feature)
    });
  }
);

router.get("/owner/status", (req, res) => {
  if (
    !safeEqual(
      req.discordUserId,
      config.OWNER_ID
    )
  ) {
    return res.status(403).json({
      success: false,
      error: "Acesso restrito ao proprietário global."
    });
  }

  return res.json({
    success: true,
    owner: true,
    botReady: Boolean(
      getDiscordClient(req)?.isReady()
    )
  });
});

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
    if (res.headersSent) {
      return next(error);
    }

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

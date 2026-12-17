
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

function safeEqual(a, b) {
  const first = Buffer.from(String(a || ""));
  const second = Buffer.from(String(b || ""));

  if (first.length !== second.length) {
    return false;
  }

  return crypto.timingSafeEqual(first, second);
}

function getDashboardSecret() {
  return String(process.env.DASHBOARD_API_SECRET || "");
}

function getBearerToken(req) {
  const header = String(req.headers.authorization || "");

  if (!header.startsWith("Bearer ")) {
    return "";
  }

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
      error: "Muitas requisições. Tente novamente em instantes."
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

function authenticate(req, res, next) {
  const secret = getDashboardSecret();
  const token = getBearerToken(req);

  if (!secret) {
    return res.status(503).json({
      success: false,
      error: "API do Dashboard não configurada."
    });
  }

  if (!token || !safeEqual(token, secret)) {
    return res.status(401).json({
      success: false,
      error: "Autenticação inválida."
    });
  }

  next();
}

function getDiscordUserId(req) {
  return String(req.headers["x-discord-user-id"] || "");
}

/*
 * IMPORTANTE:
 * O cabeçalho x-discord-user-id não comprova identidade.
 * Ele só poderá ser usado após a integração OAuth validar
 * o usuário e criar uma sessão confiável no servidor.
 */
function requireOAuthSession(req, res, next) {
  const session = req.session;

  if (
    !session ||
    !session.discordUserId ||
    !session.oauthVerified
  ) {
    return res.status(401).json({
      success: false,
      error: "Sessão OAuth do Discord não autenticada."
    });
  }

  req.discordUserId = String(session.discordUserId);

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

    const manageable = permissions.canManageServer(
      guild,
      member
    );

    if (!manageable) {
      return res.status(403).json({
        success: false,
        error: "Você não tem permissão para configurar este servidor."
      });
    }

    req.guild = guild;
    req.member = member;

    next();
  } catch (error) {
    console.error("[DASHBOARD API]", error);

    return res.status(500).json({
      success: false,
      error: "Não foi possível verificar o servidor."
    });
  }
}

function sanitizeServer(server) {
  const copy = JSON.parse(JSON.stringify(server || {}));

  // Dados internos não devem ser expostos pelo Dashboard.
  delete copy.apiKeys;
  delete copy.secrets;
  delete copy.webhookSecret;
  delete copy.paymentCredentials;
  delete copy.internalTokens;

  return copy;
}

/*
 * Verificação de saúde da API.
 */
router.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "ZYPhor Dashboard API",
    status: "online"
  });
});

/*
 * Rotas abaixo exigem o token privado entre o Dashboard
 * e o servidor do Gojo.
 */
router.use(rateLimit);
router.use(authenticate);

/*
 * Lista os servidores em que o usuário autenticado
 * está presente e possui acesso de configuração.
 */
router.get(
  "/servers",
  requireOAuthSession,
  async (req, res) => {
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
  }
);

/*
 * Consulta as configurações de um servidor.
 */
router.get(
  "/servers/:guildId",
  requireOAuthSession,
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
        plan: plans.getServerPlan(req.guildId),
        settings: sanitizeServer(server)
      }
    });
  }
);

/*
 * Consulta o acesso a um recurso específico.
 */
router.get(
  "/servers/:guildId/features/:feature",
  requireOAuthSession,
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

/*
 * Rota administrativa reservada ao proprietário global.
 */
router.get(
  "/owner/status",
  requireOAuthSession,
  (req, res) => {
    if (
      String(req.discordUserId) !==
      String(config.OWNER_ID)
    ) {
      return res.status(403).json({
        success: false,
        error: "Acesso restrito ao proprietário global."
      });
    }

    return res.json({
      success: true,
      owner: true,
      botReady: Boolean(getDiscordClient(req)?.isReady())
    });
  }
);

function createApiApp(client, options = {}) {
  const app = express();

  app.disable("x-powered-by");

  app.locals.discordClient = client || null;

  /*
   * O Dashboard deve configurar a sessão OAuth real
   * antes de usar as rotas protegidas.
   */
  if (options.sessionMiddleware) {
    app.use(options.sessionMiddleware);
  }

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

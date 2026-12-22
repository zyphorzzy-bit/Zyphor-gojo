const storage = require("./storage");

const DEFAULT_CONFIG = {
  enabled: true,

  antiSpam: {
    enabled: true,
    maxMessages: 6,
    intervalMs: 5000,
    deleteMessages: true,
    action: "timeout"
  },

  antiFlood: {
    enabled: true,
    maxDuplicates: 4,
    intervalMs: 10000,
    deleteMessages: true,
    action: "timeout"
  },

  antiLinks: {
    enabled: false,
    blockInvites: true,
    blockExternalLinks: false,
    allowedDomains: [],
    deleteMessages: true,
    action: "warn"
  },

  antiMentions: {
    enabled: true,
    maxMentions: 5,
    deleteMessages: true,
    action: "timeout"
  },

  blockedWords: {
    enabled: false,
    words: [],
    deleteMessages: true,
    action: "warn"
  },

  ignoredChannels: [],
  ignoredRoles: [],
  whitelist: [],

  logChannelId: null,
  incidents: []
};

const messageHistory = new Map();
const duplicateHistory = new Map();

function getConfig(guildId) {
  const server = storage.getServer(guildId);

  if (!server.security) {
    server.security = structuredClone(DEFAULT_CONFIG);
  }

  const config = server.security;

  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    if (config[key] === undefined) {
      config[key] = structuredClone(value);
    }
  }

  for (const section of [
    "antiSpam",
    "antiFlood",
    "antiLinks",
    "antiMentions",
    "blockedWords"
  ]) {
    config[section] = {
      ...structuredClone(DEFAULT_CONFIG[section]),
      ...(config[section] || {})
    };
  }

  return config;
}

function isIgnored(message, config) {
  if (!message.guild || !message.member) return true;

  if (config.ignoredChannels.includes(message.channel.id)) {
    return true;
  }

  if (
    message.member.roles.cache.some(role =>
      config.ignoredRoles.includes(role.id)
    )
  ) {
    return true;
  }

  if (config.whitelist.includes(message.author.id)) {
    return true;
  }

  if (message.member.permissions.has("Administrator")) {
    return true;
  }

  return false;
}

function getHistoryKey(message) {
  return `${message.guild.id}:${message.author.id}`;
}

function detectSpam(message, config) {
  if (!config.antiSpam.enabled) return null;

  const key = getHistoryKey(message);
  const now = Date.now();

  const history = messageHistory.get(key) || [];

  const recent = history.filter(
    timestamp => now - timestamp <= config.antiSpam.intervalMs
  );

  recent.push(now);
  messageHistory.set(key, recent);

  if (recent.length >= config.antiSpam.maxMessages) {
    return {
      type: "spam",
      action: config.antiSpam.action,
      count: recent.length
    };
  }

  return null;
}

function detectFlood(message, config) {
  if (!config.antiFlood.enabled) return null;

  const key = getHistoryKey(message);
  const now = Date.now();

  const history = duplicateHistory.get(key) || [];

  const recent = history.filter(
    item => now - item.timestamp <= config.antiFlood.intervalMs
  );

  const normalized = message.content
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (!normalized) return null;

  recent.push({
    content: normalized,
    timestamp: now
  });

  duplicateHistory.set(key, recent);

  const duplicates = recent.filter(
    item => item.content === normalized
  ).length;

  if (duplicates >= config.antiFlood.maxDuplicates) {
    return {
      type: "flood",
      action: config.antiFlood.action,
      count: duplicates
    };
  }

  return null;
}

function detectLinks(message, config) {
  if (!config.antiLinks.enabled) return null;

  const content = message.content || "";

  const inviteRegex =
    /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/[a-zA-Z0-9-]+/gi;

  const urlRegex = /https?:\/\/[^\s<]+/gi;

  const invites = content.match(inviteRegex) || [];
  const urls = content.match(urlRegex) || [];

  if (config.antiLinks.blockInvites && invites.length > 0) {
    return {
      type: "invite",
      action: config.antiLinks.action,
      matches: invites.length
    };
  }

  if (config.antiLinks.blockExternalLinks) {
    const allowed = config.antiLinks.allowedDomains.map(domain =>
      domain.toLowerCase().replace(/^www\./, "")
    );

    const blocked = urls.filter(url => {
      try {
        const hostname = new URL(url).hostname
          .toLowerCase()
          .replace(/^www\./, "");

        return !allowed.some(domain =>
          hostname === domain || hostname.endsWith(`.${domain}`)
        );
      } catch {
        return true;
      }
    });

    if (blocked.length > 0) {
      return {
        type: "external_link",
        action: config.antiLinks.action,
        matches: blocked.length
      };
    }
  }

  return null;
}

function detectBlockedWords(message, config) {
  const filter = config.blockedWords;
  if (!filter?.enabled || !Array.isArray(filter.words) || !filter.words.length) return null;
  const content = String(message.content || "").normalize("NFKC").toLocaleLowerCase("pt-BR");
  const matched = filter.words.find(word => {
    const normalized = String(word || "").normalize("NFKC").trim().toLocaleLowerCase("pt-BR");
    if (!normalized) return false;
    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(^|[^\\p{L}\\p{N}_])" + escaped + "($|[^\\p{L}\\p{N}_])", "iu").test(content);
  });
  return matched ? { type: "blocked_word", action: filter.action, word: String(matched).slice(0, 80) } : null;
}

function detectMentions(message, config) {
  if (!config.antiMentions.enabled) return null;

  const mentions =
    message.mentions.users.size +
    message.mentions.roles.size;

  if (message.mentions.everyone) {
    return {
      type: "everyone_mention",
      action: config.antiMentions.action,
      count: mentions
    };
  }

  if (mentions >= config.antiMentions.maxMentions) {
    return {
      type: "mass_mentions",
      action: config.antiMentions.action,
      count: mentions
    };
  }

  return null;
}

function analyzeMessage(message) {
  if (!message || !message.guild || message.author.bot) {
    return [];
  }

  const config = getConfig(message.guild.id);

  if (!config.enabled || isIgnored(message, config)) {
    return [];
  }

  const detections = [
    detectSpam(message, config),
    detectFlood(message, config),
    detectLinks(message, config),
    detectMentions(message, config),
    detectBlockedWords(message, config)
  ].filter(Boolean);

  return detections;
}

async function configure(guildId, changes) {
  const config = getConfig(guildId);
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    throw new Error("Configuração inválida.");
  }

  const sections = ["antiSpam", "antiFlood", "antiLinks", "antiMentions", "blockedWords"];
  const actions = ["delete", "warn", "timeout", "kick", "ban", "log"];

  // Um módulo desligado fica bloqueado para alterações internas.
  // A única alteração permitida é reativá-lo explicitamente.
  if (config.enabled === false) {
    const onlyEnable = Object.keys(changes).length === 1 &&
      changes.enabled === true;
    if (!onlyEnable) {
      throw new Error("A proteção geral está desativada. Reative-a antes de alterar qualquer configuração.");
    }
  }

  for (const [key, value] of Object.entries(changes)) {
    // incidents é um registro interno de auditoria; nunca deve ser sobrescrito
    // quando outro módulo envia a configuração completa de segurança.
    if (key === "incidents") {
      if (!Array.isArray(value)) throw new Error("Registro interno de segurança inválido.");
      continue;
    }

    if (sections.includes(key)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Seção inválida: " + key);
      }

      if (config[key].enabled === false) {
        const onlyEnable = Object.keys(value).length === 1 &&
          value.enabled === true;
        const configureDisabledWordList =
          key === "blockedWords" && typeof value.enabled === "boolean";
        if (!onlyEnable && !configureDisabledWordList) {
          throw new Error("Este módulo está desativado. Reative-o antes de alterar suas configurações.");
        }
      }

      const next = { ...config[key] };
      for (const [field, item] of Object.entries(value)) {
        if (field === "enabled" || field === "deleteMessages" || field === "blockInvites" || field === "blockExternalLinks" || field === "deleteMessages") {
          if (typeof item !== "boolean") throw new Error("Opção inválida: " + field);
          next[field] = item;
        } else if (field === "action") {
          if (!actions.includes(item)) throw new Error("Ação automática inválida.");
          next[field] = item;
        } else if (["maxMessages", "maxDuplicates", "maxMentions"].includes(field)) {
          if (!Number.isInteger(item) || item < 2 || item > 100) throw new Error("Limite inválido.");
          next[field] = item;
        } else if (field === "intervalMs") {
          if (!Number.isInteger(item) || item < 1000 || item > 60000) throw new Error("Intervalo inválido.");
          next[field] = item;
        } else if (field === "words") {
          if (!Array.isArray(item) || item.length > 200 || item.some(word => typeof word !== "string" || word.trim().length < 2 || word.length > 80)) throw new Error("Lista de palavras inválida. Use até 200 termos de 2 a 80 caracteres.");
          next[field] = [...new Set(item.map(word => word.normalize("NFKC").trim()).filter(Boolean))];
        } else if (field === "allowedDomains") {
          if (!Array.isArray(item) || item.length > 100 || item.some(domain => typeof domain !== "string")) {
            throw new Error("Domínios permitidos inválidos.");
          }
          next[field] = item.map(domain => domain.trim().toLowerCase().replace(/^www\./, ""));
        } else {
          throw new Error("Campo não permitido: " + field);
        }
      }
      config[key] = next;
    } else if (key === "enabled") {
      if (typeof value !== "boolean") throw new Error("Ativação geral inválida.");
      config.enabled = value;
    } else if (key === "logChannelId") {
      if (value !== null && typeof value !== "string") throw new Error("Canal de logs inválido.");
      config.logChannelId = value || null;
    } else if (["ignoredChannels", "ignoredRoles", "whitelist"].includes(key)) {
      if (!Array.isArray(value) || value.some(id => typeof id !== "string")) {
        throw new Error("Lista inválida: " + key);
      }
      config[key] = [...new Set(value)];
    } else {
      throw new Error("Campo não permitido: " + key);
    }
  }

  await storage.save();
  return config;
}

async function addIncident(guildId, incident) {
  const config = getConfig(guildId);

  const record = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: String(incident.type || "unknown"),
    userId: String(incident.userId || ""),
    channelId: String(incident.channelId || ""),
    action: String(incident.action || "none"),
    details: String(incident.details || "").slice(0, 500),
    timestamp: Date.now()
  };

  config.incidents.unshift(record);
  config.incidents = config.incidents.slice(0, 500);

  await storage.save();

  return record;
}

function getIncidents(guildId, limit = 50) {
  const config = getConfig(guildId);

  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  return config.incidents.slice(0, safeLimit);
}

async function clearIncidents(guildId) {
  const config = getConfig(guildId);

  config.incidents = [];

  await storage.save();

  return true;
}

function clearExpiredData() {
  const now = Date.now();

  for (const [key, history] of messageHistory) {
    const filtered = history.filter(timestamp => now - timestamp < 60000);

    if (filtered.length) {
      messageHistory.set(key, filtered);
    } else {
      messageHistory.delete(key);
    }
  }

  for (const [key, history] of duplicateHistory) {
    const filtered = history.filter(
      item => now - item.timestamp < 60000
    );

    if (filtered.length) {
      duplicateHistory.set(key, filtered);
    } else {
      duplicateHistory.delete(key);
    }
  }
}

module.exports = {
  getConfig,
  configure,
  analyzeMessage,
  addIncident,
  getIncidents,
  clearIncidents,
  clearExpiredData
};

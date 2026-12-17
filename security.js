
const storage = require("./storage");

const messageHistory = new Map();
const userWarnings = new Map();

const SETTINGS = {
  spamWindow: 8000,
  spamLimit: 6,
  duplicateLimit: 3,
  warningReset: 30000
};

function getSecurityConfig(guildId) {
  const server = storage.getServer(guildId);

  if (!server.security) {
    server.security = {
      enabled: true,
      antiSpam: true,
      antiFlood: true,
      antiLinks: false,
      action: "delete",
      blockedDomains: []
    };
  }

  return server.security;
}

function inspectMessage(message) {
  if (!message.guild || message.author.bot) {
    return { blocked: false, reason: null };
  }

  const config = getSecurityConfig(message.guild.id);

  if (!config.enabled) {
    return { blocked: false, reason: null };
  }

  const key = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();

  if (!messageHistory.has(key)) {
    messageHistory.set(key, []);
  }

  const history = messageHistory.get(key);

  const recent = history.filter(
    item => now - item.time <= SETTINGS.spamWindow
  );

  recent.push({
    content: message.content,
    time: now
  });

  messageHistory.set(key, recent);

  if (config.antiFlood && recent.length > SETTINGS.spamLimit) {
    return {
      blocked: true,
      reason: "flood",
      action: config.action
    };
  }

  if (config.antiSpam) {
    const duplicates = recent.filter(
      item => item.content === message.content
    ).length;

    if (
      message.content.length > 0 &&
      duplicates >= SETTINGS.duplicateLimit
    ) {
      return {
        blocked: true,
        reason: "spam repetido",
        action: config.action
      };
    }
  }

  if (config.antiLinks && message.content) {
    const urls = message.content.match(
      /https?:\/\/[^\s]+/gi
    ) || [];

    const blockedDomains = config.blockedDomains || [];

    const containsBlockedLink = urls.some(url => {
      try {
        const hostname = new URL(url).hostname.toLowerCase();

        return blockedDomains.some(domain =>
          hostname === domain ||
          hostname.endsWith(`.${domain}`)
        );
      } catch {
        return true;
      }
    });

    if (containsBlockedLink) {
      return {
        blocked: true,
        reason: "link bloqueado",
        action: config.action
      };
    }
  }

  return { blocked: false, reason: null };
}

function registerWarning(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const now = Date.now();

  const previous = userWarnings.get(key) || {
    count: 0,
    lastWarning: now
  };

  if (now - previous.lastWarning > SETTINGS.warningReset) {
    previous.count = 0;
  }

  previous.count += 1;
  previous.lastWarning = now;

  userWarnings.set(key, previous);

  return previous.count;
}

function clearExpiredData() {
  const now = Date.now();

  for (const [key, messages] of messageHistory.entries()) {
    const recent = messages.filter(
      item => now - item.time <= SETTINGS.spamWindow
    );

    if (recent.length === 0) {
      messageHistory.delete(key);
    } else {
      messageHistory.set(key, recent);
    }
  }

  for (const [key, warning] of userWarnings.entries()) {
    if (now - warning.lastWarning > SETTINGS.warningReset) {
      userWarnings.delete(key);
    }
  }
}

module.exports = {
  getSecurityConfig,
  inspectMessage,
  registerWarning,
  clearExpiredData
};

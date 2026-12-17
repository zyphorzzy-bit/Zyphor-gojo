
const storage = require("./storage");
const logs = require("./logs");

const DAY = 24 * 60 * 60 * 1000;

function startAutomation(client) {
  console.log("[GOJO] Inicializando automações...");

  const interval = setInterval(async () => {
    try {
      await runMaintenance(client);
    } catch (error) {
      console.error("[GOJO] Erro nas automações:", error);
    }
  }, 60_000);

  interval.unref();

  return interval;
}

async function runMaintenance(client) {
  const data = storage.getData();
  const now = Date.now();

  let changed = false;

  // Remove registros temporários expirados.
  for (const server of Object.values(data.servers)) {
    if (!server || typeof server !== "object") continue;

    if (Array.isArray(server.temporaryRecords)) {
      const previousLength = server.temporaryRecords.length;

      server.temporaryRecords = server.temporaryRecords.filter(record => {
        const expiration = Date.parse(record.expiresAt);

        return !Number.isFinite(expiration) || expiration > now;
      });

      if (server.temporaryRecords.length !== previousLength) {
        changed = true;
      }
    }

    // Identifica benefícios VIP expirados.
    if (server.vip && Array.isArray(server.vip.subscribers)) {
      for (const subscriber of server.vip.subscribers) {
        if (subscriber.status !== "active") continue;

        const expiration = Date.parse(subscriber.expiresAt);

        if (Number.isFinite(expiration) && expiration <= now) {
          subscriber.status = "expired";
          subscriber.expiredAt = new Date(now).toISOString();
          changed = true;
        }
      }
    }
  }

  // Identifica licenças expiradas.
  for (const license of Object.values(data.licenses)) {
    if (!license || license.status !== "active") continue;

    const expiration = Date.parse(license.expiresAt);

    if (Number.isFinite(expiration) && expiration <= now) {
      license.status = "expired";
      license.expiredAt = new Date(now).toISOString();
      changed = true;
    }
  }

  // Limpa logs globais antigos.
  if (Array.isArray(data.global.logs)) {
    const cutoff = now - 90 * DAY;
    const previousLength = data.global.logs.length;

    data.global.logs = data.global.logs.filter(log => {
      const timestamp = Date.parse(log.timestamp);

      return !Number.isFinite(timestamp) || timestamp >= cutoff;
    });

    if (data.global.logs.length !== previousLength) {
      changed = true;
    }
  }

  if (changed) {
    await storage.save();
    console.log("[GOJO] Manutenção concluída.");
  }

  // Limpa dados temporários de segurança.
  try {
    const security = require("./security");
    security.clearExpiredData();
  } catch (error) {
    console.error("[GOJO] Falha na limpeza de segurança:", error);
  }
}

module.exports = {
  startAutomation,
  runMaintenance
};

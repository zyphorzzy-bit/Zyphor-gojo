
const storage = require("./storage");
const security = require("./security");
const licenses = require("./licenses");
const vip = require("./vip");

let maintenanceInterval = null;
let running = false;

async function runMaintenance() {
  if (running) return;

  running = true;

  try {
    security.clearExpiredData();

    await licenses.cleanExpired();

    const data = storage.getData();
    const now = Date.now();

    for (const [guildId, server] of Object.entries(data.servers || {})) {
      if (!server) continue;

      if (server.temporaryRecords) {
        server.temporaryRecords = server.temporaryRecords.filter(
          record => !record.expiresAt || record.expiresAt > now
        );
      }

      if (server.logs && Array.isArray(server.logs.history)) {
        const days = Math.max(
          1,
          Number(server.logs.retentionDays) || 30
        );

        const cutoff = now - days * 86400000;

        server.logs.history = server.logs.history.filter(
          entry => Number(entry.timestamp) >= cutoff
        );
      }

      if (server.giveaways && typeof server.giveaways === "object") {
        for (const giveaway of Object.values(server.giveaways)) {
          if (
            giveaway &&
            giveaway.status === "active" &&
            giveaway.endsAt &&
            giveaway.endsAt <= now
          ) {
            giveaway.needsEnding = true;
          }
        }
      }
    }

    await storage.save();

    console.log("[GOJO] Manutenção automática concluída.");
  } catch (error) {
    console.error("[GOJO] Erro na manutenção:", error);
  } finally {
    running = false;
  }
}

function startAutomation(options = {}) {
  if (maintenanceInterval) {
    return maintenanceInterval;
  }

  const interval = Math.max(
    60000,
    Number(options.interval) || 300000
  );

  maintenanceInterval = setInterval(() => {
    runMaintenance().catch(error => {
      console.error("[GOJO] Falha na automação:", error);
    });
  }, interval);

  maintenanceInterval.unref?.();

  runMaintenance().catch(error => {
    console.error("[GOJO] Falha na manutenção inicial:", error);
  });

  console.log(
    `[GOJO] Automação iniciada. Intervalo: ${interval / 1000}s`
  );

  return maintenanceInterval;
}

function stopAutomation() {
  if (!maintenanceInterval) return false;

  clearInterval(maintenanceInterval);
  maintenanceInterval = null;

  return true;
}

module.exports = {
  startAutomation,
  stopAutomation,
  runMaintenance
};

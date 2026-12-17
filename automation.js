
"use strict";

const storage = require("./storage");
const security = require("./security");
const licenses = require("./licenses");
const vip = require("./vip");
const giveaways = require("./giveaways");

let maintenanceInterval = null;
let running = false;

async function runMaintenance() {
  if (running) return;

  running = true;

  try {
    security.clearExpiredData();

    // Limpa licenças expiradas
    await licenses.cleanExpiredLicenses();

    const data = storage.getData();
    const now = Date.now();

    for (const [guildId, server] of Object.entries(data.servers || {})) {
      if (!server) continue;

      // Remove registros temporários expirados
      if (Array.isArray(server.temporaryRecords)) {
        server.temporaryRecords = server.temporaryRecords.filter(
          record => !record.expiresAt || record.expiresAt > now
        );
      }

      // Limpa histórico de logs conforme retenção configurada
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

      // Atualiza VIPs expirados
      try {
        await vip.cleanExpiredVIPs(guildId);
      } catch (error) {
        console.error(
          `[GOJO] Erro ao atualizar VIPs do servidor ${guildId}:`,
          error
        );
      }
    }

    await storage.save();

    // Verifica sorteios expirados
    if (global.client?.isReady()) {
      await giveaways.checkExpiredGiveaways(global.client);
    }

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

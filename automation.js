"use strict";

const storage = require("./storage");
const security = require("./security");
const licenses = require("./licenses");
const plans = require("./plans");
const subscriptions = require("./subscriptions");
const vip = require("./vip");
const giveaways = require("./giveaways");
const ai = require("./ai");

let maintenanceInterval = null;
let running = false;

async function safeTask(label, callback) {
  try {
    return await callback();
  } catch (error) {
    console.error(`[GOJO] Erro em ${label}:`, error);
    return null;
  }
}

async function runMaintenance() {
  if (running) return;

  running = true;

  try {
    security.clearExpiredData();

    await safeTask(
      "limpeza de conversas antigas da IA",
      async () => {
        const removed = ai.clearOldConversations();
        if (removed > 0) await storage.save();
        return removed;
      }
    );

    await safeTask(
      "expiração de licenças",
      () => licenses.cleanExpiredLicenses()
    );

    await safeTask(
      "expiração de assinaturas",
      () => subscriptions.expireSubscriptions()
    );

    await safeTask(
      "expiração de planos",
      () => plans.cleanExpiredPlans()
    );

    if (global.client?.isReady()) {
      const payments = require("./payments");
      await safeTask(
        "reprocessamento de cargos VIP pendentes",
        () => payments.retryPendingVipRoles(global.client)
      );
      await safeTask(
        "reprocessamento de entregas da loja",
        () => payments.retryPendingShopDeliveries(global.client)
      );
    }

    const data = storage.getData();
    const now = Date.now();

    for (const [guildId, server] of Object.entries(data.servers || {})) {
      if (!server) continue;

      if (Array.isArray(server.temporaryRecords)) {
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

      await safeTask(
        `VIPs do servidor ${guildId}`,
        () => vip.cleanExpiredVIPs(guildId)
      );
    }

    await storage.save();

    if (global.client?.isReady()) {
      await safeTask(
        "sorteios expirados",
        () => giveaways.checkExpiredGiveaways(global.client)
      );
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

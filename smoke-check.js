"use strict";

const modules = [
  "ai",
  "announcements",
  "api",
  "automation",
  "community",
  "config",
  "delivery",
  "economy",
  "events",
  "giveaways",
  "instagram",
  "licenses",
  "logs",
  "media",
  "message_format",
  "moderation",
  "music",
  "notifications",
  "orders",
  "owner",
  "panels",
  "payments",
  "permissions",
  "plans",
  "prefixes",
  "security",
  "shop",
  "social",
  "storage",
  "subscriptions",
  "tell",
  "tickets",
  "username_sniper",
  "utils",
  "verification",
  "vip",
  "voice",
  "webhooks",
  "welcome"
];

let failed = 0;

for (const name of modules) {
  try {
    const loaded = require("./" + name);
    if (!loaded || typeof loaded !== "object") {
      throw new Error("Módulo não exportou um objeto.");
    }
    console.log("[SMOKE OK] " + name);
  } catch (error) {
    failed++;
    console.error("[SMOKE FAIL] " + name + ": " + (error.stack || error.message || error));
  }
}

if (failed) {
  console.error("\n" + failed + " módulo(s) falharam ao carregar.");
  process.exitCode = 1;
} else {
  console.log("\nTodos os " + modules.length + " módulos carregaram sem erro.");
}

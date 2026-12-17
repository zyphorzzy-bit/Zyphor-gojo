
"use strict";

const licenses = require("./licenses");

const TOOL_FEATURES = {
  serverClone: {
    id: "server_clone",
    name: "Clonar Servidor",
    category: "Servidor"
  },
  serverBackup: {
    id: "server_backup",
    name: "Backup de Servidor",
    category: "Servidor"
  },
  serverRestore: {
    id: "server_restore",
    name: "Restaurar Servidor",
    category: "Servidor"
  },
  massRole: {
    id: "mass_role",
    name: "Gerenciar Cargos em Massa",
    category: "Administração"
  },
  massNickname: {
    id: "mass_nickname",
    name: "Alterar Apelidos em Massa",
    category: "Administração"
  },
  advancedModeration: {
    id: "advanced_moderation",
    name: "Moderação Avançada",
    category: "Administração"
  },
  orbs: {
    id: "orbs",
    name: "ZYPhor Orbs",
    category: "Orbs"
  }
};

const COMPLETE_PACKAGE_FEATURES = [
  "server_clone",
  "server_backup",
  "server_restore",
  "mass_role",
  "mass_nickname",
  "advanced_moderation",
  "orbs"
];

function getTool(toolName) {
  const tool = TOOL_FEATURES[toolName];

  if (!tool) {
    throw new Error("Ferramenta não encontrada.");
  }

  return tool;
}

function listTools() {
  return Object.entries(TOOL_FEATURES).map(([key, tool]) => ({
    key,
    ...tool
  }));
}

function normalizeFeature(feature) {
  if (TOOL_FEATURES[feature]) {
    return TOOL_FEATURES[feature].id;
  }

  const found = Object.values(TOOL_FEATURES).find(
    tool => tool.id === feature
  );

  return found ? found.id : null;
}

function isOwner(userId) {
  return userId === "1533306874513068093";
}

function hasFeature(userId, feature) {
  if (!userId || !feature) return false;

  if (isOwner(userId)) {
    return true;
  }

  const normalized = normalizeFeature(feature);

  if (!normalized) {
    return false;
  }

  try {
    return Boolean(
      licenses.hasFeature(userId, normalized)
    );
  } catch (error) {
    console.error("[GOJO TOOLS] Erro ao verificar licença:", error);
    return false;
  }
}

function hasCompletePackage(userId) {
  if (isOwner(userId)) return true;

  return COMPLETE_PACKAGE_FEATURES.every(feature =>
    hasFeature(userId, feature)
  );
}

function getUserAccess(userId) {
  return {
    owner: isOwner(userId),
    completePackage: hasCompletePackage(userId),
    tools: Object.entries(TOOL_FEATURES).map(([key, tool]) => ({
      key,
      id: tool.id,
      name: tool.name,
      category: tool.category,
      unlocked: hasFeature(userId, tool.id)
    }))
  };
}

function requireTool(userId, toolName) {
  const tool = getTool(toolName);

  if (!hasFeature(userId, tool.id)) {
    const error = new Error(
      `Você não possui uma licença ativa para ${tool.name}.`
    );

    error.code = "LICENSE_REQUIRED";
    error.feature = tool.id;

    throw error;
  }

  return true;
}

function getToolInfo(toolName) {
  return getTool(toolName);
}

function getCompletePackageFeatures() {
  return [...COMPLETE_PACKAGE_FEATURES];
}

module.exports = {
  TOOL_FEATURES,
  COMPLETE_PACKAGE_FEATURES,
  getTool,
  listTools,
  normalizeFeature,
  hasFeature,
  hasCompletePackage,
  getUserAccess,
  requireTool,
  getToolInfo,
  getCompletePackageFeatures
};

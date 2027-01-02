"use strict";

const storage = require("./storage");

const MODULES = Object.freeze({
  invites: "Rastreamento de convites",
  birthdays: "Aniversários",
  afk: "AFK",
  reminders: "Lembretes",
  suggestions: "Sugestões privadas",
  adminNotes: "Notas administrativas",
  serverGoals: "Metas do servidor",
  memberStats: "Estatísticas pessoais",
  translation: "Tradução automática",
  nicknameControl: "Controle de apelidos",
  calendar: "Calendário do servidor",
  fileHub: "Central de arquivos",
  adminPolls: "Votações administrativas",
  reviews: "Avaliações",
  contentApproval: "Aprovação de conteúdo",
  surveys: "Pesquisas de satisfação",
  recognition: "Reconhecimento de membros",
  knowledgeBase: "Base de conhecimento / FAQ",
  temporaryAccess: "Acesso temporário",
  automatedReports: "Relatórios automáticos"
});

function defaults() {
  return Object.fromEntries(Object.keys(MODULES).map(id => [id, {
    enabled: false,
    channelId: null,
    settings: {}
  }]));
}

function getConfig(guildId) {
  const server = storage.getServer(guildId);
  if (!server.communityModules || typeof server.communityModules !== "object") {
    server.communityModules = defaults();
  }
  for (const [id, value] of Object.entries(defaults())) {
    if (!server.communityModules[id] || typeof server.communityModules[id] !== "object") {
      server.communityModules[id] = value;
    } else {
      server.communityModules[id] = {
        enabled: server.communityModules[id].enabled === true,
        channelId: server.communityModules[id].channelId || null,
        settings: server.communityModules[id].settings && typeof server.communityModules[id].settings === "object" && !Array.isArray(server.communityModules[id].settings)
          ? server.communityModules[id].settings : {}
      };
    }
  }
  return { modules: server.communityModules, catalog: MODULES };
}

async function updateModule(guildId, moduleId, input) {
  if (!Object.prototype.hasOwnProperty.call(MODULES, moduleId)) {
    throw new Error("Módulo não encontrado.");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Configuração inválida.");
  }
  if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
    throw new Error("O estado do módulo precisa ser ativado ou desativado.");
  }
  const channelId = input.channelId == null || input.channelId === "" ? null : String(input.channelId);
  if (channelId && !/^\d{17,20}$/.test(channelId)) {
    throw new Error("ID de canal inválido.");
  }
  const settings = input.settings === undefined ? undefined : input.settings;
  if (settings !== undefined && (!settings || typeof settings !== "object" || Array.isArray(settings))) {
    throw new Error("As opções do módulo precisam ser um objeto.");
  }
  const current = getConfig(guildId).modules[moduleId];
  const next = {
    enabled: input.enabled === undefined ? current.enabled : input.enabled,
    channelId: input.channelId === undefined ? current.channelId : channelId,
    settings: settings === undefined ? current.settings : settings
  };
  const server = storage.getServer(guildId);
  server.communityModules[moduleId] = next;
  await storage.save();
  return next;
}

module.exports = { MODULES, defaults, getConfig, updateModule };

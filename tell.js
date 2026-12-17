
"use strict";

const crypto = require("crypto");
const storage = require("./storage");

const MAX_MESSAGES = 1000;
const MAX_REPORTS = 500;

function getDatabase(guildId) {
  if (!guildId) {
    throw new Error("Servidor não identificado.");
  }

  const server = storage.getServer(guildId);

  if (!server.tell) {
    server.tell = {
      enabled: true,
      messages: {},
      reports: {},
      settings: {
        allowReplies: true,
        allowAnonymous: true,
        requireApproval: false,
        staffRoleId: null,
        logChannelId: null
      }
    };
  }

  server.tell.messages ||= {};
  server.tell.reports ||= {};
  server.tell.settings ||= {};

  return server.tell;
}

function createId() {
  return crypto.randomBytes(12).toString("hex");
}

function validateMessage(content) {
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("A mensagem não pode ficar vazia.");
  }

  if (content.length > 1500) {
    throw new Error("A mensagem ultrapassa 1500 caracteres.");
  }

  return content.trim();
}

function getMessage(guildId, messageId) {
  return getDatabase(guildId).messages[messageId] || null;
}

async function sendMessage({
  guildId,
  senderId,
  recipientId,
  content,
  anonymous = true
}) {
  const database = getDatabase(guildId);

  if (!database.enabled) {
    throw new Error("O sistema de mensagens está desativado.");
  }

  if (!senderId || !recipientId) {
    throw new Error("Remetente ou destinatário inválido.");
  }

  if (senderId === recipientId) {
    throw new Error("Você não pode enviar uma mensagem para si mesmo.");
  }

  if (anonymous && !database.settings.allowAnonymous) {
    throw new Error("Mensagens anônimas estão desativadas.");
  }

  const messages = Object.values(database.messages);

  if (messages.length >= MAX_MESSAGES) {
    const oldest = messages.sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    )[0];

    if (oldest) {
      delete database.messages[oldest.id];
    }
  }

  const id = createId();

  const message = {
    id,
    guildId,
    senderId,
    recipientId,
    content: validateMessage(content),
    anonymous: Boolean(anonymous),
    status: database.settings.requireApproval ? "pending" : "approved",
    replyTo: null,
    replies: [],
    reports: [],
    createdAt: new Date().toISOString(),
    approvedAt: database.settings.requireApproval
      ? null
      : new Date().toISOString()
  };

  database.messages[id] = message;

  await storage.save();

  return {
    id: message.id,
    recipientId: message.recipientId,
    content: message.content,
    anonymous: message.anonymous,
    status: message.status,
    createdAt: message.createdAt
  };
}

async function approveMessage(guildId, messageId, moderatorId) {
  const message = getMessage(guildId, messageId);

  if (!message) {
    throw new Error("Mensagem não encontrada.");
  }

  if (message.status !== "pending") {
    throw new Error("Essa mensagem não está aguardando aprovação.");
  }

  message.status = "approved";
  message.approvedBy = moderatorId || null;
  message.approvedAt = new Date().toISOString();

  await storage.save();

  return message;
}

async function rejectMessage(guildId, messageId, moderatorId, reason = "") {
  const message = getMessage(guildId, messageId);

  if (!message) {
    throw new Error("Mensagem não encontrada.");
  }

  message.status = "rejected";
  message.rejectedBy = moderatorId || null;
  message.rejectedAt = new Date().toISOString();
  message.rejectionReason = String(reason).slice(0, 300);

  await storage.save();

  return true;
}

async function replyMessage({
  guildId,
  messageId,
  recipientId,
  content
}) {
  const database = getDatabase(guildId);
  const message = database.messages[messageId];

  if (!message || message.status !== "approved") {
    throw new Error("Mensagem não encontrada.");
  }

  if (message.recipientId !== recipientId) {
    throw new Error("Somente o destinatário pode responder.");
  }

  if (!database.settings.allowReplies) {
    throw new Error("As respostas estão desativadas.");
  }

  if (message.replies.length >= 20) {
    throw new Error("Essa mensagem atingiu o limite de respostas.");
  }

  const reply = {
    id: createId(),
    authorId: recipientId,
    content: validateMessage(content),
    createdAt: new Date().toISOString()
  };

  message.replies.push(reply);

  await storage.save();

  return reply;
}

async function reportMessage({
  guildId,
  messageId,
  reporterId,
  reason
}) {
  const database = getDatabase(guildId);
  const message = database.messages[messageId];

  if (!message || message.status !== "approved") {
    throw new Error("Mensagem não encontrada.");
  }

  if (!reporterId || reporterId === message.senderId) {
    throw new Error("Denúncia inválida.");
  }

  const reportReason = validateMessage(reason).slice(0, 500);

  if (message.reports.includes(reporterId)) {
    throw new Error("Você já denunciou essa mensagem.");
  }

  const reports = Object.keys(database.reports);

  if (reports.length >= MAX_REPORTS) {
    const oldest = Object.values(database.reports).sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    )[0];

    if (oldest) {
      delete database.reports[oldest.id];
    }
  }

  const report = {
    id: createId(),
    messageId,
    reporterId,
    reason: reportReason,
    status: "open",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedBy: null
  };

  database.reports[report.id] = report;
  message.reports.push(reporterId);

  await storage.save();

  return report;
}

async function resolveReport({
  guildId,
  reportId,
  moderatorId,
  resolution
}) {
  const database = getDatabase(guildId);
  const report = database.reports[reportId];

  if (!report) {
    throw new Error("Denúncia não encontrada.");
  }

  if (report.status !== "open") {
    throw new Error("Essa denúncia já foi resolvida.");
  }

  report.status = "resolved";
  report.resolvedBy = moderatorId || null;
  report.resolution = String(resolution || "Analisada").slice(0, 300);
  report.resolvedAt = new Date().toISOString();

  await storage.save();

  return report;
}

async function deleteMessage({
  guildId,
  messageId,
  actorId,
  isModerator = false,
  reason = "Removida"
}) {
  const database = getDatabase(guildId);
  const message = database.messages[messageId];

  if (!message) {
    throw new Error("Mensagem não encontrada.");
  }

  if (message.senderId !== actorId && !isModerator) {
    throw new Error("Você não tem permissão para remover essa mensagem.");
  }

  message.status = "deleted";
  message.deletedBy = actorId;
  message.deletedAt = new Date().toISOString();
  message.deletionReason = String(reason).slice(0, 300);

  await storage.save();

  return true;
}

function listInbox(guildId, recipientId, limit = 20) {
  const database = getDatabase(guildId);

  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));

  return Object.values(database.messages)
    .filter(message =>
      message.recipientId === recipientId &&
      message.status === "approved"
    )
    .sort((a, b) =>
      new Date(b.createdAt) - new Date(a.createdAt)
    )
    .slice(0, safeLimit)
    .map(message => ({
      id: message.id,
      content: message.content,
      anonymous: message.anonymous,
      senderId: message.anonymous ? null : message.senderId,
      replies: message.replies,
      createdAt: message.createdAt
    }));
}

function listReports(guildId, status = "open", limit = 50) {
  const database = getDatabase(guildId);

  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));

  return Object.values(database.reports)
    .filter(report => !status || report.status === status)
    .sort((a, b) =>
      new Date(b.createdAt) - new Date(a.createdAt)
    )
    .slice(0, safeLimit);
}

async function configureTell(guildId, changes = {}) {
  const database = getDatabase(guildId);

  if (typeof changes.enabled === "boolean") {
    database.enabled = changes.enabled;
  }

  for (const key of [
    "allowReplies",
    "allowAnonymous",
    "requireApproval"
  ]) {
    if (typeof changes[key] === "boolean") {
      database.settings[key] = changes[key];
    }
  }

  for (const key of ["staffRoleId", "logChannelId"]) {
    if (changes[key] !== undefined) {
      if (
        changes[key] !== null &&
        typeof changes[key] !== "string"
      ) {
        throw new Error(`Configuração inválida: ${key}.`);
      }

      database.settings[key] = changes[key];
    }
  }

  await storage.save();

  return database;
}

function getTellStatus(guildId) {
  const database = getDatabase(guildId);

  const messages = Object.values(database.messages);
  const reports = Object.values(database.reports);

  return {
    enabled: database.enabled,
    totalMessages: messages.length,
    pendingMessages: messages.filter(m => m.status === "pending").length,
    approvedMessages: messages.filter(m => m.status === "approved").length,
    openReports: reports.filter(r => r.status === "open").length,
    settings: database.settings
  };
}

module.exports = {
  getDatabase,
  getMessage,
  sendMessage,
  approveMessage,
  rejectMessage,
  replyMessage,
  reportMessage,
  resolveReport,
  deleteMessage,
  listInbox,
  listReports,
  configureTell,
  getTellStatus
};

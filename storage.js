
"use strict";

const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "data.json");
const BACKUP = path.join(__dirname, "data.backup.json");

const DEFAULT_DATA = {
  version: 1,
  servers: {},
  users: {},
  orders: {},
  payments: {},
  licenses: {},
  giveaways: {},
  subscriptions: {},
  subscriptionHistory: {},
  global: {
    maintenance: false,
    settings: {},
    logs: []
  }
};

let database = null;
let saveQueue = Promise.resolve();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function ensureObject(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function normalize(data) {
  const result = {
    ...clone(DEFAULT_DATA),
    ...ensureObject(data)
  };

  for (const key of [
    "servers",
    "users",
    "orders",
    "payments",
    "licenses",
    "giveaways",
    "subscriptions",
    "subscriptionHistory"
  ]) {
    result[key] = ensureObject(result[key]);
  }

  result.global = {
    ...DEFAULT_DATA.global,
    ...ensureObject(result.global)
  };

  if (!Array.isArray(result.global.logs)) {
    result.global.logs = [];
  }

  result.version = 1;

  return result;
}

function writeFileAtomic(file, content) {
  const temporary = `${file}.tmp`;

  fs.writeFileSync(temporary, content, "utf8");
  fs.renameSync(temporary, file);
}

function load() {
  try {
    if (!fs.existsSync(FILE)) {
      database = clone(DEFAULT_DATA);
      saveSync();
      return database;
    }

    const content = fs.readFileSync(FILE, "utf8");
    database = normalize(JSON.parse(content));

    return database;
  } catch (error) {
    console.error("[GOJO STORAGE] Erro ao carregar data.json:", error);

    if (fs.existsSync(BACKUP)) {
      try {
        database = normalize(
          JSON.parse(fs.readFileSync(BACKUP, "utf8"))
        );

        console.log("[GOJO STORAGE] Banco recuperado do backup.");
        saveSync();

        return database;
      } catch (backupError) {
        console.error(
          "[GOJO STORAGE] Backup também inválido:",
          backupError
        );
      }
    }

    throw new Error(
      "Não foi possível carregar o banco de dados com segurança."
    );
  }
}

function getData() {
  if (!database) {
    return load();
  }

  return database;
}

function saveSync() {
  const data = getData();
  const content = JSON.stringify(data, null, 2);

  if (fs.existsSync(FILE)) {
    try {
      fs.copyFileSync(FILE, BACKUP);
    } catch (error) {
      console.error("[GOJO STORAGE] Falha ao criar backup:", error);
    }
  }

  writeFileAtomic(FILE, content);
}

function save() {
  const operation = saveQueue.then(() => {
    saveSync();
    return true;
  });

  saveQueue = operation.catch(error => {
    console.error("[GOJO STORAGE] Erro ao salvar:", error);
  });

  return operation;
}

function getServer(serverId) {
  const data = getData();

  if (!data.servers[serverId]) {
    data.servers[serverId] = {
      id: serverId,
      createdAt: new Date().toISOString(),
      settings: {}
    };
  }

  return data.servers[serverId];
}

function getUser(userId) {
  const data = getData();

  if (!data.users[userId]) {
    data.users[userId] = {
      id: userId,
      createdAt: new Date().toISOString(),
      settings: {}
    };
  }

  return data.users[userId];
}

function getOrder(orderId) {
  return getData().orders[orderId] || null;
}

async function setOrder(orderId, order) {
  if (!orderId || !order || typeof order !== "object") {
    throw new Error("Pedido inválido.");
  }

  getData().orders[orderId] = order;
  await save();

  return order;
}

async function removeOrder(orderId) {
  delete getData().orders[orderId];
  await save();

  return true;
}

function getGlobal() {
  return getData().global;
}

async function updateServer(serverId, updates) {
  if (!serverId || !updates || typeof updates !== "object") {
    throw new Error("Dados de servidor inválidos.");
  }

  const server = getServer(serverId);

  Object.assign(server, updates);

  await save();

  return server;
}

async function updateUser(userId, updates) {
  if (!userId || !updates || typeof updates !== "object") {
    throw new Error("Dados de usuário inválidos.");
  }

  const user = getUser(userId);

  Object.assign(user, updates);

  await save();

  return user;
}

function getPaymentDatabase() {
  const data = getData();

  if (!data.payments.processedEvents) {
    data.payments.processedEvents = {};
  }

  if (!data.payments.failedEvents) {
    data.payments.failedEvents = {};
  }

  return data.payments;
}

module.exports = {
  FILE,
  BACKUP,
  load,
  getData,
  save,
  saveSync,
  getServer,
  getUser,
  getOrder,
  setOrder,
  removeOrder,
  getGlobal,
  updateServer,
  updateUser,
  getPaymentDatabase
};

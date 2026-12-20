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
let temporaryFileCounter = 0;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function ensureObject(value) {
  return value &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? value
    : {};
}

function normalize(data) {
  const source = ensureObject(data);

  const result = {
    ...clone(DEFAULT_DATA),
    ...source
  };

  const objectKeys = [
    "servers",
    "users",
    "orders",
    "payments",
    "licenses",
    "giveaways",
    "subscriptions",
    "subscriptionHistory"
  ];

  for (const key of objectKeys) {
    result[key] = ensureObject(result[key]);
  }

  result.global = {
    ...DEFAULT_DATA.global,
    ...ensureObject(result.global)
  };

  result.global.settings = ensureObject(
    result.global.settings
  );

  if (!Array.isArray(result.global.logs)) {
    result.global.logs = [];
  }

  result.version = 1;

  return result;
}

function createTemporaryPath(file) {
  temporaryFileCounter += 1;

  return `${file}.${process.pid}.${temporaryFileCounter}.tmp`;
}

function writeFileAtomic(file, content) {
  const temporary = createTemporaryPath(file);
  let descriptor = null;

  try {
    descriptor = fs.openSync(temporary, "w");

    fs.writeFileSync(
      descriptor,
      content,
      "utf8"
    );

    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;

    fs.renameSync(temporary, file);
  } catch (error) {
    if (descriptor !== null) {
      try {
        fs.closeSync(descriptor);
      } catch (_) {}
    }

    try {
      if (fs.existsSync(temporary)) {
        fs.unlinkSync(temporary);
      }
    } catch (_) {}

    throw error;
  }
}

function createBackup() {
  if (!fs.existsSync(FILE)) return;

  const temporary = createTemporaryPath(BACKUP);

  try {
    fs.copyFileSync(FILE, temporary);
    fs.renameSync(temporary, BACKUP);
  } catch (error) {
    try {
      if (fs.existsSync(temporary)) {
        fs.unlinkSync(temporary);
      }
    } catch (_) {}

    throw error;
  }
}

function load() {
  if (!fs.existsSync(FILE)) {
    database = clone(DEFAULT_DATA);
    saveSync();

    return database;
  }

  try {
    const content = fs.readFileSync(FILE, "utf8");
    const parsed = JSON.parse(content);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("A raiz do banco precisa ser um objeto JSON.");
    }

    database = normalize(parsed);

    return database;
  } catch (error) {
    console.error(
      "[GOJO STORAGE] Erro ao carregar data.json:",
      error
    );

    if (!fs.existsSync(BACKUP)) {
      throw new Error(
        "Banco inválido e nenhum backup disponível. " +
        "Os dados originais foram preservados."
      );
    }

    try {
      const backupContent = fs.readFileSync(
        BACKUP,
        "utf8"
      );

      const backupData = JSON.parse(backupContent);

      if (
        !backupData ||
        typeof backupData !== "object" ||
        Array.isArray(backupData)
      ) {
        throw new Error("O backup também possui formato inválido.");
      }

      database = normalize(backupData);

      console.log(
        "[GOJO STORAGE] Banco recuperado do backup."
      );

      saveSync();

      return database;
    } catch (backupError) {
      console.error(
        "[GOJO STORAGE] Falha ao recuperar backup:",
        backupError
      );

      throw new Error(
        "Não foi possível recuperar o banco de dados. " +
        "Os arquivos foram preservados para análise."
      );
    }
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
      createBackup();
    } catch (error) {
      console.error(
        "[GOJO STORAGE] Falha ao criar backup:",
        error
      );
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
    console.error(
      "[GOJO STORAGE] Erro na fila de salvamento:",
      error
    );
  });

  return operation;
}

async function flush() {
  await saveQueue;
  await save();

  return true;
}

function getServer(serverId) {
  if (!serverId) {
    throw new Error("ID do servidor não informado.");
  }

  const data = getData();

  if (!data.servers[serverId]) {
    data.servers[serverId] = {
      id: String(serverId),
      createdAt: new Date().toISOString(),
      settings: {}
    };
  }

  return data.servers[serverId];
}

function getUser(userId) {
  if (!userId) {
    throw new Error("ID do usuário não informado.");
  }

  const data = getData();

  if (!data.users[userId]) {
    data.users[userId] = {
      id: String(userId),
      createdAt: new Date().toISOString(),
      settings: {}
    };
  }

  return data.users[userId];
}

function getOrder(orderId) {
  if (!orderId) return null;

  return getData().orders[orderId] || null;
}

async function setOrder(orderId, order) {
  if (
    !orderId ||
    !order ||
    typeof order !== "object" ||
    Array.isArray(order)
  ) {
    throw new Error("Pedido inválido.");
  }

  getData().orders[orderId] = order;

  await save();

  return order;
}

async function removeOrder(orderId) {
  if (!orderId) return false;

  delete getData().orders[orderId];

  await save();

  return true;
}

function getGlobal() {
  return getData().global;
}

async function updateServer(serverId, updates) {
  if (
    !serverId ||
    !updates ||
    typeof updates !== "object" ||
    Array.isArray(updates)
  ) {
    throw new Error("Dados de servidor inválidos.");
  }

  const server = getServer(serverId);

  Object.assign(server, updates);

  await save();

  return server;
}

async function updateUser(userId, updates) {
  if (
    !userId ||
    !updates ||
    typeof updates !== "object" ||
    Array.isArray(updates)
  ) {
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
  flush,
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

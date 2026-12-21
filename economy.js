"use strict";

const crypto = require("crypto");
const storage = require("./storage");

const DEFAULT_SETTINGS = {
  enabled: true,
  currencyName: "ZCoins",
  dailyAmount: 250,
  startingBalance: 0,
  transferEnabled: true,
  maxBalance: 999999999999
};

const locks = new Map();

function getEconomy(guildId) {
  if (!guildId) {
    throw new Error("Servidor não identificado.");
  }

  const server = storage.getServer(guildId);
  if (!server.economy) {
    server.economy = {
      settings: { ...DEFAULT_SETTINGS },
      accounts: {},
      transactions: {}
    };
  }

  const economy = server.economy;

  economy.settings = {
    ...DEFAULT_SETTINGS,
    ...(economy.settings || {})
  };

  economy.accounts ||= {};
  economy.transactions ||= {};

  return economy;
}

function getAccount(guildId, userId) {
  if (!userId) {
    throw new Error("Usuário não identificado.");
  }

  const economy = getEconomy(guildId);
  if (!economy.accounts[userId]) {
    economy.accounts[userId] = {
      balance: economy.settings.startingBalance,
      dailyClaimedAt: null,
      createdAt: new Date().toISOString()
    };
  }

  return economy.accounts[userId];
}

function validateAmount(amount) {
  const value = Number(amount);

  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error("A quantidade precisa ser um número inteiro positivo.");
  }

  return value;
}

function createTransactionId() {
  return crypto.randomBytes(12).toString("hex");
}

function recordTransaction(guildId, details) {
  const economy = getEconomy(guildId);
  const id = createTransactionId();

  economy.transactions[id] = {
    id,
    ...details,
    createdAt: new Date().toISOString()
  };

  const entries = Object.entries(economy.transactions);
  if (entries.length > 1000) {
    entries
      .sort((a, b) =>
        new Date(a[1].createdAt) - new Date(b[1].createdAt)
      )
      .slice(0, entries.length - 1000)
      .forEach(([oldId]) => {
        delete economy.transactions[oldId];
      });
  }

  return id;
}

async function withLock(key, callback) {
  const previous = locks.get(key) || Promise.resolve();

  let release;

  const current = new Promise(resolve => {
    release = resolve;
  });

  locks.set(key, current);

  await previous;
  try {
    return await callback();
  } finally {
    release();

    if (locks.get(key) === current) {
      locks.delete(key);
    }
  }
}

function getBalance(guildId, userId) {
  const economy = getEconomy(guildId);
  const existed = Boolean(economy.accounts[userId]);
  const balance = getAccount(guildId, userId).balance;

  if (!existed) {
    storage.save().catch(error => {
      console.error("[GOJO ECONOMY] Falha ao salvar nova carteira:", error);
    });
  }

  return balance;
}

async function addCoins(guildId, userId, amount, reason = "Adição") {
  const value = validateAmount(amount);
  return withLock(`${guildId}:economy`, async () => {
    const economy = getEconomy(guildId);
    const account = getAccount(guildId, userId);
    const maximum = economy.settings.maxBalance;

    if (account.balance + value > maximum) {
      throw new Error("O saldo ultrapassaria o limite permitido.");
    }

    account.balance += value;

    const transactionId = recordTransaction(guildId, {
      type: "credit",
      userId,
      amount: value,
      reason: String(reason).slice(0, 200)
    });
    await storage.save();

    return {
      balance: account.balance,
      transactionId
    };
  });
}

async function removeCoins(guildId, userId, amount, reason = "Remoção") {
  const value = validateAmount(amount);

  return withLock(`${guildId}:economy`, async () => {
    const account = getAccount(guildId, userId);

    if (account.balance < value) {
      throw new Error("Saldo insuficiente.");
    }

    account.balance -= value;
    const transactionId = recordTransaction(guildId, {
      type: "debit",
      userId,
      amount: value,
      reason: String(reason).slice(0, 200)
    });

    await storage.save();

    return {
      balance: account.balance,
      transactionId
    };
  });
}

async function transfer(guildId, senderId, receiverId, amount) {
  const value = validateAmount(amount);

  if (!senderId || !receiverId || senderId === receiverId) {
    throw new Error("Destinatário inválido.");
  }

  const economy = getEconomy(guildId);

  if (!economy.settings.transferEnabled) {
    throw new Error("As transferências estão desativadas.");
  }

  const firstId = [senderId, receiverId].sort()[0];
  const secondId = [senderId, receiverId].sort()[1];

  return withLock(
    `${guildId}:economy`,
    async () => {
      const sender = getAccount(guildId, senderId);
      const receiver = getAccount(guildId, receiverId);

      if (sender.balance < value) {
        throw new Error("Você não possui saldo suficiente.");
      }

      if (
        receiver.balance + value >
        economy.settings.maxBalance
      ) {
        throw new Error("O destinatário atingiria o limite de saldo.");
      }

      sender.balance -= value;
      receiver.balance += value;

      const transactionId = recordTransaction(guildId, {
        type: "transfer",
        senderId,
        receiverId,
        amount: value,
        reason: "Transferência entre membros"
      });

      await storage.save();

      return {
        amount: value,
        senderBalance: sender.balance,
        receiverBalance: receiver.balance,
        transactionId
      };
    }
  );
}

async function claimDaily(guildId, userId) {
  return withLock(`${guildId}:economy`, async () => {
    const economy = getEconomy(guildId);
    const account = getAccount(guildId, userId);

    const now = Date.now();
    const cooldown = 24 * 60 * 60 * 1000;

    const lastClaim = account.dailyClaimedAt
      ? new Date(account.dailyClaimedAt).getTime()
      : 0;

    const remaining = cooldown - (now - lastClaim);
    if (remaining > 0) {
      return {
        claimed: false,
        remainingMs: remaining,
        balance: account.balance
      };
    }

    const amount = economy.settings.dailyAmount;

    if (account.balance + amount > economy.settings.maxBalance) {
      throw new Error("Seu saldo já está no limite permitido.");
    }

    account.balance += amount;
    account.dailyClaimedAt = new Date(now).toISOString();

    const transactionId = recordTransaction(guildId, {
      type: "daily",
      userId,
      amount,
      reason: "Recompensa diária"
    });

    await storage.save();

    return {
      claimed: true,
      amount,
      balance: account.balance,
      transactionId
    };
  });
}

function getLeaderboard(guildId, limit = 10) {
  const economy = getEconomy(guildId);

  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || 10, 100)
  );

  return Object.entries(economy.accounts)
    .map(([userId, account]) => ({
      userId,
      balance: Number(account.balance) || 0
    }))
    .sort((a, b) => b.balance - a.balance)
    .slice(0, safeLimit);
}

function getTransactions(guildId, userId, limit = 20) {
  const economy = getEconomy(guildId);

  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || 20, 100)
  );

  return Object.values(economy.transactions)
    .filter(transaction =>
      transaction.userId === userId ||
      transaction.senderId === userId ||
      transaction.receiverId === userId
    )
    .sort((a, b) =>
      new Date(b.createdAt) - new Date(a.createdAt)
    )
    .slice(0, safeLimit);
}

async function configureEconomy(guildId, changes = {}) {
  const economy = getEconomy(guildId);
  const settings = economy.settings;

  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    throw new Error("Configuração da economia inválida.");
  }

  const allowed = new Set([
    "enabled", "transferEnabled", "currencyName",
    "dailyAmount", "startingBalance", "maxBalance"
  ]);

  for (const key of Object.keys(changes)) {
    if (!allowed.has(key)) {
      throw new Error("Configuração não permitida: " + key);
    }
  }

  for (const key of ["enabled", "transferEnabled"]) {
    if (changes[key] !== undefined && typeof changes[key] !== "boolean") {
      throw new Error("Estado inválido para " + key + ".");
    }
  }

  if (changes.enabled !== undefined) {
    settings.enabled = changes.enabled;
  }

  if (changes.transferEnabled !== undefined) {
    settings.transferEnabled = changes.transferEnabled;
  }

  if (changes.currencyName !== undefined && typeof changes.currencyName !== "string") {
    throw new Error("Nome da moeda inválido.");
  }

  if (typeof changes.currencyName === "string") {
    const name = changes.currencyName.trim();

    if (!name || name.length > 30) {
      throw new Error("Nome da moeda inválido.");
    }

    settings.currencyName = name;
  }

  if (changes.dailyAmount !== undefined) {
    const amount = Number(changes.dailyAmount);

    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new Error("Valor diário inválido.");
    }

    settings.dailyAmount = amount;
  }

  if (changes.startingBalance !== undefined) {
    const amount = Number(changes.startingBalance);

    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new Error("Saldo inicial inválido.");
    }

    settings.startingBalance = amount;
  }

  if (changes.maxBalance !== undefined) {
    const amount = Number(changes.maxBalance);

    if (!Number.isSafeInteger(amount) || amount < 1) {
      throw new Error("Limite de saldo inválido.");
    }

    settings.maxBalance = amount;
  }

  await storage.save();

  return settings;
}

function getEconomyStatus(guildId) {
  const economy = getEconomy(guildId);

  return {
    ...economy.settings,
    registeredAccounts: Object.keys(economy.accounts).length,
    transactionCount: Object.keys(economy.transactions).length
  };
}

module.exports = {
  getEconomy,
  getAccount,
  getBalance,
  addCoins,
  removeCoins,
  transfer,
  claimDaily,
  getLeaderboard,
  getTransactions,
  configureEconomy,
  getEconomyStatus
};

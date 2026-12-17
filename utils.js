
"use strict";

const crypto = require("crypto");

function now() {
  return Date.now();
}

function createId(prefix = "gojo") {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
}

function sleep(ms) {
  const duration = Number(ms);

  if (!Number.isFinite(duration) || duration < 0) {
    throw new Error("Tempo de espera inválido.");
  }

  return new Promise(resolve => setTimeout(resolve, duration));
}

function truncate(value, maxLength = 100) {
  const text = String(value ?? "");
  const limit = Math.max(1, Number(maxLength) || 1);

  return text.length > limit
    ? `${text.slice(0, limit - 3)}...`
    : text;
}

function escapeMarkdown(value) {
  return String(value ?? "").replace(
    /([\\`*_{}[\]()#+\-.!|>~])/g,
    "\\$1"
  );
}

function formatDuration(ms) {
  let seconds = Math.max(0, Math.floor(Number(ms) / 1000));

  const days = Math.floor(seconds / 86400);
  seconds %= 86400;

  const hours = Math.floor(seconds / 3600);
  seconds %= 3600;

  const minutes = Math.floor(seconds / 60);
  seconds %= 60;

  const parts = [];

  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}min`);
  if (seconds || parts.length === 0) parts.push(`${seconds}s`);

  return parts.join(" ");
}

function formatDate(timestamp, locale = "pt-BR") {
  const date = new Date(Number(timestamp));

  if (Number.isNaN(date.getTime())) {
    return "Data inválida";
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo"
  }).format(date);
}

function isValidSnowflake(value) {
  return /^\d{17,20}$/.test(String(value));
}

function isValidHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

function randomInteger(min, max) {
  const minimum = Math.ceil(Number(min));
  const maximum = Math.floor(Number(max));

  if (
    !Number.isSafeInteger(minimum) ||
    !Number.isSafeInteger(maximum) ||
    maximum < minimum
  ) {
    throw new Error("Intervalo numérico inválido.");
  }

  return crypto.randomInt(minimum, maximum + 1);
}

function clone(value) {
  return structuredClone(value);
}

function safeJsonParse(value, fallback = null) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function chunkArray(array, size) {
  if (!Array.isArray(array)) return [];

  const chunkSize = Math.floor(Number(size));

  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new Error("Tamanho do grupo inválido.");
  }

  const result = [];

  for (let index = 0; index < array.length; index += chunkSize) {
    result.push(array.slice(index, index + chunkSize));
  }

  return result;
}

module.exports = {
  now,
  createId,
  sleep,
  truncate,
  escapeMarkdown,
  formatDuration,
  formatDate,
  isValidSnowflake,
  isValidHttpsUrl,
  randomInteger,
  clone,
  safeJsonParse,
  chunkArray
};

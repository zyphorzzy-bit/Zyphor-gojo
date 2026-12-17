
"use strict";

const crypto = require("crypto");
const storage = require("./storage");
const shop = require("./shop");

const API_BASE = "https://api.wyvipay.com.br/api/v2";

const MAX_CHARGE_CENTS = 100000;
const WEBHOOK_MAX_AGE_SECONDS = 300;

function getApiKey() {
  const key = process.env.WYVI_API_KEY;

  if (!key) {
    throw new Error("WYVI_API_KEY não configurada na hospedagem.");
  }

  if (!key.startsWith("wy_test_") &&
      !key.startsWith("wy_live_")) {
    throw new Error("Formato de chave Wyvi Pay inválido.");
  }

  return key;
}

function getWebhookSecret() {
  const secret = process.env.WYVI_WEBHOOK_SECRET;

  if (!secret || !secret.startsWith("whsec_")) {
    throw new Error("WYVI_WEBHOOK_SECRET não configurado.");
  }

  return secret;
}

function clean(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

function makeIdempotencyKey(orderId) {
  const safeId = String(orderId).replace(/[^a-zA-Z0-9._:-]/g, "");

  const key = `gojo-${safeId}`;

  if (key.length < 8 || key.length > 120) {
    throw new Error("Identificador do pedido inválido para cobrança.");
  }

  return key;
}

async function apiRequest(path, options = {}) {
  const apiKey = getApiKey();

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(options.idempotencyKey
        ? { "Idempotency-Key": options.idempotencyKey }
        : {})
    },
    body: options.body
      ? JSON.stringify(options.body)
      : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const raw = await response.text();

  let data;

  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("A Wyvi Pay retornou uma resposta inválida.");
  }

  if (!response.ok) {
    const error = new Error(
      clean(
        data.mensagem ||
        data.message ||
        data.codigo ||
        `Erro HTTP ${response.status}`,
        500
      )
    );

    error.status = response.status;
    error.code = data.codigo || null;
    error.details = data.detalhes || null;

    throw error;
  }

  return data;
}

async function createPixCharge(orderId) {
  const order = await storage.getOrder(orderId);

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  if (order.paymentStatus === "paid") {
    throw new Error("Este pedido já está pago.");
  }

  if (order.paymentStatus === "refunded" ||
      order.paymentStatus === "cancelled") {
    throw new Error("Este pedido não aceita novos pagamentos.");
  }

  if (!Number.isSafeInteger(order.totalCents) ||
      order.totalCents < 1 ||
      order.totalCents > MAX_CHARGE_CENTS) {
    throw new Error(
      "O valor precisa estar entre R$ 0,01 e R$ 1.000,00 por cobrança."
    );
  }

  if (order.wyvi?.txid) {
    return {
      orderId,
      txid: order.wyvi.txid,
      copyPaste: order.wyvi.copyPaste,
      qrCode: order.wyvi.qrCode,
      expiresAt: order.wyvi.expiresAt,
      reused: true
    };
  }

  const idempotencyKey = makeIdempotencyKey(order.id);

  const charge = await apiRequest("/cobrancas", {
    method: "POST",
    idempotencyKey,
    body: {
      valor_centavos: order.totalCents,
      meio: "pix",
      descricao: `Pedido Gojo ${order.id}`.slice(0, 140),
      referencia: order.id,
      expira_em_segundos: 1800
    }
  });

  if (!charge.txid ||
      !charge.pix?.copia_e_cola ||
      charge.valor_centavos !== order.totalCents ||
      charge.referencia !== order.id) {
    throw new Error("A resposta da cobrança não corresponde ao pedido.");
  }

  order.wyvi = {
    txid: charge.txid,
    chargeId: charge.id || null,
    copyPaste: charge.pix.copia_e_cola,
    qrCode: charge.pix.qrcode || null,
    expiresAt: charge.expira_em || null,
    createdAt: new Date().toISOString()
  };

  order.paymentProvider = "wyvipay";
  order.paymentStatus = "pending";
  order.status = "pending";

  await storage.setOrder(order.id, order);

  return {
    orderId,
    txid: charge.txid,
    copyPaste: charge.pix.copia_e_cola,
    qrCode: charge.pix.qrcode || null,
    expiresAt: charge.expira_em || null,
    reused: false
  };
}

function getHeader(headers, name) {
  if (!headers) return undefined;

  if (typeof headers.get === "function") {
    return headers.get(name);
  }

  const target = name.toLowerCase();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return Array.isArray(value) ? value[0] : value;
    }
  }

  return undefined;
}

function verifyWebhook(rawBody, headers) {
  try {
    const secret = getWebhookSecret();

    if (!Buffer.isBuffer(rawBody)) {
      return false;
    }

    const signature = getHeader(
      headers,
      "x-wyvi-assinatura"
    );

    const timestamp = getHeader(
      headers,
      "x-wyvi-carimbo"
    );

    const deliveryId = getHeader(
      headers,
      "x-wyvi-entrega"
    );

    const eventName = getHeader(
      headers,
      "x-wyvi-evento"
    );

    if (!signature ||
        !signature.startsWith("v1=") ||
        !timestamp ||
        !deliveryId ||
        !eventName) {
      return false;
    }

    if (!/^\d+$/.test(String(timestamp))) {
      return false;
    }

    const timestampNumber = Number(timestamp);

    const age = Math.abs(
      Math.floor(Date.now() / 1000) - timestampNumber
    );

    if (!Number.isFinite(age) ||
        age > WEBHOOK_MAX_AGE_SECONDS) {
      return false;
    }

    const receivedHex = signature.slice(3);

    if (!/^[a-f0-9]{64}$/i.test(receivedHex)) {
      return false;
    }

    const expected = crypto
      .createHmac("sha256", secret)
      .update(String(timestamp))
      .update(".")
      .update(rawBody)
      .digest();

    const received = Buffer.from(receivedHex, "hex");

    if (expected.length !== received.length) {
      return false;
    }

    return crypto.timingSafeEqual(expected, received);
  } catch {
    return false;
  }
}

function getPaymentDatabase() {
  const data = storage.getData();

  data.global ??= {};
  data.global.wyvi ??= {};
  data.global.wyvi.processedEvents ??= {};
  data.global.wyvi.failedEvents ??= {};

  return data.global.wyvi;
}

async function findOrderByReference(reference) {
  if (!reference) return null;

  return storage.getOrder(String(reference));
}

async function markEventProcessed(eventId, eventName) {
  const database = getPaymentDatabase();

  if (database.processedEvents[eventId]) {
    return false;
  }

  database.processedEvents[eventId] = {
    event: eventName,
    processedAt: new Date().toISOString()
  };

  const entries = Object.entries(database.processedEvents)
    .sort((a, b) =>
      new Date(b[1].processedAt) - new Date(a[1].processedAt)
    )
    .slice(0, 5000);

  database.processedEvents = Object.fromEntries(entries);

  await storage.save();

  return true;
}

async function removeFailedEvent(eventId, error) {
  const database = getPaymentDatabase();

  delete database.processedEvents[eventId];

  database.failedEvents[eventId] = {
    message: clean(error?.message || "Erro desconhecido"),
    failedAt: new Date().toISOString()
  };

  await storage.save();
}

async function markPaymentExpired(order) {
  if (!order || order.paymentStatus === "paid") {
    return false;
  }

  order.paymentStatus = "expired";
  order.status = "expired";

  await storage.setOrder(order.id, order);

  return true;
}

async function handlePaymentEvent(event, client) {
  const data = event.dados || {};

  if (event.evento === "cobranca.paga") {
    const order = await findOrderByReference(data.referencia);

    if (!order) {
      throw new Error("Pedido correspondente não encontrado.");
    }

    if (order.paymentStatus === "paid") {
      return {
        success: true,
        duplicatePayment: true
      };
    }

    if (order.paymentProvider !== "wyvipay" ||
        !order.wyvi?.txid ||
        order.wyvi.txid !== data.txid) {
      throw new Error("Identificador da cobrança não corresponde ao pedido.");
    }

    if (data.valor_centavos !== order.totalCents) {
      throw new Error("O valor recebido não corresponde ao pedido.");
    }

    if (data.referencia !== order.id) {
      throw new Error("Referência de pagamento inválida.");
    }

    order.paymentStatus = "paid";
    order.status = "paid";
    order.paidAt = data.pago_em || new Date().toISOString();
    order.providerReference = data.txid;
    order.deliveryStatus = "pending";

    await storage.setOrder(order.id, order);

    const canDeliverAutomatically = order.items.every(
      item => ["digital", "role"].includes(item.type)
    );

    if (canDeliverAutomatically && client) {
      await shop.deliverOrder(client, order.id);
    } else {
      order.deliveryStatus = "manual_required";
      await storage.setOrder(order.id, order);
    }

    return {
      success: true,
      orderId: order.id,
      paymentStatus: "paid",
      deliveryStatus: order.deliveryStatus
    };
  }

  if (event.evento === "cobranca.expirada" ||
      event.evento === "cobranca.cancelada") {
    const order = await findOrderByReference(data.referencia);

    if (!order) return { ignored: true };

    if (order.wyvi?.txid !== data.txid) {
      throw new Error("Cobrança não corresponde ao pedido.");
    }

    await markPaymentExpired(order);

    return {
      success: true,
      orderId: order.id,
      paymentStatus: "expired"
    };
  }

  if (event.evento === "cobranca.estornada") {
    const order = await findOrderByReference(data.referencia);

    if (!order) return { ignored: true };

    if (order.wyvi?.txid !== data.txid) {
      throw new Error("Cobrança não corresponde ao pedido.");
    }

    order.paymentStatus = "refunded";
    order.status = "refunded";
    order.refundedAt = new Date().toISOString();

    await storage.setOrder(order.id, order);

    return {
      success: true,
      orderId: order.id,
      paymentStatus: "refunded"
    };
  }

  return {
    success: true,
    ignored: true
  };
}

async function processWebhook(rawBody, headers, client) {
  if (!verifyWebhook(rawBody, headers)) {
    return {
      status: 401,
      body: { error: "Assinatura inválida." }
    };
  }

  let event;

  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return {
      status: 400,
      body: { error: "JSON inválido." }
    };
  }

  const deliveryId = getHeader(
    headers,
    "x-wyvi-entrega"
  );

  const headerEvent = getHeader(
    headers,
    "x-wyvi-evento"
  );

  if (!event.id ||
      event.id !== deliveryId ||
      !event.evento ||
      event.evento !== headerEvent ||
      !event.dados) {
    return {
      status: 400,
      body: { error: "Evento inválido." }
    };
  }

  const database = getPaymentDatabase();

  if (database.processedEvents[event.id]) {
    return {
      status: 200,
      body: { received: true, duplicate: true }
    };
  }

  try {
    await markEventProcessed(event.id, event.evento);

    await handlePaymentEvent(event, client);

    const failed = getPaymentDatabase().failedEvents;

    delete failed[event.id];

    await storage.save();

    return {
      status: 200,
      body: { received: true }
    };
  } catch (error) {
    await removeFailedEvent(event.id, error);

    console.error("[GOJO WYVI WEBHOOK]", error);

    return {
      status: 500,
      body: { error: "Falha ao processar o evento." }
    };
  }
}

async function handleWebhookRequest(req, res, client) {
  const rawBody = req.body;

  if (!Buffer.isBuffer(rawBody)) {
    return res.status(400).json({
      error: "O endpoint precisa receber o corpo original da requisição."
    });
  }

  const result = await processWebhook(
    rawBody,
    req.headers,
    client
  );

  return res.status(result.status).json(result.body);
}

module.exports = {
  createPixCharge,
  verifyWebhook,
  processWebhook,
  handleWebhookRequest,
  handlePaymentEvent,
  apiRequest
};


"use strict";

const crypto = require("crypto");
const QRCode = require("qrcode");
const storage = require("./storage");
const shop = require("./shop");
const plans = require("./plans");

const API_BASE = "https://api.wyvipay.com.br/api/v2";
const MAX_CHARGE_CENTS = 100000;
const WEBHOOK_MAX_AGE_SECONDS = 300;
const PROCESSING_TIMEOUT_MS = 2 * 60 * 1000;

function getApiKey() {
  const key = process.env.WYVI_API_KEY;

  if (!key) throw new Error("WYVI_API_KEY não configurada na hospedagem.");
  if (!key.startsWith("wy_test_") && !key.startsWith("wy_live_")) {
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
  if (value == null) return "";
  if (typeof value === "string") return value.trim().slice(0, max);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map(item => clean(item, max)).filter(Boolean).join(" · ").slice(0, max);
  }
  if (typeof value === "object") {
    for (const key of ["message", "mensagem", "error_description", "description", "detail", "detalhes", "erro", "error", "msg", "title", "code", "codigo", "errors"]) {
      if (value[key] != null && value[key] !== value) {
        const message = clean(value[key], max);
        if (message && message !== "[object Object]") return message;
      }
    }
    try {
      const serialized = JSON.stringify(value);
      if (serialized && serialized !== "{}") return serialized.slice(0, max);
    } catch {}
    return "A Wyvi Pay retornou um objeto de erro sem detalhes legíveis.";
  }
  return String(value).slice(0, max);
}
function makeIdempotencyKey(orderId) {
  const id = clean(orderId, 80).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!id) throw new Error("ID do pedido inválido.");
  return `gojo-${id}`.slice(0, 120);
}

async function apiRequest(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method: options.method || "GET",
      headers: {
        Authorization: `Bearer ${getApiKey()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.idempotencyKey
          ? { "Idempotency-Key": options.idempotencyKey }
          : {}),
        ...(options.headers || {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal
    });

    const text = await response.text();
    let data = {};

    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      const excerpt = clean(text, 350);
      const error = new Error(`Wyvi Pay HTTP ${response.status}: resposta não veio em JSON. ${excerpt}`);
      error.httpStatus = response.status;
      error.providerCode = "invalid_json";
      throw error;
    }

    if (!response.ok) {
      const rawError = data.message ?? data.mensagem ?? data.erro ?? data.error ??
        data.detail ?? data.details ?? data.errors ?? data;
      const providerError = clean(rawError, 450) ||
        `A Wyvi Pay recusou a cobrança (HTTP ${response.status}).`;
      const providerCode = clean(data.code ?? data.codigo ?? data.error_code ?? data.tipo ?? "", 100);
      let safeResponse = "";
      try {
        safeResponse = JSON.stringify(data).slice(0, 1200);
      } catch {
        safeResponse = clean(data, 1200);
      }
      console.error("[WYVI API] Cobrança recusada:", {
        status: response.status,
        providerCode: providerCode || null,
        message: providerError,
        response: safeResponse || "(resposta vazia)"
      });
      const error = new Error(`Wyvi Pay HTTP ${response.status}${providerCode ? ` [${providerCode}]` : ""}: ${providerError}`);
      error.httpStatus = response.status;
      error.providerCode = providerCode || null;
      throw error;
    }

    return data;
  } finally {
    clearTimeout(timeout);
  }
}

async function createPixCharge(orderId) {
  const order = await storage.getOrder(orderId);

  if (!order) throw new Error("Pedido não encontrado.");
  if (order.paymentStatus === "paid") {
    throw new Error("Este pedido já foi pago.");
  }

  if (
    ["cancelled", "refunded", "expired"].includes(order.paymentStatus) ||
    ["cancelled", "refunded", "expired"].includes(order.status)
  ) {
    throw new Error("Este pedido não pode receber outro pagamento.");
  }

  if (
    !Number.isSafeInteger(order.totalCents) ||
    order.totalCents < 1 ||
    order.totalCents > MAX_CHARGE_CENTS
  ) {
    throw new Error("Valor do pedido inválido.");
  }

  if (order.wyvi?.txid && order.wyvi?.pixCode) {
    return {
      orderId: order.id,
      txid: order.wyvi.txid,
      pixCode: order.wyvi.pixCode,
      qrCode: order.wyvi.qrCode || await QRCode.toDataURL(order.wyvi.pixCode, { errorCorrectionLevel: "M", margin: 2, width: 320 }),
      expiresAt: order.wyvi.expiresAt || null
    };
  }

  if (order.wyvi?.txid) {
    throw new Error(
      "Já existe uma cobrança para este pedido, mas os dados Pix estão incompletos. Verifique a cobrança antes de tentar novamente."
    );
  }

  const result = await apiRequest("/cobrancas", {
    method: "POST",
    idempotencyKey: makeIdempotencyKey(order.id),
    body: {
      valor_centavos: order.totalCents,
      meio: "pix",
      descricao: `Pedido Gojo ${order.id}`,
      referencia: order.id,
      expira_em_segundos: 300
    }
  });

  const charge = result.cobranca || result.data || result;
  const pix = charge.pix || {};
  const txid = clean(charge.txid, 150);
  const pixCode = clean(
    pix.copia_e_cola || charge.copia_e_cola,
    5000
  );

  if (!txid || !pixCode) {
    throw new Error("A Wyvi Pay não retornou os dados completos do Pix.");
  }

  if (
    charge.valor_centavos !== undefined &&
    Number(charge.valor_centavos) !== order.totalCents
  ) {
    throw new Error("O valor retornado pela Wyvi Pay não corresponde ao pedido.");
  }

  if (
    charge.referencia &&
    String(charge.referencia) !== String(order.id)
  ) {
    throw new Error("A referência retornada pela Wyvi Pay não corresponde ao pedido.");
  }

  const qrPayload = pix.qr_code || pix.qrcode || pix.qr_code_base64 || charge.qr_code || charge.qrcode || null;
  let qrCode = null;
  if (typeof qrPayload === "string" && qrPayload.trim()) {
    qrCode = qrPayload.startsWith("data:image/") ? qrPayload : `data:image/png;base64,${qrPayload}`;
  } else {
    qrCode = await QRCode.toDataURL(pixCode, { errorCorrectionLevel: "M", margin: 2, width: 320 });
  }

  order.wyvi = {
    txid,
    pixCode,
    qrCode,
    expiresAt: charge.expira_em || charge.expires_at || null,
    createdAt: new Date().toISOString()
  };

  order.paymentProvider = "wyvipay";
  order.paymentStatus = "pending";
  order.status = "pending";

  await storage.setOrder(order.id, order);

  return {
    orderId: order.id,
    txid,
    pixCode,
    qrCode,
    expiresAt: order.wyvi.expiresAt
  };
}

function getHeader(headers, name) {
  if (!headers) return null;

  if (typeof headers.get === "function") return headers.get(name);

  const key = Object.keys(headers).find(
    item => item.toLowerCase() === name.toLowerCase()
  );

  const value = key ? headers[key] : null;
  return Array.isArray(value) ? value[0] : value;
}

function safeEqual(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));

  return first.length === second.length &&
    crypto.timingSafeEqual(first, second);
}

function verifyWebhook(rawBody, headers) {
  const secret = getWebhookSecret();

  if (!Buffer.isBuffer(rawBody)) {
    throw new Error("O corpo original do webhook precisa ser um Buffer.");
  }

  const signature = getHeader(headers, "x-wyvi-assinatura");
  const timestamp = getHeader(headers, "x-wyvi-carimbo");
  const deliveryId = getHeader(headers, "x-wyvi-entrega");
  const eventName = getHeader(headers, "x-wyvi-evento");

  if (!signature || !timestamp || !deliveryId || !eventName) {
    throw new Error("Cabeçalhos obrigatórios do webhook ausentes.");
  }

  if (!String(signature).startsWith("v1=")) {
    throw new Error("Formato de assinatura inválido.");
  }

  const timestampNumber = Number(timestamp);

  if (!Number.isFinite(timestampNumber)) {
    throw new Error("Carimbo de data do webhook inválido.");
  }

  const age = Math.abs(
    Math.floor(Date.now() / 1000) - timestampNumber
  );

  if (age > WEBHOOK_MAX_AGE_SECONDS) {
    throw new Error("Webhook expirado.");
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, "utf8"),
    rawBody
  ]);
  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");

  const received = String(signature).slice(3);

  if (!safeEqual(expected, received)) {
    throw new Error("Assinatura do webhook inválida.");
  }

  return {
    deliveryId: clean(deliveryId, 200),
    eventName: clean(eventName, 150)
  };
}

function getPaymentDatabase() {
  const database = storage.getPaymentDatabase();

  database.processedEvents ??= {};
  database.failedEvents ??= {};
  database.processingEvents ??= {};

  return database;
}

async function findOrderByReference(reference) {
  if (!reference) return null;
  return storage.getOrder(String(reference));
}

async function markEventProcessed(eventId, eventName) {
  const database = getPaymentDatabase();

  database.processedEvents[eventId] = {
    eventName,
    processedAt: new Date().toISOString()
  };

  delete database.processingEvents[eventId];
  delete database.failedEvents[eventId];

  const entries = Object.entries(database.processedEvents);

  if (entries.length > 5000) {
    entries
      .sort((a, b) =>
        String(a[1].processedAt).localeCompare(
          String(b[1].processedAt)
        )
      )
      .slice(0, entries.length - 5000)
      .forEach(([id]) => delete database.processedEvents[id]);
  }

  await storage.save();
}

async function claimEvent(eventId, eventName) {
  const database = getPaymentDatabase();

  if (database.processedEvents[eventId]) return false;

  const current = database.processingEvents[eventId];

  if (current?.startedAt) {
    const startedAt = new Date(current.startedAt).getTime();

    if (
      Number.isFinite(startedAt) &&
      Date.now() - startedAt < PROCESSING_TIMEOUT_MS
    ) {
      return false;
    }
  }

  database.processingEvents[eventId] = {
    eventName,
    startedAt: new Date().toISOString()
  };

  await storage.save();
  return true;
}

async function removeFailedEvent(eventId, error) {
  const database = getPaymentDatabase();

  delete database.processingEvents[eventId];

  database.failedEvents[eventId] = {
    error: clean(error?.message || error, 1000),
    failedAt: new Date().toISOString()
  };

  await storage.save();
}

async function markPaymentExpired(order) {
  if (!order || order.paymentStatus === "paid") return false;

  order.paymentStatus = "expired";
  order.status = "expired";
  order.expiredAt = new Date().toISOString();

  await storage.setOrder(order.id, order);
  return true;
}


async function assignVipRole(order, client) {
  const serverConfig = storage.getServer(String(order.guildId));
  const planRoleId = String(serverConfig.planRoleId || "");
  if (!planRoleId) {
    order.roleDeliveryStatus = "not_configured";
    await storage.setOrder(order.id, order);
    return "not_configured";
  }
  if (order.roleDeliveryStatus === "assigned") return "assigned";
  try {
    if (!client) throw new Error("Gojo indisponível para atribuir o cargo.");
    const guild = await client.guilds.fetch(String(order.guildId));
    await guild.roles.fetch().catch(() => null);
    const role = guild.roles.cache.get(planRoleId);
    if (!role || role.managed) throw new Error("O cargo configurado não existe ou é gerenciado.");
    const me = guild.members.me || await guild.members.fetchMe();
    if (!me.permissions.has("ManageRoles") || role.position >= me.roles.highest.position) throw new Error("O Gojo não tem hierarquia/permissão para atribuir o cargo.");
    const member = await guild.members.fetch(String(order.userId));
    if (!member.roles.cache.has(planRoleId)) await member.roles.add(planRoleId, "Plano VIP confirmado via Wyvi Pay");
    order.roleDeliveryStatus = "assigned";
    order.roleAssignedAt = new Date().toISOString();
    delete order.roleDeliveryError;
  } catch (roleError) {
    order.roleDeliveryStatus = "pending";
    order.roleDeliveryError = String(roleError.message || roleError).slice(0, 300);
    console.error("[GOJO VIP ROLE]", order.guildId, order.userId, roleError.message);
  }
  await storage.setOrder(order.id, order);
  return order.roleDeliveryStatus;
}

async function retryPendingVipRoles(client) {
  if (!client) return 0;
  const orders = Object.values(storage.getData().orders || {}).filter(order =>
    order && order.type === "vip" && order.paymentStatus === "paid" &&
    order.vipActivated === true && order.roleDeliveryStatus === "pending"
  );
  let completed = 0;
  for (const order of orders) {
    const status = await assignVipRole(order, client);
    if (status === "assigned" || status === "not_configured") {
      order.deliveryStatus = "delivered";
      order.deliveredAt = order.deliveredAt || new Date().toISOString();
      delete order.deliveryError;
      await storage.setOrder(order.id, order);
      completed += 1;
    }
  }
  return completed;
}

async function retryPendingShopDeliveries(client) {
  if (!client) return 0;
  const orders = Object.values(storage.getData().orders || {}).filter(order =>
    order && order.type !== "vip" && order.paymentStatus === "paid" &&
    order.deliveryStatus !== "delivered" && Array.isArray(order.items) &&
    order.items.some(item => ["digital", "role"].includes(String(item.type || "").toLowerCase()))
  );
  let completed = 0;
  for (const order of orders) {
    try {
      const result = await shop.deliverOrder(client, order.id);
      if (result.deliveryStatus === "delivered") completed += 1;
    } catch (error) {
      console.error("[GOJO SHOP RETRY]", order.id, error.message || error);
    }
  }
  return completed;
}

async function handlePaymentEvent(event, client) {
  const data = event.dados || event.data || {};

  if (event.evento === "cobranca.paga") {
    const order = await findOrderByReference(data.referencia);

    if (!order) throw new Error("Pedido correspondente não encontrado.");

    if (
      order.paymentProvider !== "wyvipay" ||
      !order.wyvi?.txid ||
      order.wyvi.txid !== data.txid
    ) {
      throw new Error("Identificador da cobrança não corresponde ao pedido.");
    }

    if (
      Number(data.valor_centavos) !== order.totalCents ||
      String(data.referencia) !== String(order.id)
    ) {
      throw new Error("Valor ou referência do pagamento inválido.");
    }

    // A cobrança só libera o pedido se o pagamento ocorreu dentro dos 5 minutos.
    const createdAt = new Date(order.wyvi.createdAt || order.createdAt).getTime();
    const providerExpiry = new Date(order.wyvi.expiresAt || "").getTime();
    const paidAtValue = data.pago_em || data.paid_at || new Date().toISOString();
    const paidAtMs = new Date(paidAtValue).getTime();
    const deadline = Number.isFinite(providerExpiry) && providerExpiry > 0
      ? providerExpiry
      : createdAt + 300000;

    if (!Number.isFinite(createdAt) || !Number.isFinite(paidAtMs) || paidAtMs > deadline) {
      order.paymentStatus = "expired";
      order.status = "expired";
      order.expiredAt = order.expiredAt || new Date().toISOString();
      order.latePaymentReceived = true;
      order.latePaymentAt = Number.isFinite(paidAtMs) ? new Date(paidAtMs).toISOString() : new Date().toISOString();
      order.latePaymentTxid = data.txid;
      order.deliveryStatus = "manual_review";
      await storage.setOrder(order.id, order);
      return { success: true, orderId: order.id, paymentStatus: "expired", latePaymentReceived: true, deliveryStatus: "manual_review" };
    }

    if (order.paymentStatus !== "paid") {
      order.paymentStatus = "paid";
      order.status = "paid";
      order.paidAt = new Date(paidAtMs).toISOString();
      order.providerReference = data.txid;
      order.deliveryStatus = "pending";
      await storage.setOrder(order.id, order);
    }

    // PEDIDO VIP: ativa o plano no servidor após confirmação do Pix.
    if (order.type === "vip") {
      if (!/^\d{17,20}$/.test(String(order.guildId || ""))) {
        throw new Error("Servidor do pedido VIP inválido.");
      }

      if (![30, 365].includes(Number(order.planDays))) {
        throw new Error("Duração do plano VIP inválida.");
      }

      if (!order.vipActivated) {
        const server = storage.getServer(String(order.guildId));
        const alreadyActivatedForThisOrder =
          server.plan?.id === "vip" &&
          String(server.plan.reference || "") === String(order.id);

        if (!alreadyActivatedForThisOrder) {
          await plans.setServerPlan(order.guildId, "vip", {
            days: Number(order.planDays),
            source: "wyvipay",
            updatedBy: order.userId,
            reference: order.id
          });
        }

        order.vipActivated = true;
        order.vipActivatedAt = order.vipActivatedAt || new Date().toISOString();
        await storage.setOrder(order.id, order);
      }

      const roleStatus = await assignVipRole(order, client);

      // The plan may be active while role assignment is still pending.
      // Do not mark the order fully delivered until role assignment succeeds.
      order.deliveryStatus = roleStatus === "pending" ? "role_pending" : "delivered";
      if (order.deliveryStatus === "delivered") {
        order.deliveredAt = order.deliveredAt || new Date().toISOString();
        delete order.deliveryError;
      } else {
        order.deliveryError = order.roleDeliveryError || "Atribuição do cargo pendente.";
      }

      await storage.setOrder(order.id, order);

      return {
        success: true,
        orderId: order.id,
        paymentStatus: "paid",
        deliveryStatus: order.deliveryStatus,
        roleDeliveryStatus: roleStatus,
        plan: "vip",
        planDays: order.planDays
      };
    }

    // PEDIDO DA LOJA: mantém o sistema de entrega existente.
    if (order.deliveryStatus === "delivered") {
      return {
        success: true,
        duplicatePayment: true,
        deliveryStatus: "delivered"
      };
    }

    const canDeliverAutomatically =
      Array.isArray(order.items) &&
      order.items.length > 0 &&
      order.items.every(item =>
        ["digital", "role"].includes(item.type)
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

  if (
    event.evento === "cobranca.expirada" ||
    event.evento === "cobranca.cancelada"
  ) {
    const order = await findOrderByReference(data.referencia);

    if (!order) return { ignored: true };
    if (order.wyvi?.txid !== data.txid) {
      throw new Error("Cobrança não corresponde ao pedido.");
    }

    await markPaymentExpired(order);

    return {
      success: true,
      orderId: order.id,
      paymentStatus: order.paymentStatus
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

    // Só remove o VIP se ele ainda pertencer a este pedido.
    if (order.type === "vip" && order.vipActivated) {
      const currentPlan = plans.getServerPlan(order.guildId);
      const server = storage.getServer(String(order.guildId));

      if (
        currentPlan.id === "vip" &&
        String(server.plan?.reference || "") === String(order.id)
      ) {
        await plans.removeServerPlan(order.guildId, {
          source: "wyvipay_refund",
          updatedBy: "wyvipay"
        });
      }
    }

    await storage.setOrder(order.id, order);

    return {
      success: true,
      orderId: order.id,
      paymentStatus: "refunded"
    };
  }

  return { success: true, ignored: true };
}

async function processWebhook(rawBody, headers, client) {
  let verified;

  try {
    verified = verifyWebhook(rawBody, headers);
  } catch (error) {
    return {
      status: 401,
      body: {
        success: false,
        error: clean(error.message, 300)
      }
    };
  }

  let event;

  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return {
      status: 400,
      body: {
        success: false,
        error: "JSON do webhook inválido."
      }
    };
  }

  const eventId = clean(event.id, 200);
  const eventName = clean(event.evento, 150);

  if (
    !eventId ||
    !eventName ||
    eventId !== verified.deliveryId ||
    eventName !== verified.eventName ||
    !(event.dados || event.data)
  ) {
    return {
      status: 400,
      body: {
        success: false,
        error: "Dados do webhook não correspondem aos cabeçalhos."
      }
    };
  }

  const database = getPaymentDatabase();

  if (database.processedEvents[eventId]) {
    return {
      status: 200,
      body: { success: true, duplicate: true }
    };
  }

  const claimed = await claimEvent(eventId, eventName);

  if (!claimed) {
    const latest = getPaymentDatabase();

    if (latest.processedEvents[eventId]) {
      return {
        status: 200,
        body: { success: true, duplicate: true }
      };
    }

    return {
      status: 503,
      body: {
        success: false,
        retry: true,
        error: "Evento já está sendo processado."
      }
    };
  }

  try {
    const result = await handlePaymentEvent(event, client);
    await markEventProcessed(eventId, eventName);

    return {
      status: 200,
      body: { success: true, result }
    };
  } catch (error) {
    console.error("[GOJO PAYMENTS] Erro no webhook:", error);
    await removeFailedEvent(eventId, error);

    return {
      status: 500,
      body: {
        success: false,
        retry: true,
        error: "Falha ao processar pagamento."
      }
    };
  }
}

async function handleWebhookRequest(req, res, client) {
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({
      success: false,
      error: "O webhook precisa receber o corpo original da requisição."
    });
  }

  const result = await processWebhook(
    req.body,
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
  assignVipRole,
  retryPendingVipRoles,
  retryPendingShopDeliveries,
  apiRequest
};

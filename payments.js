
"use strict";

const crypto = require("crypto");
const QRCode = require("qrcode");
const storage = require("./storage");
const shop = require("./shop");
const plans = require("./plans");

const API_BASE = "https://a4ther.com/api/v1";
const MIN_CHARGE_CENTS = 100;
const MAX_CHARGE_CENTS = 300000;
const WEBHOOK_MAX_AGE_SECONDS = 300;
const PROCESSING_TIMEOUT_MS = 2 * 60 * 1000;

function getApiKey() {
  const key = process.env.A4THERPAY_API_KEY;
  if (!key) throw new Error("A4THERPAY_API_KEY não configurada na hospedagem.");
  if (!key.startsWith("a4ther_test_") && !key.startsWith("a4ther_live_")) {
    throw new Error("Formato de chave A4therPay inválido.");
  }
  return key;
}

function getWebhookSecret() {
  const secret = process.env.A4THERPAY_WEBHOOK_SECRET;
  if (!secret || !secret.startsWith("whsec_")) {
    throw new Error("A4THERPAY_WEBHOOK_SECRET não configurado.");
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
    return "A A4therPay retornou um objeto de erro sem detalhes legíveis.";
  }
  return String(value).slice(0, max);
}
function makeIdempotencyKey(orderId) {
  const id = clean(orderId, 80).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!id) throw new Error("ID do pedido inválido.");
  // Chave UUID determinística: a mesma ordem reutiliza a mesma chave em retries.
  const bytes = crypto.createHash("sha1")
    .update("zyphor-gojo-a4therpay:" + id)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" +
    hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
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
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        ...(options.headers || {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal
    });
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; }
    catch {
      const error = new Error(`A4therPay HTTP ${response.status}: resposta não veio em JSON. ${clean(raw, 350)}`);
      error.httpStatus = response.status;
      error.providerCode = "invalid_json";
      throw error;
    }
    if (!response.ok) {
      const message = clean(data.message ?? data.error ?? data.detail ?? data.errors ?? data, 450);
      const code = clean(data.code ?? data.error_code ?? "", 100);
      console.error("[A4THERPAY API]", { status: response.status, code: code || null, message });
      const error = new Error(`A4therPay HTTP ${response.status}${code ? ` [${code}]` : ""}: ${message || "Cobrança recusada."}`);
      error.httpStatus = response.status;
      error.providerCode = code || null;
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
  if (order.paymentStatus === "paid") throw new Error("Este pedido já foi pago.");
  if (["cancelled", "refunded", "expired"].includes(order.paymentStatus) ||
      ["cancelled", "refunded", "expired"].includes(order.status)) {
    throw new Error("Este pedido não pode receber outro pagamento.");
  }
  if (!Number.isSafeInteger(order.totalCents) ||
      order.totalCents < MIN_CHARGE_CENTS || order.totalCents > MAX_CHARGE_CENTS) {
    throw new Error("Valor do pedido inválido para a A4therPay (mínimo R$ 1,00 e máximo R$ 3.000,00).");
  }
  if (order.a4therpay?.chargeId && order.a4therpay?.pixCode) {
    // Gera e persiste o QR quando a cobrança antiga só possui o copia e cola.
    if (!order.a4therpay.qrCode) {
      order.a4therpay.qrCode = await QRCode.toDataURL(order.a4therpay.pixCode, {
        errorCorrectionLevel: "H",
        margin: 2,
        width: 400
      });
      await storage.setOrder(order.id, order);
    }
    return {
      orderId: order.id,
      txid: order.a4therpay.chargeId,
      pixCode: order.a4therpay.pixCode,
      qrCode: order.a4therpay.qrCode,
      expiresAt: order.a4therpay.expiresAt || null
    };
  }
  if (order.a4therpay?.chargeId) {
    throw new Error("Já existe uma cobrança A4therPay para este pedido, mas os dados Pix estão incompletos. Verifique a cobrança antes de tentar novamente.");
  }

  const result = await apiRequest("/charges/", {
    method: "POST",
    idempotencyKey: makeIdempotencyKey(order.id),
    body: {
      amount_cents: order.totalCents,
      description: `Pedido Gojo ${order.id}`,
      expires_in_seconds: 300,
      metadata: { order_id: String(order.id), order_type: String(order.type || "vip") }
    }
  });
  const charge = result.charge || result.data || result;
  const chargeId = clean(charge.id, 150);
  const pixCode = clean(charge.pix_copy_paste || charge.qr_code, 5000);
  if (!chargeId || !pixCode) throw new Error("A4therPay não retornou o identificador e o código Pix.");
  // A A4therPay documenta amount_cents como valor oficial em centavos.
  // Não comparar o campo genérico "amount", que pode vir em reais e gerar falso positivo.
  const returnedAmountCents = charge.amount_cents;
  if (returnedAmountCents !== undefined &&
      (!Number.isSafeInteger(Number(returnedAmountCents)) ||
       Number(returnedAmountCents) !== order.totalCents)) {
    console.error("[A4THERPAY AMOUNT MISMATCH]", {
      orderId: order.id,
      expectedCents: order.totalCents,
      returnedCents: returnedAmountCents
    });
    throw new Error("O valor retornado pela A4therPay não corresponde ao pedido.");
  }
  const qrPayload = charge.pix_qr_code || charge.pix_qr_code_image_url || charge.qr_code_image_url || null;
  let qrCode = null;
  if (typeof qrPayload === "string" && qrPayload.trim()) {
    if (/^https:\/\//i.test(qrPayload)) qrCode = qrPayload;
    else qrCode = qrPayload.startsWith("data:image/") ? qrPayload : `data:image/png;base64,${qrPayload}`;
  } else {
    qrCode = await QRCode.toDataURL(pixCode, { errorCorrectionLevel: "M", margin: 2, width: 320 });
  }
  order.a4therpay = {
    chargeId,
    pixCode,
    qrCode,
    expiresAt: charge.expires_at || null,
    createdAt: new Date().toISOString()
  };
  order.paymentProvider = "a4therpay";
  order.paymentStatus = "pending";
  order.status = "pending";
  await storage.setOrder(order.id, order);
  return { orderId: order.id, txid: chargeId, pixCode, qrCode, expiresAt: order.a4therpay.expiresAt };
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
  if (!Buffer.isBuffer(rawBody)) throw new Error("O corpo original do webhook precisa ser um Buffer.");
  const signature = getHeader(headers, "X-A4therPay-Signature");
  const timestamp = getHeader(headers, "X-A4therPay-Timestamp");
  const deliveryId = getHeader(headers, "X-A4therPay-Delivery-Id");
  const eventName = getHeader(headers, "X-A4therPay-Event");
  if (!signature || !timestamp || !deliveryId || !eventName) {
    throw new Error("Cabeçalhos obrigatórios do webhook A4therPay ausentes.");
  }
  if (!String(signature).startsWith("v1=")) throw new Error("Formato de assinatura A4therPay inválido.");
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) throw new Error("Carimbo de data do webhook inválido.");
  const now = Math.floor(Date.now() / 1000);
  if (timestampNumber > now + 60 || now - timestampNumber > WEBHOOK_MAX_AGE_SECONDS) {
    throw new Error("Webhook expirado ou com horário inválido.");
  }
  const expected = crypto.createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), rawBody]))
    .digest("hex");
  if (!safeEqual(expected, String(signature).slice(3))) throw new Error("Assinatura do webhook inválida.");
  return { deliveryId: clean(deliveryId, 200), eventName: clean(eventName, 150) };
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
    if (!member.roles.cache.has(planRoleId)) await member.roles.add(planRoleId, "Plano VIP confirmado via A4therPay");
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
  const eventName = clean(event.event, 150);
  const supportedEvents = new Set(["charge.paid", "charge.expired", "charge.cancelled", "charge.failed", "charge.refunded"]);
  if (!supportedEvents.has(eventName)) {
    return { ignored: true, eventName };
  }
  const charge =
    event.charge ||
    event.data?.charge ||
    event.data?.object ||
    event.data ||
    {};
  const metadata =
    charge.metadata ||
    event.metadata ||
    event.data?.metadata ||
    event.data?.charge?.metadata ||
    event.data?.object?.metadata ||
    {};
  const orderId =
    metadata.order_id ||
    metadata.orderId ||
    charge.order_id ||
    event.order_id ||
    event.data?.order_id;

  // Alguns formatos de webhook omitem metadata, embora o ID da cobrança
  // continue presente. Nesse caso, localiza o pedido pelo chargeId já salvo.
  let order = orderId ? await findOrderByReference(orderId) : null;
  if (!order && charge.id) {
    order = Object.values(storage.getData().orders || {}).find(candidate =>
      candidate &&
      candidate.paymentProvider === "a4therpay" &&
      String(candidate.a4therpay?.chargeId || "") === String(charge.id)
    ) || null;
  }

  if (!order) {
    if (["charge.expired", "charge.cancelled", "charge.refunded"].includes(eventName)) return { ignored: true };
    console.error("[GOJO A4THERPAY] Pedido não localizado para cobrança:", {
      eventName,
      chargeId: clean(charge.id, 150),
      metadataOrderId: clean(orderId, 150)
    });
    throw new Error("Pedido correspondente não encontrado nos metadados nem pelo ID da cobrança.");
  }
  if (order.paymentProvider !== "a4therpay" ||
      !order.a4therpay?.chargeId ||
      String(order.a4therpay.chargeId) !== String(charge.id || "")) {
    throw new Error("Identificador da cobrança A4therPay não corresponde ao pedido.");
  }
  const amount = Number(charge.amount_cents);
  if (Number.isFinite(amount) && amount !== Number(order.totalCents)) {
    throw new Error("Valor do pagamento A4therPay não corresponde ao pedido.");
  }

  if (eventName === "charge.paid") {
    if (String(charge.status || "paid").toLowerCase() !== "paid") {
      throw new Error("O evento charge.paid não contém uma cobrança com status pago.");
    }
    const createdAt = new Date(order.a4therpay.createdAt || order.createdAt).getTime();
    const providerExpiry = new Date(order.a4therpay.expiresAt || "").getTime();
    const paidAtValue = charge.paid_at || new Date().toISOString();
    const paidAtMs = new Date(paidAtValue).getTime();
    const deadline = Number.isFinite(providerExpiry) && providerExpiry > 0 ? providerExpiry : createdAt + 300000;
    if (!Number.isFinite(createdAt) || !Number.isFinite(paidAtMs) || paidAtMs > deadline) {
      order.paymentStatus = "expired";
      order.status = "expired";
      order.expiredAt = order.expiredAt || new Date().toISOString();
      order.latePaymentReceived = true;
      order.latePaymentAt = Number.isFinite(paidAtMs) ? new Date(paidAtMs).toISOString() : new Date().toISOString();
      order.latePaymentTxid = charge.id;
      order.deliveryStatus = "manual_review";
      await storage.setOrder(order.id, order);
      return { success: true, orderId: order.id, paymentStatus: "expired", latePaymentReceived: true, deliveryStatus: "manual_review" };
    }
    if (order.paymentStatus !== "paid") {
      order.paymentStatus = "paid";
      order.status = "paid";
      order.paidAt = new Date(paidAtMs).toISOString();
      order.providerReference = charge.id;
      order.deliveryStatus = "pending";
      if (order.couponCode && !order.couponUsageRecorded) {
        const coupon = storage.getData().global?.coupons?.[String(order.couponCode).toUpperCase()];
        if (coupon) {
          coupon.uses = Number(coupon.uses || 0) + 1;
          coupon.updatedAt = Date.now();
          order.couponUsageRecorded = true;
        }
      }
      await storage.setOrder(order.id, order);
    }
    if (order.type === "vip") {
      if (!/^\d{17,20}$/.test(String(order.guildId || ""))) throw new Error("Servidor do pedido VIP inválido.");
      if (![30, 365].includes(Number(order.planDays))) throw new Error("Duração do plano VIP inválida.");
      if (!order.vipActivated) {
        const server = storage.getServer(String(order.guildId));
        const alreadyActivatedForThisOrder = server.plan?.id === "vip" && String(server.plan.reference || "") === String(order.id);
        if (!alreadyActivatedForThisOrder) {
          await plans.setServerPlan(order.guildId, "vip", {
            days: Number(order.planDays), source: "a4therpay", updatedBy: order.userId, reference: order.id
          });
        }
        order.vipActivated = true;
        order.vipActivatedAt = order.vipActivatedAt || new Date().toISOString();
        await storage.setOrder(order.id, order);
      }
      const roleStatus = await assignVipRole(order, client);
      order.deliveryStatus = roleStatus === "pending" ? "role_pending" : "delivered";
      if (order.deliveryStatus === "delivered") {
        order.deliveredAt = order.deliveredAt || new Date().toISOString();
        delete order.deliveryError;
      } else order.deliveryError = order.roleDeliveryError || "Atribuição do cargo pendente.";
      await storage.setOrder(order.id, order);
      return { success: true, orderId: order.id, paymentStatus: "paid", deliveryStatus: order.deliveryStatus, roleDeliveryStatus: roleStatus, plan: "vip", planDays: order.planDays };
    }
    if (order.deliveryStatus === "delivered") return { success: true, duplicatePayment: true, deliveryStatus: "delivered" };
    const canDeliverAutomatically = Array.isArray(order.items) && order.items.length > 0 &&
      order.items.every(item => ["digital", "role"].includes(item.type));
    if (canDeliverAutomatically && client) await shop.deliverOrder(client, order.id);
    else {
      order.deliveryStatus = "manual_required";
      await storage.setOrder(order.id, order);
    }
    return { success: true, orderId: order.id, paymentStatus: "paid", deliveryStatus: order.deliveryStatus };
  }

  if (eventName === "charge.expired" || eventName === "charge.cancelled" || eventName === "charge.failed") {
    await markPaymentExpired(order);
    return { success: true, orderId: order.id, paymentStatus: order.paymentStatus };
  }
  if (eventName === "charge.refunded") {
    order.paymentStatus = "refunded";
    order.status = "refunded";
    order.refundedAt = new Date().toISOString();
    if (order.type === "vip" && order.vipActivated) {
      const currentPlan = plans.getServerPlan(order.guildId);
      const server = storage.getServer(String(order.guildId));
      if (currentPlan.id === "vip" && String(server.plan?.reference || "") === String(order.id)) {
        await plans.removeServerPlan(order.guildId, { source: "a4therpay_refund", updatedBy: "a4therpay" });
      }
    }
    await storage.setOrder(order.id, order);
    return { success: true, orderId: order.id, paymentStatus: "refunded" };
  }
  return { success: true, ignored: true };
}

async function processWebhook(rawBody, headers, client) {
  let verified;
  try { verified = verifyWebhook(rawBody, headers); }
  catch (error) {
    return { status: 401, body: { success: false, error: clean(error.message, 300) } };
  }
  let event;
  try { event = JSON.parse(rawBody.toString("utf8")); }
  catch { return { status: 400, body: { success: false, error: "JSON do webhook inválido." } }; }

  const eventId = verified.deliveryId;
  const eventName = clean(event.event, 150);
  if (!eventName || eventName !== verified.eventName || !(event.charge || event.data)) {
    return { status: 400, body: { success: false, error: "Dados do webhook não correspondem aos cabeçalhos." } };
  }
  const supportedEvents = new Set(["charge.paid", "charge.expired", "charge.cancelled", "charge.failed", "charge.refunded"]);
  if (!supportedEvents.has(eventName)) {
    console.info("[GOJO A4THERPAY] Evento ignorado:", eventName, verified.deliveryId);
    return { status: 200, body: { success: true, ignored: true, event: eventName, result: { ignored: true, eventName } } };
  }
  const database = getPaymentDatabase();
  if (database.processedEvents[eventId]) return { status: 200, body: { success: true, duplicate: true } };
  const claimed = await claimEvent(eventId, eventName);
  if (!claimed) {
    const latest = getPaymentDatabase();
    if (latest.processedEvents[eventId]) return { status: 200, body: { success: true, duplicate: true } };
    return { status: 503, body: { success: false, retry: true, error: "Evento já está sendo processado." } };
  }
  try {
    const result = await handlePaymentEvent(event, client);
    await markEventProcessed(eventId, eventName);
    return { status: 200, body: { success: true, result } };
  } catch (error) {
    console.error("[GOJO A4THERPAY] Erro no webhook:", error);
    await removeFailedEvent(eventId, error);
    return { status: 500, body: { success: false, retry: true, error: "Falha ao processar pagamento." } };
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

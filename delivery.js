
"use strict";

const crypto = require("crypto");
const storage = require("./storage");

const DELIVERY_TYPES = ["digital", "role", "manual"];

function getData() {
  const data = storage.getData();

  if (!data.deliveries || typeof data.deliveries !== "object") {
    data.deliveries = {};
  }

  return data.deliveries;
}

function getDeliveryKey(orderId, itemIndex) {
  return `${String(orderId)}:${Number(itemIndex)}`;
}

function getDelivery(orderId, itemIndex) {
  return getData()[getDeliveryKey(orderId, itemIndex)] || null;
}

function getOrder(orderId) {
  const order = storage.getOrder
    ? storage.getOrder(orderId)
    : storage.getData().orders?.[String(orderId)];

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  return order;
}

function validateOrder(order) {
  if (order.paymentStatus !== "paid") {
    throw new Error("O pagamento ainda não foi confirmado.");
  }

  if (!Array.isArray(order.items) || order.items.length === 0) {
    throw new Error("O pedido não possui produtos.");
  }
}

function getProductType(item) {
  const type = String(item.type || item.deliveryType || "manual")
    .toLowerCase();

  if (!DELIVERY_TYPES.includes(type)) {
    throw new Error("Tipo de entrega inválido.");
  }

  return type;
}

async function deliverDigital(client, order, item) {
  const user = await client.users.fetch(String(order.userId));

  const message = String(
    item.deliveryText || item.content || ""
  ).trim();

  if (!message) {
    throw new Error("O produto não possui conteúdo de entrega.");
  }

  await user.send({
    content: message,
    allowedMentions: { parse: [] }
  });

  return {
    method: "dm",
    deliveredTo: String(order.userId)
  };
}

async function deliverRole(client, order, item) {
  const guild = await client.guilds.fetch(String(order.guildId));
  const member = await guild.members.fetch(String(order.userId));

  const roleId = String(item.roleId || "");

  if (!roleId) {
    throw new Error("O produto não possui cargo configurado.");
  }

  const role = await guild.roles.fetch(roleId);

  if (!role) {
    throw new Error("O cargo configurado não existe mais.");
  }

  if (!guild.members.me?.permissions.has("ManageRoles")) {
    throw new Error("O Gojo não possui permissão para gerenciar cargos.");
  }

  if (
    guild.members.me.roles.highest.comparePositionTo(role) <= 0
  ) {
    throw new Error("O cargo está acima ou na mesma posição do Gojo.");
  }

  await member.roles.add(role, `Compra confirmada: ${order.id}`);

  return {
    method: "role",
    roleId: role.id,
    deliveredTo: member.id
  };
}

async function executeItemDelivery(client, order, item, index) {
  const type = getProductType(item);

  if (type === "digital") {
    return deliverDigital(client, order, item);
  }

  if (type === "role") {
    return deliverRole(client, order, item);
  }

  throw new Error("Este produto exige entrega manual.");
}

async function deliverOrder(client, orderId) {
  if (!client) {
    throw new Error("Cliente Discord não informado.");
  }

  const order = getOrder(orderId);

  validateOrder(order);

  const results = [];

  for (let index = 0; index < order.items.length; index++) {
    const item = order.items[index];
    const key = getDeliveryKey(orderId, index);

    const existing = getDelivery(orderId, index);

    if (existing?.status === "delivered") {
      results.push({
        index,
        status: "already_delivered",
        delivery: existing
      });

      continue;
    }

    if (getProductType(item) === "manual") {
      results.push({
        index,
        status: "manual_required"
      });

      continue;
    }

    if (existing?.status === "processing") {
      results.push({
        index,
        status: "processing"
      });

      continue;
    }

    const deliveries = getData();

    deliveries[key] = {
      id: crypto.randomUUID(),
      orderId: String(orderId),
      itemIndex: index,
      status: "processing",
      startedAt: Date.now()
    };

    await storage.save();

    try {
      const result = await executeItemDelivery(
        client,
        order,
        item,
        index
      );

      deliveries[key].status = "delivered";
      deliveries[key].deliveredAt = Date.now();
      deliveries[key].result = result;

      results.push({
        index,
        status: "delivered",
        result
      });
    } catch (error) {
      deliveries[key].status = "failed";
      deliveries[key].failedAt = Date.now();
      deliveries[key].error = String(error.message || error).slice(0, 300);

      results.push({
        index,
        status: "failed",
        error: deliveries[key].error
      });
    }

    await storage.save();
  }

  const allDeliverableItemsDone = order.items.every((item, index) => {
    const type = getProductType(item);

    if (type === "manual") {
      return getDelivery(orderId, index)?.status === "delivered";
    }

    return getDelivery(orderId, index)?.status === "delivered";
  });

  if (allDeliverableItemsDone) {
    order.status = "delivered";
    order.deliveredAt = Date.now();
  } else {
    order.status = "processing";
  }

  await storage.save();

  return {
    success: allDeliverableItemsDone,
    orderId: String(orderId),
    results
  };
}

async function markManualDelivery(orderId, itemIndex, staffId, notes = "") {
  if (!staffId) {
    throw new Error("Identificação do responsável não informada.");
  }

  const order = getOrder(orderId);

  validateOrder(order);

  const index = Number(itemIndex);

  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= order.items.length
  ) {
    throw new Error("Produto do pedido inválido.");
  }

  const item = order.items[index];

  if (getProductType(item) !== "manual") {
    throw new Error("Este produto não exige entrega manual.");
  }

  const deliveries = getData();
  const key = getDeliveryKey(orderId, index);
  const current = deliveries[key];

  if (current?.status === "delivered") {
    throw new Error("Este produto já foi entregue.");
  }

  deliveries[key] = {
    id: current?.id || crypto.randomUUID(),
    orderId: String(orderId),
    itemIndex: index,
    status: "delivered",
    method: "manual",
    staffId: String(staffId),
    notes: String(notes).slice(0, 500),
    deliveredAt: Date.now()
  };

  const allDone = order.items.every((_, i) => {
    return deliveries[getDeliveryKey(orderId, i)]?.status === "delivered";
  });

  order.status = allDone ? "delivered" : "processing";

  if (allDone) {
    order.deliveredAt = Date.now();
  }

  await storage.save();

  return {
    success: true,
    orderId: String(orderId),
    itemIndex: index,
    allDelivered: allDone
  };
}

function getDeliveryHistory(orderId) {
  const deliveries = getData();

  return Object.values(deliveries)
    .filter(item => item.orderId === String(orderId))
    .sort((a, b) => a.itemIndex - b.itemIndex);
}

module.exports = {
  DELIVERY_TYPES,
  getDelivery,
  getDeliveryHistory,
  deliverOrder,
  markManualDelivery
};


"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const storage = require("./storage");
const utils = require("./utils");
const messageFormat = require("./message_format");
const delivery = require("./delivery");
const CUSTOM_EMOJIS = require("./emojis");
const CUSTOM_EMOJIS = require("./emojis");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const EMOJI = {
  loja: CUSTOM_EMOJIS.config,
  moeda: CUSTOM_EMOJIS.dinheiro,
  certo: CUSTOM_EMOJIS.positivo,
  erro: CUSTOM_EMOJIS.alerta,
  alerta: CUSTOM_EMOJIS.alerta,
  mais: CUSTOM_EMOJIS.raio,
  menos: CUSTOM_EMOJIS.bussola,
  load: CUSTOM_EMOJIS.raio
};use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const storage = require("./storage");
const utils = require("./utils");
const messageFormat = require("./message_format");
const delivery = require("./delivery");
const CUSTOM_EMOJIS = require("./emojis");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const EMOJI = {
  loja: "<:digital:1580339752882933961>",
  moeda: "<:zcoins:1580820214331744336>",
  certo: "<:certo:1580339742539522199>",
  erro: "<:erro:1580339754694611015>",
  alerta: "<:alerta:1580339737770721412>",
  mais: "<:mais:1580339772746891354>",
  menos: "<:menos:1580339774999240897>",
  load: "<a:load:1580345338219471051>"
};

const MAX_PRODUCTS = 100;
const MAX_CART_ITEMS = 30;
const MAX_QUANTITY = 99;

function getShop(guildId) {
  const server = storage.getServer(guildId);

  server.shop ??= {
    enabled: false,
    channelId: null,
    ordersChannelId: null,
    supportRoleId: null,
    products: {},
    carts: {},
    history: []
  };

  server.shop.format ??= "v2";
  server.shop.products ??= {};
  server.shop.carts ??= {};
  server.shop.history ??= [];

  return server.shop;
}

async function save() {
  return storage.save();
}

function makeId(prefix = "item") {
  if (typeof utils.createId === "function") {
    return utils.createId(prefix);
  }

  return `${prefix}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function clean(value, max = 1000) {
  return String(value ?? "").trim().slice(0, max);
}

function validImage(url) {
  if (!url) return true;

  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function money(cents) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

function validateProduct(input) {
  const name = clean(input.name, 100);
  const description = clean(input.description, 1000);
  const priceCents = Number(input.priceCents);

  if (!name) {
    throw new Error("O produto precisa ter um nome.");
  }

  if (
    !Number.isSafeInteger(priceCents) ||
    priceCents < 0 ||
    priceCents > 100000000
  ) {
    throw new Error("Preço inválido. Use centavos inteiros.");
  }

  const type = input.type || "manual";

  if (!["digital", "role", "manual"].includes(type)) {
    throw new Error("Tipo de produto inválido.");
  }

  if (type === "role" && !input.roleId) {
    throw new Error("Informe o cargo que será entregue.");
  }

  if (input.image && !validImage(input.image)) {
    throw new Error("A imagem precisa usar uma URL HTTPS.");
  }

  if (type === "digital" && !input.deliveryText) {
    throw new Error("Informe o conteúdo da entrega digital.");
  }

  return {
    name,
    description,
    priceCents,
    type,
    roleId: input.roleId || null,
    deliveryText: clean(input.deliveryText, 3000),
    image: input.image || null,
    active: input.active !== false,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

async function addProduct(guildId, input) {
  const shop = getShop(guildId);

  if (Object.keys(shop.products).length >= MAX_PRODUCTS) {
    throw new Error("Limite de produtos atingido.");
  }

  const id = makeId("product");

  shop.products[id] = {
    id,
    ...validateProduct(input)
  };

  await save();

  return shop.products[id];
}

async function editProduct(guildId, productId, changes) {
  const shop = getShop(guildId);
  const current = shop.products[productId];

  if (!current) {
    throw new Error("Produto não encontrado.");
  }

  const updated = validateProduct({
    ...current,
    ...changes,
    createdAt: current.createdAt
  });

  shop.products[productId] = {
    ...updated,
    id: productId
  };

  await save();

  return shop.products[productId];
}

async function removeProduct(guildId, productId) {
  const shop = getShop(guildId);

  if (!shop.products[productId]) {
    throw new Error("Produto não encontrado.");
  }

  delete shop.products[productId];

  for (const cart of Object.values(shop.carts)) {
    delete cart.items?.[productId];
  }

  await save();

  return true;
}

async function setShopEnabled(guildId, enabled) {
  const shop = getShop(guildId);

  shop.enabled = Boolean(enabled);

  await save();

  return shop.enabled;
}

async function configureShop(guildId, changes) {
  const shop = getShop(guildId);

  const allowed = [
    "channelId",
    "ordersChannelId",
    "supportRoleId",
    "format"
  ];

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(changes, key)) {
      shop[key] = key === "format" ? messageFormat.normalizeFormat(changes[key]) : (changes[key] || null);
    }
  }

  await save();

  return shop;
}

function getActiveProducts(shop) {
  return Object.values(shop.products)
    .filter(product => product.active)
    .slice(0, MAX_PRODUCTS);
}

function buildCatalog(guildId) {
  const shop = getShop(guildId);
  const products = getActiveProducts(shop);
  const rows = [];
  if (products.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId("gojo_shop_product")
      .setPlaceholder("Selecione um produto")
      .addOptions(products.slice(0, 25).map(product => ({
        label: product.name.slice(0, 100),
        value: product.id,
        description: `${money(product.priceCents)} • ${product.type === "role" ? "Cargo" : product.type === "digital" ? "Digital" : "Entrega manual"}`
      })));
    rows.push(new ActionRowBuilder().addComponents(menu));
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("gojo_shop_cart")
        .setLabel("Meu carrinho").setStyle(ButtonStyle.Secondary)
    ));
  }
  return messageFormat.buildMessage({
    format: shop.format,
    title: `${EMOJI.loja} Loja do Gojo`,
    description: products.length
      ? `Confira os produtos disponíveis abaixo.\n\n**Produtos disponíveis:** ${products.length}`
      : `${EMOJI.alerta} Nenhum produto disponível no momento.`,
    components: rows,
    allowedMentions: { parse: [] }
  });
}

function buildProductDetails(product, format = "v2") {
  const delivery = product.type === "role"
    ? "Cargo automático após confirmação"
    : product.type === "digital" ? "Digital após confirmação" : "Manual após confirmação";
  return messageFormat.buildMessage({
    format,
    title: `${EMOJI.loja} ${product.name}`,
    description: `${product.description || "Sem descrição."}\n\n**Preço:** ${money(product.priceCents)}\n**Entrega:** ${delivery}`,
    image: product.image && validImage(product.image) ? product.image : null,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gojo_shop_add:${product.id}`)
        .setLabel("Adicionar ao carrinho").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("gojo_shop_cart")
        .setLabel("Ver carrinho").setStyle(ButtonStyle.Secondary)
    )],
    allowedMentions: { parse: [] }
  });
}

function getCart(shop, userId) {
  shop.carts[userId] ??= {
    items: {},
    updatedAt: new Date().toISOString()
  };

  shop.carts[userId].items ??= {};

  return shop.carts[userId];
}

function cartTotal(shop, cart) {
  let total = 0;

  for (const [productId, quantity] of Object.entries(cart.items)) {
    const product = shop.products[productId];

    if (!product || !product.active) continue;

    total += product.priceCents * quantity;
  }

  return total;
}

async function addToCart(guildId, userId, productId, quantity = 1) {
  const shop = getShop(guildId);
  const product = shop.products[productId];

  if (!shop.enabled) {
    throw new Error("A loja está desativada.");
  }

  if (!product || !product.active) {
    throw new Error("Produto indisponível.");
  }

  const cart = getCart(shop, userId);
  const current = cart.items[productId] || 0;
  const next = current + quantity;

  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    next > MAX_QUANTITY
  ) {
    throw new Error("Quantidade inválida.");
  }

  if (
    !cart.items[productId] &&
    Object.keys(cart.items).length >= MAX_CART_ITEMS
  ) {
    throw new Error("Limite de itens no carrinho atingido.");
  }

  cart.items[productId] = next;
  cart.updatedAt = new Date().toISOString();

  await save();

  return cart;
}

async function removeFromCart(guildId, userId, productId) {
  const shop = getShop(guildId);
  const cart = getCart(shop, userId);

  delete cart.items[productId];

  cart.updatedAt = new Date().toISOString();

  await save();

  return cart;
}

async function restoreCartFromOrder(guildId, userId, items) {
  const shop = getShop(guildId);
  const cart = getCart(shop, userId);
  for (const item of Array.isArray(items) ? items : []) {
    const product = shop.products[item.productId];
    const quantity = Number(item.quantity);
    if (!product || !Number.isInteger(quantity) || quantity < 1) continue;
    cart.items[item.productId] = Math.min(MAX_QUANTITY, (cart.items[item.productId] || 0) + quantity);
  }
  cart.updatedAt = new Date().toISOString();
  await save();
  return cart;
}
async function clearCart(guildId, userId) {
  const shop = getShop(guildId);

  shop.carts[userId] = {
    items: {},
    updatedAt: new Date().toISOString()
  };

  await save();

  return true;
}

function buildCart(guildId, userId) {
  const shop = getShop(guildId);
  const cart = getCart(shop, userId);

  const entries = Object.entries(cart.items)
    .filter(([id]) => shop.products[id]?.active);

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJI.loja} Seu carrinho`
      )
    );

  if (!entries.length) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${EMOJI.alerta} Seu carrinho está vazio.`
      )
    );
  } else {
    const lines = entries.map(([id, quantity]) => {
      const product = shop.products[id];

      return (
        `• **${product.name}** — ${quantity}x — ` +
        `${money(product.priceCents * quantity)}`
      );
    });

    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${lines.join("\n")}\n\n` +
        `**Total:** ${money(cartTotal(shop, cart))}`
      )
    );

    const removeMenu = new StringSelectMenuBuilder()
      .setCustomId("gojo_shop_remove")
      .setPlaceholder("Remover produto do carrinho")
      .addOptions(
        entries.slice(0, 25).map(([id]) => ({
          label: shop.products[id].name.slice(0, 100),
          value: id
        }))
      );

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(removeMenu)
    );

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("gojo_shop_checkout")
          .setLabel("Finalizar pedido")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId("gojo_shop_clear")
          .setLabel("Esvaziar")
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  return {
    flags: V2 | EPHEMERAL,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

async function createOrder(guild, user) {
  const shop = getShop(guild.id);
  const cart = getCart(shop, user.id);

  if (!shop.enabled) {
    throw new Error("A loja está desativada.");
  }

  const entries = Object.entries(cart.items)
    .filter(([id, quantity]) =>
      shop.products[id]?.active &&
      Number.isInteger(quantity) &&
      quantity > 0
    );

  if (!entries.length) {
    throw new Error("Seu carrinho está vazio.");
  }

  const items = entries.map(([id, quantity]) => {
    const product = shop.products[id];

    return {
      productId: id,
      name: product.name,
      type: product.type,
      roleId: product.roleId,
      deliveryText: product.deliveryText,
      unitPriceCents: product.priceCents,
      quantity,
      totalCents: product.priceCents * quantity
    };
  });

  const totalCents = items.reduce(
    (sum, item) => sum + item.totalCents,
    0
  );

  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents < 1 ||
    totalCents > 100000
  ) {
    throw new Error(
      "O total precisa estar entre R$ 0,01 e R$ 1.000,00 para pagamento automático."
    );
  }

  const orderId = makeId("order");

  const order = {
    id: orderId,
    guildId: guild.id,
    userId: user.id,
    username: user.username,
    items,
    totalCents,
    currency: "BRL",
    status: "pending",
    paymentStatus: "pending",
    deliveryStatus: "waiting_payment",
    paymentProvider: null,
    providerReference: null,
    createdAt: new Date().toISOString(),
    paidAt: null,
    deliveredAt: null
  };

  await storage.setOrder(orderId, order);

  shop.history.unshift({
    orderId,
    userId: user.id,
    totalCents,
    createdAt: order.createdAt
  });

  shop.history = shop.history.slice(0, 500);

  await clearCart(guild.id, user.id);

  return order;
}

async function notifyOrder(guild, order) {
  const shop = getShop(guild.id);

  if (!shop.ordersChannelId) return false;

  const channel = await guild.channels
    .fetch(shop.ordersChannelId)
    .catch(() => null);

  if (!channel || !channel.isTextBased()) return false;

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJI.loja} Novo pedido\n` +
        `**Pedido:** \`${order.id}\`\n` +
        `**Cliente:** <@${order.userId}>\n` +
        `**Total:** ${money(order.totalCents)}\n` +
        `**Status:** ${order.paymentStatus === "failed" ? "Falha ao gerar Pix" : "Aguardando pagamento"}\n\n` +
        order.items.map(item =>
          `• ${item.name} — ${item.quantity}x`
        ).join("\n")
      )
    );

  const payload = {
    flags: V2,
    components: [container],
    allowedMentions: shop.supportRoleId
      ? { roles: [shop.supportRoleId] }
      : { parse: [] }
  };

  if (shop.supportRoleId) {
    payload.content = `<@&${shop.supportRoleId}>`;
  }

  await channel.send(payload);

  return true;
}

async function confirmVerifiedPayment(orderId, providerReference) {
  const order = await storage.getOrder(orderId);

  if (!order) {
    throw new Error("Pedido não encontrado.");
  }

  if (order.paymentStatus === "paid") {
    return order;
  }

  if (!providerReference) {
    throw new Error("Referência de pagamento ausente.");
  }

  order.paymentStatus = "paid";
  order.status = "paid";
  order.providerReference = String(providerReference);
  order.paidAt = new Date().toISOString();
  order.deliveryStatus = "pending";

  await storage.setOrder(orderId, order);

  return order;
}

async function deliverOrder(client, orderId) {
  const order = await storage.getOrder(orderId);
  if (!order) throw new Error("Pedido não encontrado.");
  if (order.paymentStatus !== "paid") throw new Error("O pagamento ainda não foi confirmado.");
  const result = await delivery.deliverOrder(client, orderId);
  const refreshed = await storage.getOrder(orderId);
  const hasManual = refreshed.items.some(item => item.type === "manual");
  const hasFailed = result.results.some(item => item.status === "failed");
  refreshed.deliveryStatus = result.success ? "delivered" : hasFailed ? "processing" : hasManual ? "manual_required" : "processing";
  if (result.success) refreshed.deliveredAt = refreshed.deliveredAt || new Date().toISOString();
  await storage.setOrder(orderId, refreshed);
  return refreshed;
}

async function markManualDelivery(orderId, moderatorId, note = "", itemIndex = null) {
  const order = await storage.getOrder(orderId);
  if (!order) throw new Error("Pedido não encontrado.");
  if (order.paymentStatus !== "paid") throw new Error("Não é possível entregar um pedido não pago.");
  const manualIndexes = order.items
    .map((item, index) => item.type === "manual" ? index : -1)
    .filter(index => index >= 0);
  const targets = itemIndex === null ? manualIndexes : [Number(itemIndex)];
  if (!targets.length) throw new Error("Este pedido não possui produtos com entrega manual.");
  for (const index of targets) {
    if (!Number.isInteger(index) || index < 0 || index >= order.items.length) throw new Error("Produto do pedido inválido.");
    await delivery.markManualDelivery(orderId, index, moderatorId, note);
  }
  const refreshed = await storage.getOrder(orderId);
  const allDelivered = refreshed.items.every((_, index) => delivery.getDelivery(orderId, index)?.status === "delivered");
  refreshed.deliveryStatus = allDelivered ? "delivered" : "manual_required";
  if (allDelivered) refreshed.deliveredAt = refreshed.deliveredAt || new Date().toISOString();
  await storage.setOrder(orderId, refreshed);
  return refreshed;
}
function buildPixResponse(order, pix) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJI.certo} Pedido criado!\n` +
        `**Pedido:** \`${order.id}\`\n` +
        `**Total:** ${money(order.totalCents)}\n` +
        `**Pagamento:** Pix aguardando confirmação.\n\n` +
        `### Pix copia e cola\n` +
        `\`\`\`\n${pix.pixCode}\n\`\`\`\n\n` +
        `Após pagar, o Gojo confirmará automaticamente pelo webhook. ` +
        `Não é necessário enviar comprovante.`
      )
    );

  if (pix.expiresAt) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Expira em:** ${clean(pix.expiresAt, 100)}`
      )
    );
  }

  return {
    flags: V2 | EPHEMERAL,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

function buildChargeError(order, error) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJI.alerta} Pedido criado, mas o Pix falhou\n` +
        `**Pedido:** \`${order.id}\`\n` +
        `**Total:** ${money(order.totalCents)}\n\n` +
        `Não foi possível gerar a cobrança agora. ` +
        `Guarde o número do pedido e procure o suporte.\n\n` +
        `**Detalhe:** ${clean(error.message, 500)}`
      )
    );

  return {
    flags: V2 | EPHEMERAL,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

async function handleInteraction(interaction) {
  if (!interaction.guild) return false;

  const id = interaction.customId;

  try {
    if (
      interaction.isStringSelectMenu() &&
      id === "gojo_shop_product"
    ) {
      const shop = getShop(interaction.guild.id);
      const product = shop.products[interaction.values[0]];

      if (!product || !product.active || !shop.enabled) {
        await interaction.reply({
          content: `${EMOJI.erro} Produto indisponível.`,
          flags: EPHEMERAL
        });

        return true;
      }

      await interaction.reply(buildProductDetails(product, shop.format));

      return true;
    }

    if (
      interaction.isButton() &&
      id.startsWith("gojo_shop_add:")
    ) {
      const productId = id.split(":")[1];

      await addToCart(
        interaction.guild.id,
        interaction.user.id,
        productId
      );

      const container = new ContainerBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `${EMOJI.certo} Produto adicionado ao carrinho!`
          )
        );

      await interaction.reply({
        flags: V2 | EPHEMERAL,
        components: [container]
      });

      return true;
    }

    if (
      interaction.isButton() &&
      id === "gojo_shop_cart"
    ) {
      await interaction.reply(
        buildCart(interaction.guild.id, interaction.user.id)
      );

      return true;
    }

    if (
      interaction.isStringSelectMenu() &&
      id === "gojo_shop_remove"
    ) {
      await removeFromCart(
        interaction.guild.id,
        interaction.user.id,
        interaction.values[0]
      );

      await interaction.update(
        buildCart(interaction.guild.id, interaction.user.id)
      );

      return true;
    }

    if (
      interaction.isButton() &&
      id === "gojo_shop_clear"
    ) {
      await clearCart(
        interaction.guild.id,
        interaction.user.id
      );

      await interaction.update(
        buildCart(interaction.guild.id, interaction.user.id)
      );

      return true;
    }

    if (
      interaction.isButton() &&
      id === "gojo_shop_checkout"
    ) {
      await interaction.deferReply({
        flags: EPHEMERAL
      });

      const order = await createOrder(
        interaction.guild,
        interaction.user
      );

      let pix;

      try {
        pix = await require("./payments").createPixCharge(order.id);
      } catch (error) {
        console.error(
          "[GOJO SHOP] Falha ao gerar Pix:",
          error
        );

        order.paymentStatus = "failed";
        order.status = "failed";
        order.deliveryStatus = "charge_failed";
        order.paymentError = clean(error.message || error, 500);
        order.failedAt = new Date().toISOString();
        await storage.setOrder(order.id, order).catch(saveError => {
          console.error("[GOJO SHOP] Falha ao registrar cobrança recusada:", saveError);
        });
        await restoreCartFromOrder(interaction.guild.id, interaction.user.id, order.items).catch(restoreError => {
          console.error("[GOJO SHOP] Falha ao restaurar carrinho:", restoreError);
        });

        await notifyOrder(interaction.guild, order).catch(
          notifyError => console.error(
            "[GOJO SHOP] Falha ao notificar pedido:",
            notifyError
          )
        );

        await interaction.editReply(
          buildChargeError(order, error)
        );

        return true;
      }

      await notifyOrder(interaction.guild, order).catch(
        error => console.error(
          "[GOJO SHOP] Falha ao notificar pedido:",
          error
        )
      );

      await interaction.editReply(
        buildPixResponse(order, pix)
      );

      return true;
    }

    return false;
  } catch (error) {
    console.error("[GOJO SHOP]", error);

    const container = new ContainerBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `${EMOJI.erro} ${clean(error.message || "Erro na loja.", 500)}`
        )
      );

    const response = {
      flags: V2 | EPHEMERAL,
      components: [container]
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(response).catch(() => null);
    } else {
      await interaction.reply(response).catch(() => null);
    }

    return true;
  }
}

async function publishShop(guild, channelId) {
  const shop = getShop(guild.id);

  if (!shop.enabled) {
    throw new Error("Ative a loja antes de publicar.");
  }

  const channel = await guild.channels.fetch(channelId);

  if (!channel || !channel.isTextBased()) {
    throw new Error("Canal inválido.");
  }

  const message = await channel.send(buildCatalog(guild.id));

  shop.channelId = channel.id;

  await save();

  return message;
}

module.exports = {
  getShop,
  addProduct,
  editProduct,
  removeProduct,
  setShopEnabled,
  configureShop,
  buildCatalog,
  buildProductDetails,
  buildCart,
  addToCart,
  removeFromCart,
  clearCart,
  restoreCartFromOrder,
  createOrder,
  notifyOrder,
  confirmVerifiedPayment,
  deliverOrder,
  markManualDelivery,
  publishShop,
  handleInteraction,
  money
};

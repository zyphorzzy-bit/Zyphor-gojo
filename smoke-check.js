"use strict";

const modules = [
  "ai",
  "announcements",
  "api",
  "automation",
  "community",
  "cards",
  "config",
  "delivery",
  "economy",
  "events",
  "giveaways",
  "instagram",
  "licenses",
  "logs",
  "media",
  "message_format",
  "moderation",
  "music",
  "notifications",
  "orders",
  "owner",
  "panels",
  "payments",
  "permissions",
  "progression",
  "plans",
  "prefixes",
  "security",
  "shop",
  "social",
  "storage",
  "subscriptions",
  "tell",
  "tickets",
  "username_sniper",
  "utils",
  "verification",
  "vip",
  "voice",
  "webhooks",
  "welcome"
];

let failed = 0;

for (const name of modules) {
  try {
    const loaded = require("./" + name);
    if (!loaded || typeof loaded !== "object") {
      throw new Error("Módulo não exportou um objeto.");
    }
    console.log("[SMOKE OK] " + name);
  } catch (error) {
    failed++;
    console.error("[SMOKE FAIL] " + name + ": " + (error.stack || error.message || error));
  }
}

async function runFunctionalChecks() {
  const social = require("./social");
  const socialCases = [
    ["me dá um abraço @membro", "abracar"],
    ["vou fazer carinho nele", "carinho"],
    ["toca aqui!", "highfive"],
    ["vamos dançar", "dancar"],
    ["ele piscou pra mim", "piscar"]
  ];
  for (const [message, expected] of socialCases) {
    if (social.detectAction(message) !== expected) {
      throw new Error("Detector social falhou para: " + message);
    }
  }
  console.log("[FUNCTIONAL OK] Detector de ações sociais.");

  const commands = require("./commands");
  const blockedWordCases = [
    ["termo um, termo dois; termo três", ["termo um", "termo dois", "termo três"]],
    ["primeira linha\nsegunda linha", ["primeira linha", "segunda linha"]],
    ["  repetido, repetido ; único  ", ["repetido", "único"]],
    ["", []]
  ];
  for (const [raw, expected] of blockedWordCases) {
    const actual = commands.parseBlockedWords(raw);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error("Parser de palavras bloqueadas falhou para: " + JSON.stringify(raw));
    }
  }
  console.log("[FUNCTIONAL OK] Filtro de palavras: vírgula, ponto e vírgula, quebra de linha e lista vazia.");

  const tickets = require("./tickets");
  const ticketPayload = tickets.buildTicketWelcome({
    id: "ci-ticket",
    number: 1,
    userId: "999999999999999992",
    subject: "Teste de atendimento",
    category: "Suporte",
    supportRoleId: "999999999999999993"
  });
  if (!Array.isArray(ticketPayload.components) || ticketPayload.components.length !== 1) {
    throw new Error("O painel interno de boas-vindas do ticket não foi montado.");
  }
  const ticketText = JSON.stringify(ticketPayload.components[0].toJSON());
  if (!ticketText.includes("<@999999999999999992>") ||
      !ticketText.includes("<@&999999999999999993>")) {
    throw new Error("O painel interno não identifica o autor e o cargo de suporte.");
  }
  console.log("[FUNCTIONAL OK] Montagem do painel interno de ticket e identificação da equipe.");

  const webhookServer = require("./webhooks");
  if (webhookServer.WEBHOOK_PATH !== "/a4therpay") {
    throw new Error("O endpoint legado de webhook não está configurado para A4therPay.");
  }
  console.log("[FUNCTIONAL OK] Endpoint de webhook legado apontando para A4therPay.");

  const messageFormat = require("./message_format");
  const imageUrlCases = [
    ["https://cdn.discordapp.com/attachments/123/456/image?ex=abc&is=def", true],
    ["https://images.example.com/banner.webp", true],
    ["http://images.example.com/banner.png", false],
    ["javascript:alert(1)", false],
    ["https://user:pass@example.com/image.png", false],
    ["", false]
  ];
  for (const [url, expected] of imageUrlCases) {
    if (messageFormat.isSafeImageUrl(url) !== expected) {
      throw new Error("Validação de URL de imagem falhou para: " + url);
    }
  }
  console.log("[FUNCTIONAL OK] URLs HTTPS de imagem, inclusive CDN com query assinada, e bloqueio de URL insegura.");

  const payments = require("./payments");
  const crypto = require("node:crypto");
  const previousSecret = process.env.A4THERPAY_WEBHOOK_SECRET;
  const webhookSecret = "whsec_gojo_ci_test_secret";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = Buffer.from(JSON.stringify({
    event: "charge.paid",
    charge: {
      id: "ci-charge-001",
      status: "paid",
      metadata: { order_id: "ci-order-001" }
    }
  }));
  const signature = crypto
    .createHmac("sha256", webhookSecret)
    .update(Buffer.concat([Buffer.from(timestamp + ".", "utf8"), rawBody]))
    .digest("hex");
  process.env.A4THERPAY_WEBHOOK_SECRET = webhookSecret;
  try {
    const headers = {
      "X-A4therPay-Signature": "v1=" + signature,
      "X-A4therPay-Timestamp": timestamp,
      "X-A4therPay-Delivery-Id": "ci-event-001",
      "X-A4therPay-Event": "charge.paid"
    };
    const verified = payments.verifyWebhook(rawBody, headers);
    if (verified.deliveryId !== "ci-event-001" || verified.eventName !== "charge.paid") {
      throw new Error("Verificação do webhook A4therPay retornou identificadores incorretos.");
    }

    // Eventos de criação devem receber HTTP 200 e nunca consultar pedidos ou entregar benefícios.
    const createdBody = Buffer.from(JSON.stringify({
      mode: "live",
      event: "charge.created",
      charge: {
        id: "ci-charge-created",
        status: "pending",
        paid_at: null,
        amount_cents: 840,
        end_to_end_id: null
      },
      status: "pending",
      charge_id: "ci-charge-created",
      amount_cents: 840
    }));
    const createdTimestamp = String(Math.floor(Date.now() / 1000));
    const createdSignature = crypto
      .createHmac("sha256", webhookSecret)
      .update(Buffer.concat([Buffer.from(createdTimestamp + ".", "utf8"), createdBody]))
      .digest("hex");
    const createdResult = await payments.processWebhook(createdBody, {
      "X-A4therPay-Signature": "v1=" + createdSignature,
      "X-A4therPay-Timestamp": createdTimestamp,
      "X-A4therPay-Delivery-Id": "ci-event-created-001",
      "X-A4therPay-Event": "charge.created"
    }, null);
    if (createdResult.status !== 200 ||
        createdResult.body?.success !== true ||
        createdResult.body?.result?.ignored !== true) {
      throw new Error("charge.created não foi ignorado com HTTP 200.");
    }
    console.log("[FUNCTIONAL OK] charge.created validado e ignorado com HTTP 200, sem entrega.");

    let tamperedRejected = false;
    try {
      payments.verifyWebhook(Buffer.from(rawBody.toString() + " "), headers);
    } catch {
      tamperedRejected = true;
    }
    if (!tamperedRejected) throw new Error("Webhook adulterado foi aceito.");
    console.log("[FUNCTIONAL OK] Assinatura do webhook A4therPay e rejeição de corpo adulterado.");
  } finally {
    if (previousSecret === undefined) delete process.env.A4THERPAY_WEBHOOK_SECRET;
    else process.env.A4THERPAY_WEBHOOK_SECRET = previousSecret;
  }

  const storage = require("./storage");
  const security = require("./security");
  const ai = require("./ai");
  const testGuildId = "999999999999999991";

  const fs = require("node:fs");
  const path = require("node:path");
  const dataFiles = ["data.json", "data.backup.json"].map(file => {
    const target = path.join(__dirname, file);
    return {
      target,
      existed: fs.existsSync(target),
      content: fs.existsSync(target) ? fs.readFileSync(target) : null
    };
  });

  storage.load();
  try {
    const economy = require("./economy");
    const activityUser = "999999999999999994";
    const activityStart = Date.now() - (61 * 60 * 1000);
    let lastActivityReward = null;
    for (let index = 0; index <= 60; index++) {
      lastActivityReward = await economy.rewardMessageActivity(
        testGuildId,
        activityUser,
        "Mensagem válida de participação no chat",
        activityStart + index * 60 * 1000
      );
    }
    if (!lastActivityReward || lastActivityReward.amount !== 308) {
      throw new Error("O bônus de uma hora de conversa ativa não foi calculado corretamente.");
    }
    const voiceReward = await economy.rewardVoiceSession(
      testGuildId,
      activityUser,
      activityStart,
      activityStart + 15 * 60 * 1000
    );
    if (!voiceReward || voiceReward.amount !== 35) {
      throw new Error("A recompensa de 15 minutos em voz não foi calculada corretamente.");
    }
    const duplicateVoiceReward = await economy.rewardVoiceSession(testGuildId, activityUser, activityStart, activityStart + 15 * 60 * 1000);
    if (duplicateVoiceReward !== null) throw new Error("A mesma sessão de voz gerou pagamento duplicado.");
    const socialReward = await economy.rewardSocialAction(
      testGuildId,
      activityUser,
      "tapa",
      Date.now() + 100000
    );
    if (!socialReward || socialReward.amount !== 15) {
      throw new Error("A recompensa de interação social não foi calculada corretamente.");
    }
    console.log("[FUNCTIONAL OK] Recompensas automáticas de chat, bônus de 1 hora, voz e interações.");
    const workNow = Date.now();
    const workReward = await economy.work(testGuildId, activityUser, workNow);
    if (!workReward.worked || workReward.amount < 80 || workReward.amount > 160) {
      throw new Error("O comando de trabalho não pagou dentro do intervalo esperado.");
    }
    const workCooldown = await economy.work(testGuildId, activityUser, workNow + 23 * 60 * 60 * 1000);
    if (workCooldown.worked || workCooldown.remainingMs !== 60 * 60 * 1000) {
      throw new Error("O intervalo diário do trabalho não foi respeitado antes de 24 horas.");
    }
    const workReady = await economy.work(testGuildId, activityUser, workNow + 24 * 60 * 60 * 1000);
    if (!workReady.worked) {
      throw new Error("O trabalho não ficou disponível após 24 horas.");
    }

    await economy.configureEconomy(testGuildId, { enabled: false });
    let dailyWhileDisabledRejected = false;
    try {
      await economy.claimDaily(testGuildId, "999999999999999993");
    } catch (error) {
      dailyWhileDisabledRejected = /desativada/.test(error.message);
    }
    if (!dailyWhileDisabledRejected) {
      throw new Error("A recompensa diária foi liberada com a economia desativada.");
    }
    await economy.configureEconomy(testGuildId, {
      enabled: true,
      currencyName: "ZCoins CI",
      dailyAmount: 320,
      startingBalance: 25,
      maxBalance: 5000,
      transferEnabled: false
    });
    const economyStatus = economy.getEconomyStatus(testGuildId);
    if (economyStatus.currencyName !== "ZCoins CI" ||
        economyStatus.dailyAmount !== 320 ||
        economyStatus.startingBalance !== 25 ||
        economyStatus.maxBalance !== 5000 ||
        economyStatus.transferEnabled !== false) {
      throw new Error("As configurações de economia não foram persistidas corretamente.");
    }
    const configuredAccount = economy.getAccount(testGuildId, "999999999999999990");
    if (configuredAccount.balance !== 25) {
      throw new Error("O saldo inicial configurado não foi aplicado à nova carteira.");
    }
    const configuredRanking = economy.getLeaderboard(testGuildId, 10);
    if (!configuredRanking.some(item => item.userId === "999999999999999990" && item.balance === 25)) {
      throw new Error("O ranking não refletiu a carteira configurada.");
    }
    console.log("[FUNCTIONAL OK] Configurações da economia, saldo inicial e ranking.");

    let invalidEconomyLimitRejected = false;
    try {
      await economy.configureEconomy(testGuildId, { dailyAmount: 500, maxBalance: 100 });
    } catch (error) {
      invalidEconomyLimitRejected = /recompensa diária/.test(error.message);
    }
    if (!invalidEconomyLimitRejected) {
      throw new Error("A configuração aceitou recompensa diária acima do saldo máximo.");
    }
    const economySettingsAfterInvalid = economy.getEconomyStatus(testGuildId);
    if (economySettingsAfterInvalid.dailyAmount > economySettingsAfterInvalid.maxBalance) {
      throw new Error("Uma configuração inválida alterou os valores da economia.");
    }
    console.log("[FUNCTIONAL OK] Economia desativada bloqueia daily e limites de saldo são validados.");

    const concurrentUser = "999999999999999995";
    const concurrentNow = Date.now() + 500000;
    const concurrentRewards = await Promise.all([
      economy.rewardMessageActivity(testGuildId, concurrentUser, "Mensagem simultânea válida", concurrentNow),
      economy.rewardMessageActivity(testGuildId, concurrentUser, "Outra mensagem simultânea", concurrentNow)
    ]);
    if (concurrentRewards.filter(Boolean).length !== 1) {
      throw new Error("Recompensa de chat duplicada em mensagens simultâneas.");
    }
    console.log("[FUNCTIONAL OK] Trabalho com cooldown e proteção contra recompensas simultâneas.");

    const progression = require("./progression");
    const xpUser = "999999999999999996";
    const xpResult = await progression.awardMessage(testGuildId,xpUser,"Mensagem de teste para ganhar experiência",Date.now()+900000);
    if(!xpResult||xpResult.amount<10||xpResult.amount>15)throw Error("Recompensa de XP inválida.");
    const xpDuplicate=await progression.awardMessage(testGuildId,xpUser,"Outra mensagem dentro do cooldown",Date.now()+900001);
    if(xpDuplicate!==null)throw Error("Cooldown de XP não respeitado.");
    const xpProfile=progression.getProfile(testGuildId,xpUser);
    if(xpProfile.totalXp!==xpResult.amount||!xpProfile.achievements.includes("first_step"))throw Error("Perfil ou primeira conquista não foi salvo.");
    console.log("[FUNCTIONAL OK] Recompensa de XP, cooldown, perfil e primeira conquista.");

    const community = require("./community");
    const repGiver = "999999999999999981";
    const repReceiver = "999999999999999982";
    const repNow = Date.now() + 1200000;
    const repResult = await community.giveReputation(testGuildId, repGiver, repReceiver, repNow);
    if (repResult.reputation !== 1) throw new Error("A reputação diária não foi adicionada.");
    let duplicateRepRejected = false;
    try { await community.giveReputation(testGuildId, repGiver, "999999999999999983", repNow + 1000); }
    catch (error) { duplicateRepRejected = /reputação hoje/.test(error.message); }
    if (!duplicateRepRejected) throw new Error("O cooldown diário de reputação não foi respeitado.");
    const nextDayRep = await community.giveReputation(testGuildId, repGiver, "999999999999999983", repNow + 24 * 60 * 60 * 1000);
    if (nextDayRep.reputation !== 1) throw new Error("A reputação não liberou após 24 horas.");
    console.log("[FUNCTIONAL OK] z.rep: +1 ponto, limite diário por remetente e liberação após 24 horas.");

    const cards = require("./cards");
    const preview = cards.getPackPreview(testGuildId, "999999999999999997", "basico");
    if (preview.cards.length !== 4 || preview.cards.some(card => !card || !card.id)) throw new Error("Pacote inválido: esperado quatro cartas fixas.");
    if (cards.getCollection(testGuildId, "999999999999999997").length !== 0) throw new Error("Coleção nova deveria começar vazia.");
    console.log("[FUNCTIONAL OK] Catálogo, prévia fixa e coleção de cartas.");

    const defaultAI = ai.getGuildConfig(testGuildId);
    if (defaultAI.enabled !== true || defaultAI.mentionEnabled !== true) {
      throw new Error("A IA não está ativada por padrão em um servidor novo.");
    }
    console.log("[FUNCTIONAL OK] IA ativada por padrão em servidores novos.");

    await security.configure(testGuildId, { enabled: false });

    let securityEditWhileDisabledRejected = false;
    try {
      await security.configure(testGuildId, {
        blockedWords: {
          enabled: true,
          words: ["palavra ruim", "termo,composto"],
          action: "warn"
        }
      });
    } catch (error) {
      securityEditWhileDisabledRejected = /desativada/.test(error.message);
    }
    if (!securityEditWhileDisabledRejected) {
      throw new Error("A segurança permitiu editar configurações enquanto estava desativada.");
    }
    await security.configure(testGuildId, { enabled: true });
    await security.configure(testGuildId, { blockedWords: { enabled: true } });
    await security.configure(testGuildId, {
      blockedWords: {
        words: ["palavra ruim", "termo,composto"],
        action: "warn"
      }
    });

    const member = {
      roles: { cache: { some: () => false } },
      permissions: { has: () => false }
    };
    const baseMessage = {
      guild: { id: testGuildId },
      author: { id: "999999999999999992", bot: false },
      member,
      channel: { id: "999999999999999993" },
      mentions: {
        users: { size: 0 },
        roles: { size: 0 },
        everyone: false
      }
    };

    const matched = security.analyzeMessage({
      ...baseMessage,
      content: "Isso contém PALAVRA RUIM no meio."
    });
    if (!matched.some(item => item.type === "blocked_word")) {
      throw new Error("O filtro de palavras não detectou um termo configurado.");
    }

    const clean = security.analyzeMessage({
      ...baseMessage,
      content: "Mensagem normal para o teste."
    });
    if (clean.some(item => item.type === "blocked_word")) {
      throw new Error("O filtro marcou uma mensagem sem palavra bloqueada.");
    }

    console.log("[FUNCTIONAL OK] Configuração de segurança e filtro de palavras.");

    const moderation = require("./moderation");
    const antiBanBefore = moderation.getAntiBanConfig(testGuildId);
    if (antiBanBefore.enabled !== false) throw new Error("Anti-ban deveria iniciar desativado no teste.");
    await moderation.configureAntiBan(testGuildId, {
      protectedRoleId: "999999999999999997",
      authorizedRoleId: "999999999999999998"
    });
    const antiBanConfigured = moderation.getAntiBanConfig(testGuildId);
    if (antiBanConfigured.enabled !== false ||
        antiBanConfigured.protectedRoleId !== "999999999999999997" ||
        antiBanConfigured.authorizedRoleId !== "999999999999999998") {
      throw new Error("Anti-ban não permitiu salvar opções enquanto desativado.");
    }
    await moderation.configureAntiBan(testGuildId, { enabled: true });
    if (!moderation.getAntiBanConfig(testGuildId).enabled) {
      throw new Error("Anti-ban não ativou após configurar os cargos.");
    }
    console.log("[FUNCTIONAL OK] Anti-ban pode ser configurado desligado e ativado depois.");
  } finally {
    const data = storage.getData();
    delete data.servers[testGuildId];
    await storage.save();
    for (const file of dataFiles) {
      if (file.existed) {
        fs.writeFileSync(file.target, file.content);
      } else if (fs.existsSync(file.target)) {
        fs.unlinkSync(file.target);
      }
    }
  }
}

runFunctionalChecks().catch(error => {
  console.error("[FUNCTIONAL FAIL] " + (error.stack || error.message || error));
  process.exitCode = 1;
});

if (failed) {
  console.error("\n" + failed + " módulo(s) falharam ao carregar.");
  process.exitCode = 1;
} else {
  console.log("\nTodos os " + modules.length + " módulos carregaram sem erro.");
}

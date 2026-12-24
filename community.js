
const crypto = require("crypto");
const storage = require("./storage");

function getDatabase() {
  const data = storage.getData();

  if (!data.community) {
    data.community = {
      members: {},
      trades: {},
      listings: {},
      tournaments: {},
      events: {},
      showcases: {}
    };
  }

  return data.community;
}

function createId(prefix = "com") {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function getMember(userId) {
  const db = getDatabase();

  if (!db.members[userId]) {
    db.members[userId] = {
      userId,
      reputation: 0,
      completedTrades: 0,
      cards: [],
      achievements: [],
      joinedAt: Date.now()
    };

    storage.save();
  }

  return db.members[userId];
}

function addReputation(userId, amount, reason = "Interação comunitária") {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new Error("Quantidade de reputação inválida.");
  }

  const member = getMember(userId);
  member.reputation += amount;

  const db = getDatabase();

  if (!db.members[userId].history) {
    db.members[userId].history = [];
  }

  db.members[userId].history.push({
    id: createId("rep"),
    amount,
    reason: String(reason).slice(0, 200),
    createdAt: Date.now()
  });

  storage.save();
  return member;
}

async function giveReputation(guildId, giverId, receiverId, now = Date.now()) {
  if (!guildId || !giverId || !receiverId) throw new Error("Servidor e participantes são obrigatórios.");
  if (String(giverId) === String(receiverId)) throw new Error("Você não pode dar reputação a si mesmo.");
  const db = getDatabase();
  db.reputationClaims ||= {};
  db.reputationClaims[String(guildId)] ||= {};
  const claims = db.reputationClaims[String(guildId)];
  const lastGivenAt = Number(claims[String(giverId)]) || 0;
  const cooldownMs = 24 * 60 * 60 * 1000;
  const remainingMs = cooldownMs - (now - lastGivenAt);
  if (remainingMs > 0) {
    const hours = Math.ceil(remainingMs / 3600000);
    throw new Error("Você já deu reputação hoje. Tente novamente em aproximadamente " + hours + " hora(s).");
  }
  const member = getMember(String(receiverId));
  member.reputation = Math.max(0, Number(member.reputation) || 0) + 1;
  member.history ||= [];
  member.history.push({
    id: createId("rep"),
    amount: 1,
    giverId: String(giverId),
    guildId: String(guildId),
    reason: "Reputação diária",
    createdAt: now
  });
  claims[String(giverId)] = now;
  await storage.save();
  return { member, reputation: member.reputation, cooldownMs };
}

function createTrade({
  guildId,
  creatorId,
  receiverId,
  offeredCards = [],
  requestedCards = []
}) {
  if (!guildId || !creatorId || !receiverId) {
    throw new Error("Dados da troca incompletos.");
  }

  if (creatorId === receiverId) {
    throw new Error("Você não pode trocar com você mesmo.");
  }

  if (!Array.isArray(offeredCards) || !Array.isArray(requestedCards)) {
    throw new Error("Cartas inválidas.");
  }

  const db = getDatabase();
  const id = createId("trade");

  db.trades[id] = {
    id,
    guildId,
    creatorId,
    receiverId,
    offeredCards,
    requestedCards,
    status: "pending",
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  storage.save();
  return db.trades[id];
}

function respondTrade(tradeId, userId, accepted) {
  const db = getDatabase();
  const trade = db.trades[tradeId];

  if (!trade) throw new Error("Troca não encontrada.");
  if (trade.receiverId !== userId) {
    throw new Error("Somente o destinatário pode responder.");
  }
  if (trade.status !== "pending") {
    throw new Error("Essa troca não está mais pendente.");
  }

  trade.status = accepted ? "accepted" : "rejected";
  trade.updatedAt = Date.now();

  storage.save();
  return trade;
}

function completeTrade(tradeId, moderatorId) {
  const db = getDatabase();
  const trade = db.trades[tradeId];

  if (!trade) throw new Error("Troca não encontrada.");
  if (trade.status !== "accepted") {
    throw new Error("A troca precisa estar aceita.");
  }

  trade.status = "completed";
  trade.completedAt = Date.now();
  trade.moderatedBy = moderatorId || null;

  getMember(trade.creatorId).completedTrades++;
  getMember(trade.receiverId).completedTrades++;

  storage.save();
  return trade;
}

function cancelTrade(tradeId, userId) {
  const db = getDatabase();
  const trade = db.trades[tradeId];

  if (!trade) throw new Error("Troca não encontrada.");

  if (
    trade.creatorId !== userId &&
    trade.receiverId !== userId
  ) {
    throw new Error("Você não participa dessa troca.");
  }

  if (!["pending", "accepted"].includes(trade.status)) {
    throw new Error("Essa troca não pode ser cancelada.");
  }

  trade.status = "cancelled";
  trade.updatedAt = Date.now();

  storage.save();
  return trade;
}

function createListing({
  guildId,
  sellerId,
  cardId,
  price,
  currency = "zcoins"
}) {
  if (!guildId || !sellerId || !cardId) {
    throw new Error("Dados do anúncio incompletos.");
  }

  if (!Number.isSafeInteger(price) || price <= 0) {
    throw new Error("Preço inválido.");
  }

  const db = getDatabase();
  const id = createId("listing");

  db.listings[id] = {
    id,
    guildId,
    sellerId,
    cardId,
    price,
    currency,
    status: "active",
    createdAt: Date.now()
  };

  storage.save();
  return db.listings[id];
}

function removeListing(listingId, userId) {
  const db = getDatabase();
  const listing = db.listings[listingId];

  if (!listing) throw new Error("Anúncio não encontrado.");

  if (listing.sellerId !== userId) {
    throw new Error("Somente o vendedor pode remover o anúncio.");
  }

  if (listing.status !== "active") {
    throw new Error("Esse anúncio não está ativo.");
  }

  listing.status = "cancelled";
  listing.updatedAt = Date.now();

  storage.save();
  return listing;
}

function getListings(guildId, limit = 25) {
  const db = getDatabase();

  return Object.values(db.listings)
    .filter(item =>
      item.guildId === guildId &&
      item.status === "active"
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, Math.max(1, Math.min(limit, 100)));
}

function setShowcase(userId, items = []) {
  if (!Array.isArray(items)) {
    throw new Error("A vitrine precisa ser uma lista.");
  }

  const db = getDatabase();

  db.showcases[userId] = {
    userId,
    items: items.slice(0, 12),
    updatedAt: Date.now()
  };

  storage.save();
  return db.showcases[userId];
}

function getShowcase(userId) {
  const db = getDatabase();
  return db.showcases[userId] || {
    userId,
    items: [],
    updatedAt: null
  };
}

function createTournament({
  guildId,
  name,
  description = "",
  organizerId,
  maxPlayers = 32,
  startsAt = null
}) {
  if (!guildId || !name || !organizerId) {
    throw new Error("Dados do torneio incompletos.");
  }

  if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 256) {
    throw new Error("Limite de participantes inválido.");
  }

  const db = getDatabase();
  const id = createId("tournament");

  db.tournaments[id] = {
    id,
    guildId,
    name: String(name).slice(0, 100),
    description: String(description).slice(0, 1000),
    organizerId,
    maxPlayers,
    participants: [],
    status: "open",
    startsAt,
    createdAt: Date.now()
  };

  storage.save();
  return db.tournaments[id];
}

function joinTournament(tournamentId, userId) {
  const db = getDatabase();
  const tournament = db.tournaments[tournamentId];

  if (!tournament) throw new Error("Torneio não encontrado.");
  if (tournament.status !== "open") {
    throw new Error("Inscrições encerradas.");
  }

  if (tournament.participants.includes(userId)) {
    throw new Error("Você já está inscrito.");
  }

  if (tournament.participants.length >= tournament.maxPlayers) {
    throw new Error("O torneio está lotado.");
  }

  tournament.participants.push(userId);
  storage.save();

  return tournament;
}

function createEvent({
  guildId,
  name,
  description = "",
  organizerId,
  startsAt = null
}) {
  if (!guildId || !name || !organizerId) {
    throw new Error("Dados do evento incompletos.");
  }

  const db = getDatabase();
  const id = createId("event");

  db.events[id] = {
    id,
    guildId,
    name: String(name).slice(0, 100),
    description: String(description).slice(0, 1000),
    organizerId,
    participants: [],
    status: "open",
    startsAt,
    createdAt: Date.now()
  };

  storage.save();
  return db.events[id];
}

function joinEvent(eventId, userId) {
  const db = getDatabase();
  const event = db.events[eventId];

  if (!event) throw new Error("Evento não encontrado.");
  if (event.status !== "open") {
    throw new Error("Esse evento não está aberto.");
  }

  if (event.participants.includes(userId)) {
    throw new Error("Você já está participando.");
  }

  event.participants.push(userId);
  storage.save();

  return event;
}

function getCommunityRanking(limit = 10) {
  const db = getDatabase();

  return Object.values(db.members)
    .sort((a, b) => b.reputation - a.reputation)
    .slice(0, Math.max(1, Math.min(limit, 100)));
}

function getCommunityStats(guildId) {
  const db = getDatabase();

  return {
    members: Object.keys(db.members).length,
    activeListings: Object.values(db.listings).filter(
      item => item.guildId === guildId && item.status === "active"
    ).length,
    openTrades: Object.values(db.trades).filter(
      item => item.guildId === guildId &&
      ["pending", "accepted"].includes(item.status)
    ).length,
    openTournaments: Object.values(db.tournaments).filter(
      item => item.guildId === guildId && item.status === "open"
    ).length,
    openEvents: Object.values(db.events).filter(
      item => item.guildId === guildId && item.status === "open"
    ).length
  };
}

module.exports = {
  getDatabase,
  getMember,
  addReputation,
  giveReputation,
  createTrade,
  respondTrade,
  completeTrade,
  cancelTrade,
  createListing,
  removeListing,
  getListings,
  setShowcase,
  getShowcase,
  createTournament,
  joinTournament,
  createEvent,
  joinEvent,
  getCommunityRanking,
  getCommunityStats
};

"use strict";

const OWNER_ID = "1533306874513068093";

const CONFIG = {
  name: "ZYPhor Gojo",
  version: "1.0.0",
  prefix: "z.",
  defaultLanguage: "pt-BR",
  timezone: "America/Sao_Paulo",

  ownerId: OWNER_ID,

  streaming: {
    enabled: true,
    url: isValidStreamingUrl(process.env.STREAMING_URL)
      ? process.env.STREAMING_URL
      : "https://www.twitch.tv/discord",
    interval: 30_000
  },

  limits: {
    maxPrefixes: 5,
    maxProductsPerServer: 100,
    maxCartItems: 30,
    maxReasonLength: 500,
    maxMessageLength: 2000
  },

  storage: {
    file: "data.json",
    backup: true
  },

  permissions: {
    administrator: "Administrator",
    manageGuild: "ManageGuild",
    manageMessages: "ManageMessages",
    moderateMembers: "ModerateMembers",
    manageRoles: "ManageRoles"
  },

  emojis: {
    brazil: "<:4291brazil:1579766848910655619>",
    usa: "<:9724unitedstates:1579766850827325463>",

    alerta: "<:alerta:1580339737770721412>",
    block: "<:block:1580339739200856064>",
    cadeado: "<:cadeado:1580339740803338300>",
    certo: "<:certo:1580339742539522199>",
    erro: "<:erro:1580339754694611015>",
    escudo: "<:escudo:1580339758205374614>",
    estrela: "<:estrela:1580339760398995648>",
    config: "<:config:1580339747845574887>",
    lixo: "<:lixo:1580339768393343096>",
    lupa: "<:lupa:1580339770389831820>",
    mais: "<:mais:1580339772746891354>",
    menos: "<:menos:1580339774999240897>",
    sino: "<:sino:1580339784058937504>",

    ticket: "<:ticket_fallens:1580339785799704597>",
    next: "<:voltard:1580339787485679676>",
    previous: "<:voltare:1580339789218189434>",

    voz: "<:voz:1580339792565116968>",
    zcoins: "<:zcoins:1580820214331744336>",

    ligado: "<:ligado:1580342959168163842>",
    desligado: "<:desligado:1580342961646862356>",

    load: "<a:load:1580345338219471051>",
    concluindo: "<a:concluindo:1580345525692014752>",
    falhou: "<a:falhou:1580345649222652014>",
    ativado: "<a:ativado:1580339728610365623>",
    desativado: "<a:desativado:1580339726873796701>",
    festa: "<a:festaz:1581024782609162270>",

    dashboard: "<:dashboard:1583662731494686760>",
    entrega: "<:entrega:1583942229196673045>",
    carinho: "<:carinho:1583942097629872148>",
    qrcode: "<:qrcod:1583941990720999524>",
    link: "<:link:1583943094074875986>",
    mutado: "<:mutado:1581922308744941661>",
    zlock: "<:zlock:1583519767438819491>"
  }
};

function isValidStreamingUrl(url) {
  if (!url) return false;

  try {
    const parsed = new URL(String(url).trim());
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;

    const isTwitchHost = host === "twitch.tv" || host === "www.twitch.tv";
    const isTwitchChannel = isTwitchHost && /^\/[a-zA-Z0-9_]{1,25}\/?$/.test(parsed.pathname);

    const isYouTubeHost = host === "youtube.com" || host === "www.youtube.com";
    const isYouTubeLive = isYouTubeHost &&
      parsed.pathname === "/watch" &&
      /^[a-zA-Z0-9_-]{11}$/.test(parsed.searchParams.get("v") || "");

    return isTwitchChannel || isYouTubeLive;
  } catch {
    return false;
  }
}

module.exports = {
  OWNER_ID,
  CONFIG,
  isValidStreamingUrl
};

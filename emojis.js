"use strict";

// Coleção oficial de emojis personalizados do Gojo.
// Os aliases antigos permanecem para compatibilidade com os módulos existentes.
const EMOJIS = Object.freeze({
  // Compatibilidade com os nomes já usados no bot
  booster: "<:caixa:1585192017363869849>",
  alerta: "<:alerta:1585198397101576275>",
  alerta_novo: "<:alerta:1585198397101576275>",
  autofalante: "<:conversa:1585190528654381137>",
  bolinha: "<:Bolinha:1585534472030392342>",
  bussola: "<:alvo:1585194263170383882>",
  canal: "<:lista:1585192148414894191>",
  chat: "<:conversa:1585190528654381137>",
  comandos: "<:teclas:1585192131503587368>",
  config: "<:config:1585198816947216496>",
  config_dashboard: "<:config:1585198816947216496>",
  controle: "<:config:1585198816947216496>",
  convite: "<:grupo:1585192095814123582>",
  dinheiro: "<:_moedas:1585190537290584196>",
  discord: "<:servidores:1585192140902891520>",
  estrelas: "<:estrela:1585196413996892162>",
  fone: "<:conversa:1585190528654381137>",
  foruns: "<:lista:1585192148414894191>",
  info: "<:informao:1585193218931429386>",
  integracao: "<:bot:1585195408785936514>",
  lock: "<:block:1585198407734141050>",
  logs: "<:logs:1585176280137998356>",
  lupa: "<:alvo:1585194263170383882>",
  martelo: "<:martelo:1585192046233391186>",
  microfone: "<:conversa:1585190528654381137>",
  musica: "<:luz:1585192070895640668>",
  nave: "<:raio:1585190082493812857>",
  olho: "<:informao:1585193218931429386>",
  positivo: "<:positivo:1585192081448771676>",
  presente: "<:caixa:1585192017363869849>",
  raio: "<:raio:1585190082493812857>",
  raio_novo: "<:raio:1585190082493812857>",
  regra: "<:prancheta:1585192088671232101>",
  cargo: "<:grupo:1585192095814123582>",
  seguranca: "<:segurana:1585192041107685526>",
  seguranca_nova: "<:segurana:1585192041107685526>",
  seta: "<:teclas:1585192131503587368>",
  sino: "<:alerta:1585198397101576275>",
  ticket: "<:ticket:1585192054869200938>",
  ticket_novo: "<:ticket:1585192054869200938>",
  trofeu: "<:trofu:1585194665483960540>",
  trofeu_novo: "<:trofu:1585194665483960540>",
  volume: "<:luz:1585192070895640668>",

  // Nomes oficiais da coleção nova
  moedas: "<:_moedas:1585190537290584196>",
  adicionar: "<:adicionar:1585196403964252261>",
  alvo: "<:alvo:1585194263170383882>",
  anel: "<:anel:1585194278211289170>",
  bot: "<:bot:1585195408785936514>",
  caixa: "<:caixa:1585192017363869849>",
  casa: "<:casa:1585192105985188023>",
  carteira: "<:carteira:1585192115812573244>",
  certo: "<:certo:1585190656001835028>",
  cronometro: "<:cronmetro:1585190708459999346>",
  dashboard: "<:dashboard:1585190552591138900>",
  data: "<:data:1585196395621523526>",
  erro: "<:erro:1585190664558346270>",
  escudoativo: "<:escudoativo:1585192124540788888>",
  estrela: "<:estrela:1585196413996892162>",
  grupo: "<:grupo:1585192095814123582>",
  historico: "<:histrico:1585192028042567781>",
  informacao: "<:informao:1585193218931429386>",
  lapis: "<:lapis:1585196386520145960>",
  lista: "<:lista:1585192148414894191>",
  luz: "<:luz:1585192070895640668>",
  martelo_admin: "<:martelo:1585192046233391186>",
  medalha: "<:medalha:1585194288642261003>",
  moeda: "<:moeda:1585194897525317682>",
  paleta: "<:paleta:1585192061722955826>",
  perfil: "<:perfil:1585194631476289536>",
  positivo_novo: "<:positivo:1585192081448771676>",
  prancheta: "<:prancheta:1585192088671232101>",
  saldo: "<:saldo:1585190517149274204>",
  servidores: "<:servidores:1585192140902891520>",
  teclas: "<:teclas:1585192131503587368>",
  conversa: "<:conversa:1585190528654381137>",
  posse: "<:posse:1585192159387189389>",
  block: "<:block:1585198407734141050>",
  lixo: "<:lixo:1585198808839753748>",
  addemojis: "<:addemojis:1585534669720649800>",
  Bolinha: "<:Bolinha:1585534472030392342>"
});

const storage = require("./storage");

// Aliases cadastrados no Dashboard ou por comando são resolvidos em tempo real.
module.exports = new Proxy(EMOJIS, {
  get(target, property, receiver) {
    if (typeof property !== "string") return Reflect.get(target, property, receiver);
    const custom = storage.getData().global.settings?.customEmojis || {};
    if (Object.prototype.hasOwnProperty.call(custom, property)) return custom[property];
    return Reflect.get(target, property, receiver);
  }
});

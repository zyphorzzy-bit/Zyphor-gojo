"use strict";
const storage=require("./storage");
const economy=require("./economy");
const locks=new Map();
const CATALOG=[
{id:"kaito",name:"Kaito, Lâmina Celeste",rarity:"Comum",power:18,series:"Lendas de Aço"},
{id:"mira",name:"Mira, Guardiã Lunar",rarity:"Comum",power:20,series:"Lendas de Aço"},
{id:"ren",name:"Ren, Punho de Fogo",rarity:"Comum",power:22,series:"Lendas de Aço"},
{id:"sora",name:"Sora, Vento Errante",rarity:"Rara",power:30,series:"Lendas de Aço"},
{id:"akemi",name:"Akemi, Oráculo Rubro",rarity:"Rara",power:34,series:"Lendas de Aço"},
{id:"raiden",name:"Raiden, Trovão Vivo",rarity:"Rara",power:36,series:"Lendas de Aço"},
{id:"yuki",name:"Yuki, Imperatriz do Gelo",rarity:"Épica",power:48,series:"Lendas de Aço"},
{id:"kael",name:"Kael, Rei das Chamas",rarity:"Épica",power:52,series:"Lendas de Aço"},
{id:"shiro",name:"Shiro, Eclipse Branco",rarity:"Lendária",power:70,series:"Lendas de Aço"},
{id:"noctis",name:"Noctis, Soberano do Vazio",rarity:"Lendária",power:76,series:"Lendas de Aço"},
{id:"astra",name:"Astra, Estrela Primordial",rarity:"Mítica",power:90,series:"Lendas de Aço"},
{id:"zenith",name:"Zenith, Origem do Cosmos",rarity:"Mítica",power:100,series:"Lendas de Aço"}
];
const PACKS={basico:{id:"basico",name:"Pacote Básico",price:300,cards:[["kaito","mira","ren","sora"],["mira","ren","akemi","raiden"],["kaito","sora","akemi","yuki"],["ren","sora","raiden","kael"]]},avancado:{id:"avancado",name:"Pacote Avançado",price:750,cards:[["sora","akemi","raiden","yuki"],["akemi","raiden","kael","shiro"],["raiden","yuki","shiro","noctis"],["yuki","kael","noctis","astra"]]}};
function withLock(key,fn){const prev=locks.get(key)||Promise.resolve();let release;const cur=new Promise(r=>release=r);locks.set(key,cur);return prev.then(fn).finally(()=>{release();if(locks.get(key)===cur)locks.delete(key);});}
function getDatabase(guildId){if(!guildId)throw Error("Servidor não identificado.");const s=storage.getServer(guildId);s.cards||={players:{},battles:{},listings:{}};s.cards.players||={};s.cards.battles||={};s.cards.listings||={};return s.cards;}
function getPlayer(guildId,userId){if(!userId)throw Error("Usuário não identificado.");const d=getDatabase(guildId);d.players[userId]||={userId,collection:{},packsOpened:{basico:0,avancado:0},createdAt:new Date().toISOString()};const p=d.players[userId];p.collection||={};p.packsOpened||={basico:0,avancado:0};return p;}
function getCard(id){return CATALOG.find(c=>c.id===String(id).toLowerCase())||null;}
function getPacks(){return Object.values(PACKS).map(p=>({id:p.id,name:p.name,price:p.price,cardCount:4}));}
function getPackPreview(guildId,userId,id){const pack=PACKS[String(id||"").toLowerCase()];if(!pack)throw Error("Pacote inválido. Escolha básico ou avançado.");const p=getPlayer(guildId,userId),index=p.packsOpened[pack.id]||0;return{...pack,index:index+1,cards:pack.cards[index%pack.cards.length].map(getCard)};}
async function openPack(guildId,userId,id){return withLock(guildId+":cards",async()=>{if(!economy.getEconomyStatus(guildId).enabled)throw Error("A economia deste servidor está desativada.");const preview=getPackPreview(guildId,userId,id);await economy.removeCoins(guildId,userId,preview.price,"Compra de "+preview.name);const p=getPlayer(guildId,userId);try{for(const card of preview.cards)p.collection[card.id]=(Number(p.collection[card.id])||0)+1;p.packsOpened[preview.id]=(p.packsOpened[preview.id]||0)+1;await storage.save();}catch(error){await economy.addCoins(guildId,userId,preview.price,"Estorno por falha ao abrir pacote").catch(e=>console.error("[GOJO CARDS] Falha no estorno:",e));throw error;}return{pack:preview.name,price:preview.price,cards:preview.cards,collection:getCollection(guildId,userId),packsOpened:p.packsOpened[preview.id]};});}
function getCollection(guildId,userId){const p=getPlayer(guildId,userId);return CATALOG.filter(c=>(Number(p.collection[c.id])||0)>0).map(c=>({...c,quantity:Number(p.collection[c.id])||0}));}
function getCollectionStats(guildId,userId){const p=getPlayer(guildId,userId),c=getCollection(guildId,userId);return{unique:c.length,total:c.reduce((n,x)=>n+x.quantity,0),catalogSize:CATALOG.length,packsOpened:Object.values(p.packsOpened).reduce((n,x)=>n+(Number(x)||0),0)};}
module.exports={CATALOG,getCard,getPacks,getPackPreview,openPack,getCollection,getCollectionStats};

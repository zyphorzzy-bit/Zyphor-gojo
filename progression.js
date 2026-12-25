"use strict";
const crypto=require("node:crypto"),storage=require("./storage"),locks=new Map();
const ACHIEVEMENTS=[
{id:"first_step",name:"Primeiro passo",description:"Ganhe XP pela primeira vez.",test:p=>p.totalXp>=1},
{id:"chat_100",name:"Presença constante",description:"Ganhe XP em 100 mensagens elegíveis.",test:p=>p.earnedMessages>=100},
{id:"level_5",name:"Em evolução",description:"Alcance o nível 5.",test:p=>p.level>=5},
{id:"level_10",name:"Veterano",description:"Alcance o nível 10.",test:p=>p.level>=10},
{id:"level_25",name:"Lenda da comunidade",description:"Alcance o nível 25.",test:p=>p.level>=25}];
function withLock(key,fn){const prev=locks.get(key)||Promise.resolve();let release;const cur=new Promise(r=>release=r);locks.set(key,cur);return prev.then(fn).finally(()=>{release();if(locks.get(key)===cur)locks.delete(key);});}
function getProgression(guildId){if(!guildId)throw Error("Servidor não identificado.");const s=storage.getServer(guildId);s.progression||={players:{}};s.progression.players||={};return s.progression;}
function getPlayer(guildId,userId){if(!userId)throw Error("Usuário não identificado.");const d=getProgression(guildId);d.players[userId]||={userId,level:1,xp:0,totalXp:0,earnedMessages:0,lastMessageXpAt:0,achievements:[],createdAt:new Date().toISOString()};const p=d.players[userId];p.level=Math.max(1,Number(p.level)||1);p.xp=Math.max(0,Number(p.xp)||0);p.totalXp=Math.max(0,Number(p.totalXp)||0);p.earnedMessages=Math.max(0,Number(p.earnedMessages)||0);p.achievements=Array.isArray(p.achievements)?p.achievements:[];return p;}
function xpForNextLevel(level){return Math.max(100,Math.floor(100+(Math.max(1,level)-1)*35));}
function unlock(p){const out=[];for(const a of ACHIEVEMENTS)if(!p.achievements.includes(a.id)&&a.test(p)){p.achievements.push(a.id);out.push(a);}return out;}
async function awardMessage(guildId,userId,content,now=Date.now()){if(String(content||"").trim().length<5)return null;return withLock(guildId+":progression",async()=>{const p=getPlayer(guildId,userId);if(now-p.lastMessageXpAt<60000)return null;const amount=crypto.randomInt(10,16);p.lastMessageXpAt=now;p.xp+=amount;p.totalXp+=amount;p.earnedMessages++;let levelsGained=0;while(p.xp>=xpForNextLevel(p.level)){p.xp-=xpForNextLevel(p.level);p.level++;levelsGained++;}const achievements=unlock(p);await storage.save();return{amount,level:p.level,levelsGained,xp:p.xp,nextLevelXp:xpForNextLevel(p.level),totalXp:p.totalXp,achievements};});}
function getProfile(guildId,userId){const p=getPlayer(guildId,userId);return{...p,nextLevelXp:xpForNextLevel(p.level),achievementDetails:ACHIEVEMENTS.filter(a=>p.achievements.includes(a.id))};}
function getLeaderboard(guildId,limit=10){return Object.values(getProgression(guildId).players).sort((a,b)=>b.level-a.level||b.totalXp-a.totalXp).slice(0,Math.max(1,Math.min(Number(limit)||10,100))).map(p=>({userId:p.userId,level:p.level,totalXp:p.totalXp,achievements:p.achievements.length}));}
function getRankConfig(guildId){const s=storage.getServer(guildId);s.progression||={players:{}};s.progression.settings||={economy:{enabled:false,channelId:null,resetPeriod:"weekly",leaderboardLimit:10,firstRoleId:null,secondRoleId:null,thirdRoleId:null},messages:{enabled:false,channelId:null,resetPeriod:"weekly",leaderboardLimit:10,firstRoleId:null,secondRoleId:null,thirdRoleId:null},calls:{enabled:false,channelId:null,resetPeriod:"weekly",leaderboardLimit:10,firstRoleId:null,secondRoleId:null,thirdRoleId:null}};return s.progression.settings;}
async function updateRankConfig(guildId,changes){const current=getRankConfig(guildId);Object.assign(current,changes);await storage.save();return current;}
function getAchievements(){return ACHIEVEMENTS.map(({id,name,description})=>({id,name,description}));}
module.exports={awardMessage,getProfile,getLeaderboard,getAchievements,xpForNextLevel,getRankConfig,updateRankConfig};

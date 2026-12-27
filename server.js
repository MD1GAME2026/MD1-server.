import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

app.get("/", (req, res) => {
  res.send("MD1 server is running!");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", game: "MD1" });
});

const worlds = new Map();
const wallets = new Map();
const playerPets = new Map();
const equippedPets = new Map();
const inventories = new Map();
const parkourRewardAt = new Map();
const LOOK_OPTIONS = {
 gender:["Мальчик","Девочка"],eyes:["Синие","Зелёные","Карие","Узкие","Большие"],
 shirt:["Красная","Синяя","Розовая","Жёлтая","Радужная"],
 pants:["Красные","Синие","Жёлтые","Розовые","Разноцветные"],
 shorts:["Нет","Шорты красные","Шорты синие","Шорты жёлтые","Шорты розовые","Шорты разноцветные"],
 cap:["Красная","Синяя","Розовая","Радужная","Жёлтая","Без кепки"],
 hair:["Короткие","Длинные","Без волос","Кудрявые"],
 glasses:["Разноцветные","В крапинку","Красные","Розовые","Жёлтые","Без очков"],
 girlOutfit:["Платье","Юбка"],skirt:["Розовая","Жёлтая","Красная в белый горошек","Фиолетовая","Простая красная"],
 shoes:["Кроссовки","Туфли на каблуке"]
};
function sanitizeLook(value) {
 if (!value || typeof value !== "object" || Array.isArray(value)) return null;
 const clean = {};
 for (const [key, options] of Object.entries(LOOK_OPTIONS)) {
   if (options.includes(value[key])) clean[key] = value[key];
 }
 return Object.keys(clean).length >= 3 ? clean : null;
}
const ITEM_CATALOG = {
 apple:{coins:500,crystals:1,kind:"food",effect:1},watermelon:{coins:1500,crystals:10,kind:"food",effect:5},melon:{coins:2500,crystals:15,kind:"food",effect:10},
 sofa:{coins:500,kind:"furniture"},bed:{coins:500,kind:"furniture"},lamp:{coins:500,kind:"furniture"},armchair:{coins:750,kind:"furniture"},table:{coins:750,kind:"furniture"},computer:{coins:1000,kind:"furniture"},
 petSkin1:{coins:500,crystals:1,kind:"petSkin"},petSkin2:{coins:700,crystals:5,kind:"petSkin"},petSkin3:{coins:900,crystals:10,kind:"petSkin"},petSkin4:{coins:1000,crystals:15,kind:"petSkin"},petSkin5:{coins:5000,crystals:75,kind:"petSkin"},
 swordWood:{coins:300,kind:"weapon"},bowWood:{coins:400,kind:"weapon"},axeWood:{coins:350,kind:"weapon"},hammerWood:{coins:400,kind:"weapon"},shieldWood:{coins:300,kind:"weapon"},
 swordStone:{coins:700,kind:"weapon"},bowStone:{coins:800,kind:"weapon"},axeStone:{coins:750,kind:"weapon"},hammerStone:{coins:800,kind:"weapon"},shieldStone:{coins:700,kind:"weapon"},
 swordIron:{coins:1500,kind:"weapon"},bowIron:{coins:1700,kind:"weapon"},axeIron:{coins:1600,kind:"weapon"},hammerIron:{coins:1700,kind:"weapon"},shieldIron:{coins:1500,kind:"weapon"},
 armorBronze:{coins:1200,kind:"armor"},armorSilver:{coins:2500,kind:"armor"},armorDiamond:{coins:5000,kind:"armor"},
 hugeJump:{coins:1250,kind:"potion"},flash:{coins:1250,kind:"potion"},healer:{coins:1400,kind:"potion"},extraHearts:{coins:1500,kind:"potion"}
};
const PET_CATALOG = { cat:{coins:2000,crystals:20}, dog:{coins:2000,crystals:20}, parrot:{coins:3000,crystals:50}, mouse:{coins:3000,crystals:30}, hamster:{coins:3000,crystals:30} };
const MAP_LIMIT = 88;
const MAX_PLAYERS = 100;
const battleQueues = new Map();
const battleMatches = new Map();

// Общие для каждого сервера монеты. Их расположение одинаково у всех игроков.
function createPickups() {
  const types = [
    { count: 500, value: 5, kind: "bronze" },
    { count: 100, value: 15, kind: "silver" },
    { count: 50, value: 50, kind: "gold" },
    { count: 10, value: 100, kind: "ruby" },
    { count: 5, value: 500, kind: "diamond" },
    { count: 1, value: 1000, kind: "crown" }
  ];
  let seed = 20261202;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pickups = [];
  for (const type of types) {
    for (let i = 0; i < type.count; i++) {
      let x = 0, z = 0, attempts = 0;
      do {
        x = -82 + random() * 164;
        z = -82 + random() * 164;
        attempts++;
      } while (
        attempts < 100 &&
        (Math.abs(x) < 9 || Math.abs(z) < 9 ||
         (Math.abs(x) < 18 && Math.abs(z) < 18))
      );
      pickups.push({
        id: type.kind + "-" + i,
        x: Math.round(x * 10) / 10,
        z: Math.round(z * 10) / 10,
        value: type.value,
        kind: type.kind
      });
    }
  }
  return pickups;
}

function getWorldState(id) {
  if (!worldStates.has(id)) {
    worldStates.set(id, { pickups: createPickups(), collected: new Set() });
  }
  return worldStates.get(id);
}

const worldStates = new Map();

function getWorld(id) {
  if (!worlds.has(id)) {
    worlds.set(id, new Map());
  }
  return worlds.get(id);
}

function send(ws, data) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(world, data, except = null) {
  for (const player of world.values()) {
    if (player.ws !== except) {
      send(player.ws, data);
    }
  }
}

wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    let message;

    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (message.type === "join") {
      const serverId = String(message.serverId || "server-1").slice(0, 50);
      const playerId = String(message.playerId || "").slice(0, 50);

      if (!playerId) {
        send(ws, { type: "error", message: "Player ID required" });
        return;
      }

      const world = getWorld(serverId);

      if (world.size >= MAX_PLAYERS && !world.has(playerId)) {
        send(ws, { type: "error", message: "Server is full" });
        return;
      }

      if (ws.world && ws.playerId) {
        ws.world.delete(ws.playerId);
        broadcast(ws.world, {
          type: "playerLeft",
          playerId: ws.playerId
        });
      }

      ws.world = world;
      ws.playerId = playerId;

      const player = {
        ws,
        x: 0,
        y: 0,
        z: 12,
        rotation: 0,
        look: sanitizeLook(message.look)
      };

      world.set(playerId, player);

      if (!wallets.has(playerId)) wallets.set(playerId, { coins: 1000, crystals: 0 });
      const wallet = wallets.get(playerId);
      if (!playerPets.has(playerId) && Array.isArray(message.pets)) {
        const allowedPets = new Set(Object.keys(PET_CATALOG));
        const restoredPets = message.pets
          .filter(p => p && allowedPets.has(String(p.id)))
          .map(p => ({ id:String(p.id), skin:Math.max(1,Math.min(5,Number(p.skin)||1)) }))
          .filter((p,i,arr) => arr.findIndex(x => x.id===p.id)===i);
        if (restoredPets.length) playerPets.set(playerId, restoredPets);
      }
      const pets = playerPets.get(playerId) || [];
      const inventory = inventories.get(playerId) || {};
      const worldState = getWorldState(serverId);

      send(ws, {
        type: "welcome",
        wallet,
        pets,
        equippedPet: equippedPets.get(playerId) || null,
        inventory,
        look: player.look,
        pickups: worldState.pickups.filter(p => !worldState.collected.has(p.id)),
        playerId,
        players: [...world.entries()]
          .filter(([id]) => id !== playerId)
          .map(([id, p]) => ({
            playerId: id,
            x: p.x,
            y: p.y,
            z: p.z,
            rotation: p.rotation,
            look: p.look
          }))
      });

      broadcast(world, {
        type: "playerJoined",
        player: {
          playerId,
          x: player.x,
          y: player.y,
          z: player.z,
          rotation: player.rotation,
          look: player.look
        }
      }, ws);
    }

    if (message.type === "collectPickup" && ws.world && ws.playerId) {
      const player = ws.world.get(ws.playerId);
      if (!player) return;
      const worldState = getWorldState(String(message.serverId || "server-1"));
      const pickup = worldState.pickups.find(p => p.id === message.pickupId);
      if (!pickup || worldState.collected.has(pickup.id)) return;
      const distance = Math.hypot(player.x - pickup.x, player.z - pickup.z);
      if (distance > 3.2) {
        send(ws, { type:"pickupRejected", pickupId:pickup.id, message:"Подойди ближе к монете" });
        return;
      }

      worldState.collected.add(pickup.id);
      const wallet = wallets.get(ws.playerId) || { coins: 1000, crystals: 0 };
      wallet.coins += pickup.value;
      wallets.set(ws.playerId, wallet);

      broadcast(ws.world, { type: "pickupCollected", pickupId: pickup.id, playerId: ws.playerId });
      send(ws, { type: "walletUpdate", wallet, gained: pickup.value });
    }


    if (message.type === "exchange" && ws.world && ws.playerId) {
      const wallet = wallets.get(ws.playerId);
      if (!wallet) return;
      const direction = message.direction;
      const cost = Number(message.cost);
      const gain = Number(message.gain);
      const allowed = direction === "coinsToCrystals"
        ? [[500,1],[1000,5],[5000,10]]
        : direction === "crystalsToCoins"
          ? [[1,100],[5,2500],[50,10000]] : [];
      if (!allowed.some(([c,g]) => c === cost && g === gain)) {
        send(ws,{type:"exchangeResult",ok:false,message:"Такого обмена нет"});
        return;
      }
      const currency = direction === "coinsToCrystals" ? "coins" : "crystals";
      const reward = direction === "coinsToCrystals" ? "crystals" : "coins";
      if (wallet[currency] < cost) {
        send(ws,{type:"exchangeResult",ok:false,message:"Недостаточно средств для обмена"});
        return;
      }
      wallet[currency] -= cost;
      wallet[reward] += gain;
      wallets.set(ws.playerId,wallet);
      send(ws,{type:"exchangeResult",ok:true,wallet});
    }


    if (message.type === "buyPet" && ws.world && ws.playerId) {
      const petId = String(message.petId || "");
      const currency = message.currency === "crystals" ? "crystals" : "coins";
      const price = PET_CATALOG[petId];
      const wallet = wallets.get(ws.playerId);
      if (!price || !wallet) {
        send(ws, { type:"petPurchaseResult", ok:false, message:"Такого питомца нет в магазине" });
        return;
      }
      const owned = playerPets.get(ws.playerId) || [];
      if (owned.some(p => p.id === petId)) {
        send(ws, { type:"petPurchaseResult", ok:false, message:"Этот питомец у тебя уже есть", pets:owned, wallet });
        return;
      }
      if (wallet[currency] < price[currency]) {
        send(ws, { type:"petPurchaseResult", ok:false, message:"Недостаточно " + (currency === "coins" ? "монет" : "кристаллов"), pets:owned, wallet });
        return;
      }
      wallet[currency] -= price[currency];
      owned.push({ id:petId, skin:1 });
      playerPets.set(ws.playerId, owned);
      equippedPets.set(ws.playerId, petId);
      wallets.set(ws.playerId, wallet);
      send(ws, { type:"petPurchaseResult", ok:true, message:"Питомец куплен!", pets:owned, wallet });
    }

    if (message.type === "equipPet" && ws.world && ws.playerId) {
      const petId = message.petId ? String(message.petId) : "";
      const owned = playerPets.get(ws.playerId) || [];
      if (petId && !owned.some(p => p.id === petId)) { send(ws,{type:"error",message:"Сначала купи этого питомца."}); return; }
      if(petId) equippedPets.set(ws.playerId,petId); else equippedPets.delete(ws.playerId);
      send(ws, { type:"petEquipped", petId:petId || null, pets:owned });
    }

    if(message.type==="battleJoin"&&ws.world&&ws.playerId){
      const desired=Math.max(2,Math.min(10,Number(message.desired)||2));
      const sid=String(message.serverId||"server-1");
      const armor=String(message.armor||"Деревянная");
      const armorItem={"Бронзовая":"armorBronze","Серебряная":"armorSilver","Алмазная":"armorDiamond"}[armor];
      const ownedArmor=inventories.get(ws.playerId)||{};
      if(armorItem&&!(ownedArmor[armorItem]>0)){send(ws,{type:"error",message:"Сначала купи эту броню в магазине!"});return;}
      if(!["Деревянная","Бронзовая","Серебряная","Алмазная"].includes(armor)){send(ws,{type:"error",message:"Неизвестный тип брони"});return;}
      let q=battleQueues.get(sid)||{players:new Map(),desired,mapVotes:new Map()};
      if(q.players.size===0)q.desired=desired;
      q.players.set(ws.playerId,{ws,map:String(message.map||"Лес"),weapon:String(message.weapon||"Меч"),armor});
      q.mapVotes.set(ws.playerId,String(message.map||"Лес"));
      battleQueues.set(sid,q);
      for(const p of q.players.values())send(p.ws,{type:"battleQueue",count:q.players.size,desired:q.desired});
      if(q.players.size>=q.desired){
        const votes={};for(const m of q.mapVotes.values())votes[m]=(votes[m]||0)+1;
        const map=Object.keys(votes).sort((a,b)=>votes[b]-votes[a])[0]||"Лес";
        const match={players:new Map(),map,started:Date.now()};
        let n=0;for(const [id,p] of q.players){const spawn={x:(n%5)*3-6,z:150+Math.floor(n/5)*3};match.players.set(id,{...p,lives:50,spawn});send(p.ws,{type:"battleStart",map,spawn});n++;}
        battleMatches.set(sid,match);battleQueues.delete(sid);
      }
    }
    if(message.type==="battleLeave"&&ws.world&&ws.playerId){
      const sid=String(message.serverId||"server-1");const q=battleQueues.get(sid);if(q){q.players.delete(ws.playerId);q.mapVotes.delete(ws.playerId);if(!q.players.size)battleQueues.delete(sid);}
      const m=battleMatches.get(sid);if(m)m.players.delete(ws.playerId);
    }
    if(message.type==="battleAttack"&&ws.world&&ws.playerId){
      const sid=String(message.serverId||"server-1"),m=battleMatches.get(sid),attacker=ws.world.get(ws.playerId),fighter=m?.players.get(ws.playerId);
      if(!m||!attacker||!fighter||fighter.lives<=0)return;
      let target=null,dist=3.2;
      for(const [id,f] of m.players){if(id===ws.playerId||f.lives<=0)continue;const p=ws.world.get(id);if(!p)continue;const d=Math.hypot(attacker.x-p.x,attacker.z-p.z);if(d<dist){dist=d;target=f;}}
      if(!target){send(ws,{type:"battleUpdate",lives:fighter.lives,message:"Рядом нет соперника"});return;}
      const dmg= fighter.weapon==="Топор"?2:fighter.armor==="Железная"?3:1;
      target.lives=Math.max(0,target.lives-dmg);
      for(const f of m.players.values())send(f.ws,{type:"battleUpdate",lives:f.lives,message:"Игрок получил "+dmg+" урона"});
      const alive=[...m.players.values()].filter(f=>f.lives>0);
      if(alive.length<=1){for(const f of m.players.values())send(f.ws,{type:"battleResult",message:f.lives>0?"Победа! Награда: 1000 монет":"Бой завершён"});battleMatches.delete(sid);}
    }
    if(message.type==="useFood"&&ws.world&&ws.playerId){
      const foodId=String(message.foodId||"");
      const food=ITEM_CATALOG[foodId];
      const wallet=inventories.get(ws.playerId)||{};
      if(!food||food.kind!=="food"){send(ws,{type:"foodUseResult",ok:false,message:"Это нельзя съесть",inventory:wallet});return;}
      if((wallet[foodId]||0)<1){send(ws,{type:"foodUseResult",ok:false,message:"У тебя нет этой еды",inventory:wallet});return;}
      wallet[foodId]-=1;
      inventories.set(ws.playerId,wallet);
      send(ws,{type:"foodUseResult",ok:true,gain:food.effect,inventory:wallet,message:"Съедено! Сытость восстановлена на "+food.effect+"%."});
    }

    if(message.type==="placeFurniture"&&ws.world&&ws.playerId){
      const id=String(message.itemId||"");
      const item=ITEM_CATALOG[id];
      const inv=inventories.get(ws.playerId)||{};
      if(!item||item.kind!=="furniture"){
        send(ws,{type:"furniturePlaceResult",ok:false,itemId:id,message:"Этот предмет нельзя разместить",inventory:inv});
        return;
      }
      if((Number(inv[id])||0)<1){
        send(ws,{type:"furniturePlaceResult",ok:false,itemId:id,message:"Нет свободного предмета в инвентаре",inventory:inv});
        return;
      }
      inv[id]-=1;
      inventories.set(ws.playerId,inv);
      send(ws,{type:"furniturePlaceResult",ok:true,itemId:id,color:Math.max(0,Math.min(6,Number(message.color)||0)),position:Math.max(0,Math.min(2,Number(message.position)||0)),inventory:inv,message:"Предмет размещён в комнате!"});
    }

    if(message.type==="buyItem"&&ws.world&&ws.playerId){
      const id=String(message.itemId||""),currency=message.currency==="crystals"?"crystals":"coins",item=ITEM_CATALOG[id],wallet=wallets.get(ws.playerId);
      if(!item||!wallet){send(ws,{type:"itemPurchaseResult",ok:false,message:"Товар не найден"});return;}
      const price=item[currency];
      if(price==null){send(ws,{type:"itemPurchaseResult",ok:false,message:"Этот товар нельзя купить за выбранную валюту"});return;}
      const inv=inventories.get(ws.playerId)||{};
      if(wallet[currency]<price){send(ws,{type:"itemPurchaseResult",ok:false,message:"Недостаточно средств",wallet,inventory:inv});return;}
      if(item.kind==="petSkin"){
        const petId=String(message.petId||"");
        const owned=playerPets.get(ws.playerId)||[];
        const pet=owned.find(p=>p.id===petId);
        if(!pet){send(ws,{type:"itemPurchaseResult",ok:false,message:"Сначала выбери своего питомца!",wallet,inventory:inv,pets:owned});return;}
        const skinNumber=Number(id.replace("petSkin",""));
        if(!Number.isInteger(skinNumber)||skinNumber<1||skinNumber>5){send(ws,{type:"itemPurchaseResult",ok:false,message:"Неизвестный скин питомца",wallet,inventory:inv,pets:owned});return;}
        wallet[currency]-=price;
        pet.skin=skinNumber;
        wallets.set(ws.playerId,wallet);
        playerPets.set(ws.playerId,owned);
        send(ws,{type:"itemPurchaseResult",ok:true,message:"Скин применён к питомцу!",wallet,inventory:inv,pets:owned,petSkinApplied:{petId,skin:skinNumber}});
        return;
      }
      wallet[currency]-=price;inv[id]=(inv[id]||0)+1;wallets.set(ws.playerId,wallet);inventories.set(ws.playerId,inv);
      send(ws,{type:"itemPurchaseResult",ok:true,message:"Покупка успешна!",wallet,inventory:inv});
    }

    if (message.type === "setLook" && ws.world && ws.playerId) {
      const player = ws.world.get(ws.playerId);
      const look = sanitizeLook(message.look);
      if (!player || !look) {
        send(ws, { type:"lookResult", ok:false, message:"Не удалось сохранить внешний вид" });
        return;
      }
      player.look = look;
      broadcast(ws.world, { type:"playerLook", playerId:ws.playerId, look });
      send(ws, { type:"lookResult", ok:true, look });
    }

    if(message.type==="parkourComplete"&&ws.world&&ws.playerId){
      const player=ws.world.get(ws.playerId);
      if(!player)return;
      if(player.z>-24.5||Math.abs(player.x+12.25)>4.5){
        send(ws,{type:"parkourReward",ok:false,message:"Доберись до золотой арки, чтобы получить награду."});
        return;
      }
      const now=Date.now(),last=parkourRewardAt.get(ws.playerId)||0;
      if(now-last<60000){
        send(ws,{type:"parkourReward",ok:false,message:"Награда за это прохождение уже получена."});
        return;
      }
      const wallet=wallets.get(ws.playerId)||{coins:1000,crystals:0};
      wallet.coins+=25;
      wallets.set(ws.playerId,wallet);
      parkourRewardAt.set(ws.playerId,now);
      send(ws,{type:"parkourReward",ok:true,wallet,gained:25});
    }

    if (message.type === "move" && ws.world && ws.playerId) {
      const player = ws.world.get(ws.playerId);
      if (!player) return;

      const values = [message.x, message.y, message.z, message.rotation].map(Number);
      if (!values.every(Number.isFinite)) return;
      player.x = Math.max(-MAP_LIMIT, Math.min(MAP_LIMIT, values[0]));
      player.y = Math.max(0, Math.min(30, values[1]));
      player.z = Math.max(-MAP_LIMIT, Math.min(MAP_LIMIT, values[2]));
      player.rotation = values[3];

      // Рассылаем позицию всем остальным игрокам этого же сервера.
      broadcast(ws.world, {
        type: "playerMoved",
        playerId: ws.playerId,
        x: player.x,
        y: player.y,
        z: player.z,
        rotation: player.rotation
      }, ws);
    }
  });

  ws.on("close", () => {
    if (ws.world && ws.playerId) {
      ws.world.delete(ws.playerId);

      broadcast(ws.world, {
        type: "playerLeft",
        playerId: ws.playerId
      });
    }
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`MD1 server listening on ${PORT}`);
});

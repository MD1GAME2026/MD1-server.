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

const coinTypes = [
  { type: "bronze", count: 500, value: 5 },
  { type: "silver", count: 100, value: 15 },
  { type: "gold", count: 50, value: 50 },
  { type: "rare", count: 10, value: 100 },
  { type: "diamond", count: 5, value: 500 },
  { type: "legendary", count: 1, value: 1000 }
];

const worlds = new Map();

function createCoins() {
  const coins = [];

  for (const item of coinTypes) {
    for (let i = 0; i < item.count; i++) {
      coins.push({
        id: `${item.type}-${i}`,
        type: item.type,
        value: item.value,
        x: Math.random() * 90 - 45,
        z: Math.random() * 90 - 45
      });
    }
  }

  return coins;
}

function getWorld(serverId) {
  if (!worlds.has(serverId)) {
    worlds.set(serverId, {
      coins: createCoins(),
      balances: new Map()
    });
  }

  return worlds.get(serverId);
}

function send(ws, data) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(serverId, data) {
  for (const client of wss.clients) {
    if (client.serverId === serverId) {
      send(client, data);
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

      ws.serverId = serverId;
      ws.playerId = playerId;

      const world = getWorld(serverId);

      if (!world.balances.has(playerId)) {
        world.balances.set(playerId, 0);
      }

      send(ws, {
        type: "welcome",
        coins: world.coins,
        balance: world.balances.get(playerId)
      });
    }

    if (message.type === "collect" && ws.serverId && ws.playerId) {
      const world = getWorld(ws.serverId);
      const index = world.coins.findIndex(
        coin => coin.id === message.coinId
      );

      if (index === -1) return;

      const [coin] = world.coins.splice(index, 1);
      const balance =
        (world.balances.get(ws.playerId) || 0) + coin.value;

      world.balances.set(ws.playerId, balance);

      broadcast(ws.serverId, {
        type: "coinCollected",
        coinId: coin.id,
        playerId: ws.playerId,
        balance
      });

      if (world.coins.length === 0) {
        world.coins = createCoins();

        broadcast(ws.serverId, {
          type: "coinsRespawned",
          coins: world.coins
        });
      }
    }
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`MD1 server listening on ${PORT}`);
});

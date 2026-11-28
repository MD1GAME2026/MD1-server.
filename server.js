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
const MAX_PLAYERS = 100;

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
        rotation: 0
      };

      world.set(playerId, player);

      send(ws, {
        type: "welcome",
        playerId,
        players: [...world.entries()]
          .filter(([id]) => id !== playerId)
          .map(([id, p]) => ({
            playerId: id,
            x: p.x,
            y: p.y,
            z: p.z,
            rotation: p.rotation
          }))
      });

      broadcast(world, {
        type: "playerJoined",
        player: {
          playerId,
          x: player.x,
          y: player.y,
          z: player.z,
          rotation: player.rotation
        }
      }, ws);
    }

    if (message.type === "move" && ws.world && ws.playerId) {
      const player = ws.world.get(ws.playerId);
      if (!player) return;

      player.x = Number(message.x) || 0;
      player.y = Number(message.y) || 0;
      player.z = Number(message.z) || 0;
      player.rotation = Number(message.rotation) || 0;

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

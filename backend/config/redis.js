import { createClient } from "redis";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, "../.env") });

const redisUrl =
  process.env.REDIS_URL ||
  (process.env.REDIS_HOST
    ? `redis://default:${process.env.REDIS_PASSWORD || ""}@${process.env.REDIS_HOST}:${process.env.REDIS_PORT || 6379}`
    : null);

const MAX_RETRIES = 3;
const RETRY_COOLDOWN_MS = 60_000;

let connectPromise = null;
let lastFailureTime = 0;
let lastErrorMessage = "";

const client = createClient({
  url: redisUrl || "redis://localhost:6379",
  socket: {
    connectTimeout: 5000,
    // Stop retrying after MAX_RETRIES so server startup and requests can fall back cleanly.
    reconnectStrategy: (retries) => {
      if (retries >= MAX_RETRIES) {
        return new Error("Redis max reconnection attempts reached");
      }
      return Math.min((retries + 1) * 250, 2000);
    },
  },
});

client.on("error", (err) => {
  const msg = err?.message || String(err);
  if (msg !== lastErrorMessage) {
    lastErrorMessage = msg;
    console.error("[Redis] Error:", msg);
  }
});

client.on("connect", () => {
  lastErrorMessage = "";
  lastFailureTime = 0;
  console.log("[Redis] Connected");
});

/**
 * Connects the shared Redis client with a retry cap and cooldown on failure.
 */
export async function connectRedis() {
  if (!redisUrl) {
    throw new Error("Redis is not configured (missing REDIS_URL or REDIS_HOST)");
  }

  if (client.isReady) {
    return client;
  }

  if (lastFailureTime && Date.now() - lastFailureTime < RETRY_COOLDOWN_MS) {
    throw new Error(`Redis unavailable (${lastErrorMessage || "connection failed"})`);
  }

  if (!connectPromise) {
    connectPromise = (async () => {
      try {
        if (!client.isOpen) {
          await client.connect();
        }
        return client;
      } catch (err) {
        lastFailureTime = Date.now();
        lastErrorMessage = err?.message || String(err);
        if (client.isOpen) {
          await client.disconnect().catch(() => {});
        }
        throw err;
      } finally {
        connectPromise = null;
      }
    })();
  }

  return connectPromise;
}

export default client;

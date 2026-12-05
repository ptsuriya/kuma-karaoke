import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zodToJsonSchema } from "zod-to-json-schema";
import { songRequestSchema } from "../src/song-request.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(__dirname, "../schema/song-request.schema.json");

const schema = zodToJsonSchema(songRequestSchema, {
  name: "SongRequest",
  $refStrategy: "none",
});

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(schema, null, 2) + "\n", "utf8");
console.log(`wrote ${outPath}`);

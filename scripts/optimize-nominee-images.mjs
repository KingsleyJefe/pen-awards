import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import sharp from "sharp";

const BUCKET = "awards-photos";
const APPLY = process.argv.includes("--apply");
const PAGE_SIZE = 100;

function readEnv(text) {
  text = text.replace(/^\uFEFF/, "");
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith("#")) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    values[match[1]] = value;
  }
  return values;
}

async function loadCredentials() {
  let envText;
  try {
    envText = await readFile(path.resolve(process.cwd(), ".env"), "utf8");
  } catch {
    throw new Error("Missing project .env. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY locally, then rerun.");
  }
  const env = readEnv(envText);
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || "";
  if (!url || !key) throw new Error(".env must define SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  return { url, key };
}

function encodedPath(objectPath) {
  return objectPath.split("/").map(encodeURIComponent).join("/");
}

function apiError(status) {
  const error = new Error(`Supabase request failed (HTTP ${status}). Check the project URL, key permissions, and Storage/REST settings.`);
  error.retryable = [408, 429, 500, 502, 503, 504].includes(status);
  return error;
}

function makeClient(url, key) {
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  return {
    async list(prefix = "", offset = 0) {
      const response = await fetch(`${url}/storage/v1/object/list/${BUCKET}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ prefix, limit: PAGE_SIZE, offset, sortBy: { column: "name", order: "asc" } })
      });
      if (!response.ok) throw apiError(response.status);
      return response.json();
    },
    async download(objectPath) {
      const attempts = 4;
      let lastError;
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const response = await fetch(`${url}/storage/v1/object/${BUCKET}/${encodedPath(objectPath)}`, { headers });
          if (!response.ok) {
            const error = apiError(response.status);
            if (!error.retryable || attempt === attempts) throw error;
            lastError = error;
          } else {
            return Buffer.from(await response.arrayBuffer());
          }
        } catch (error) {
          if (error.retryable === false || attempt === attempts) throw error;
          lastError = error;
        }
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
      }
      throw lastError || new Error("Image download failed after retries.");
    },
    async upload(objectPath, buffer) {
      const response = await fetch(`${url}/storage/v1/object/${BUCKET}/${encodedPath(objectPath)}`, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "image/webp",
          "cache-control": "max-age=31536000",
          "x-upsert": "true"
        },
        body: buffer
      });
      if (!response.ok) throw apiError(response.status);
    },
    async nominees(offset) {
      const end = offset + PAGE_SIZE - 1;
      const response = await fetch(`${url}/rest/v1/award_nominees?select=id,photo_url&photo_url=not.is.null&order=id`, {
        headers: { ...headers, Range: `${offset}-${end}`, Prefer: "count=exact" }
      });
      if (!response.ok) throw apiError(response.status);
      return response.json();
    },
    async updateNominee(id, oldPhotoUrl, photoUrl) {
      const endpoint = new URL(`${url}/rest/v1/award_nominees`);
      endpoint.searchParams.set("id", `eq.${id}`);
      endpoint.searchParams.set("photo_url", `eq.${oldPhotoUrl}`);
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({ photo_url: photoUrl })
      });
      if (!response.ok) throw apiError(response.status);
      const updated = await response.json();
      if (!updated.length) throw new Error("A nominee photo changed during the run; its database row was left untouched.");
    },
    publicUrl(objectPath) {
      return `${url}/storage/v1/object/public/${BUCKET}/${encodedPath(objectPath)}`;
    }
  };
}

async function listAllImages(client) {
  const files = [];
  async function visit(prefix = "") {
    let offset = 0;
    while (true) {
      const entries = await client.list(prefix, offset);
      for (const entry of entries) {
        const objectPath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.id == null && !entry.metadata) {
          await visit(objectPath);
        } else if (!/\.optimized-[a-f0-9]{8}\.webp$/i.test(entry.name) && isImage(entry)) {
          files.push({ path: objectPath, size: Number(entry.metadata?.size) || 0, type: entry.metadata?.mimetype || "" });
        }
      }
      if (entries.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;

    }
  }
  await visit("");
  return files;
}

function isImage(entry) {
  return String(entry.metadata?.mimetype || "").startsWith("image/") || /\.(avif|bmp|gif|heic|heif|jpe?g|png|tiff?|webp)$/i.test(entry.name);
}

function pathFromPhotoUrl(value, projectOrigin) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.origin !== projectOrigin) return null;
    const markers = [
      `/storage/v1/object/public/${BUCKET}/`,
      `/storage/v1/object/authenticated/${BUCKET}/`,
      `/storage/v1/object/sign/${BUCKET}/`,
      `/storage/v1/render/image/public/${BUCKET}/`
    ];
    const marker = markers.find((candidate) => parsed.pathname.includes(candidate));
    if (!marker) return null;
    const raw = parsed.pathname.slice(parsed.pathname.indexOf(marker) + marker.length);
    return raw.split("/").map((segment) => decodeURIComponent(segment)).join("/");
  } catch {
    return null;
  }
}

function destinationFor(sourcePath, sourceBuffer) {
  const extension = path.posix.extname(sourcePath);
  const stem = extension ? sourcePath.slice(0, -extension.length) : sourcePath;
  const suffix = createHash("sha256").update(sourceBuffer).digest("hex").slice(0, 8);
  return `${stem}.optimized-${suffix}.webp`;
}

async function loadNominees(client) {
  const rows = [];
  let offset = 0;
  while (true) {
    const page = await client.nominees(offset);
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

function formatBytes(bytes) {
  const kb = bytes / 1024;
  return `${bytes.toLocaleString()} B (${kb.toFixed(1)} KB)`;
}

async function main() {
  const { url, key } = await loadCredentials();
  const client = makeClient(url, key);
  const files = await listAllImages(client);
  const rows = await loadNominees(client);
  const projectOrigin = new URL(url).origin;
  const byPath = new Map();
  for (const row of rows) {
    const currentPath = pathFromPhotoUrl(row.photo_url, projectOrigin);
    if (currentPath) {
      if (!byPath.has(currentPath)) byPath.set(currentPath, []);
      byPath.get(currentPath).push(row);
    }
  }

  console.log(`${APPLY ? "APPLY MODE" : "DRY RUN"}: ${files.length} source image(s) found in ${BUCKET}.`);
  console.log("DB update plan: PATCH public.award_nominees.photo_url by nominee id, only if photo_url still matches the source object URL.");
  if (!APPLY) console.log("No uploads or database updates will be made. Use --apply after reviewing this plan.");
  let totalBefore = 0;
  let totalAfter = 0;
  let totalRows = 0;
  let processed = 0;

  const queue = [...files];
  async function processNext() {
    while (queue.length) {
      const file = queue.shift();
      try {
        const source = await client.download(file.path);
        const output = await sharp(source).rotate().resize({ width: 600, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
        const targetPath = destinationFor(file.path, source);
        const matchingRows = byPath.get(file.path) || [];
        totalBefore += source.byteLength;
        totalAfter += output.byteLength;
        totalRows += matchingRows.length;
        processed += 1;
        console.log(`${file.path} → ${targetPath} | ${formatBytes(source.byteLength)} → ${formatBytes(output.byteLength)} | DB rows: ${matchingRows.length}`);

        if (APPLY) {
          await client.upload(targetPath, output);
          const publicUrl = client.publicUrl(targetPath);
          for (const row of matchingRows) await client.updateNominee(row.id, row.photo_url, publicUrl);
        }
      } catch (error) {
        console.error(`Skipped ${file.path}: ${error.message}`);
        if (APPLY) process.exitCode = 1;
      }
    }
  }

  const concurrency = Math.min(4, Math.max(1, files.length));
  await Promise.all(Array.from({ length: concurrency }, () => processNext()));

  console.log(`Processed: ${processed}/${files.length} | matched nominee rows: ${totalRows}`);
  console.log(`Total source size: ${formatBytes(totalBefore)} | WebP total: ${formatBytes(totalAfter)} | reduction: ${totalBefore ? ((1 - totalAfter / totalBefore) * 100).toFixed(1) : "0.0"}%`);
  if (!APPLY) console.log("Original bucket objects remain untouched. The dry run made no remote changes.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

import { Router, type Request, type Response } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
import busboy from "busboy";
import { db, withTransaction, HttpError, idSchema, optionalIdSchema, nameSchema, type DbClient, type Node } from "./common.js";
import { checkPermission } from "./permissions.js";
import { addStorageUsed, requireLogin } from "./auth.js";

const CHUNK_SIZE = 1024 * 1024; // 1 megabyte
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 megabytes

// helpers

// turns a stream of random-sized pieces into uniformly sized pieces (of size CHUNK_SIZE), and the last piece can be smaller
async function* splitIntoChunks(stream: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    let parts: Buffer[] = [];
    let length = 0;

    for await (const data of stream) {
        parts.push(data);
        length += data.length;

        while (length >= CHUNK_SIZE) {
            const all = Buffer.concat(parts);
            yield all.subarray(0, CHUNK_SIZE);
            const rest = all.subarray(CHUNK_SIZE);
            parts = rest.length > 0 ? [rest] : [];
            length = rest.length;
        }
    }

    if (length > 0) {
        yield Buffer.concat(parts);
    }
}

// parses a range header and returns the range as a type, or null if not provided, or invalid if the header is not in the correct format
function parseRangeHeader(header: string | undefined, size: number): { start: number, end: number } | null | "invalid" {
    if (!header) {
        return null;
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match || (match[1] === "" && match[2] === "")) {
        return "invalid";
    }

    let start: number;
    let end: number;
    if (match[1] === "") {
        start = Math.max(0, size - Number(match[2]));
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
    }

    if (start > end || start >= size) {
        return "invalid";
    }

    return { start, end };
}

// types the browser can show safely, as a regular expression
const SAFE_TO_PREVIEW = /^(image\/(png|jpeg|gif|webp|avif|bmp)$|video\/|audio\/|application\/pdf$|text\/plain$)/;

// types the browser should instead display as text, as a regular expression
const SHOW_AS_TEXT = /^(text\/|application\/(json|xml|javascript)$|image\/svg\+xml$)/;

// converts mimeType to preview type, or text if showing this type is dangerous, or null (which just downloads the file)
function getPreviewType(mimeType: string): string | null {
    if (SAFE_TO_PREVIEW.test(mimeType)) {
        return mimeType;
    }

    if (SHOW_AS_TEXT.test(mimeType)) {
        return "text/plain; charset=utf-8";
    }

    return null;
}

// pipes a stream into the response
export async function sendStream(source: Readable, res: Response): Promise<void> {
    try {
        await pipeline(source, res);
    } catch (err) {
        // don't throw an error if it's premature close, that error occurs normally
        if ((err as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") {
            throw err;
        }
    }
}

// db queries

async function createFileNode(client: DbClient, ownerId: string, parentId: string | null, name: string, mimeType: string): Promise<Node> {
    const { rows } = await client.query<Node>(
        `INSERT INTO nodes (owner_id, parent_id, type, name, mime_type)
        VALUES ($1, $2, 'file', $3, $4) RETURNING *`,
        [ownerId, parentId, name, mimeType]
    );
    return rows[0];
}

async function setFileSize(client: DbClient, nodeId: string, size: number): Promise<Node> {
    const { rows } = await client.query<Node>(
        "UPDATE nodes SET size = $2, updated_at = now() WHERE id = $1 RETURNING *",
        [nodeId, size]
    );
    return rows[0];
}

// stores a new chunk if no chunk with the same hash exists, if a duplicate exists, we increment the ref count of the existing chunk, and link it to the file
async function appendChunk(client: DbClient, nodeId: string, idx: number, data: Buffer): Promise<void> {
    const hash = createHash("sha256").update(data).digest();

    await client.query(
        `INSERT INTO chunks (hash, data, ref_count) VALUES ($1, $2, 1)
        ON CONFLICT (hash) DO UPDATE SET ref_count = chunks.ref_count + 1`,
        [hash, data]
    );
    await client.query(
        "INSERT INTO file_chunks (node_id, idx, hash) VALUES ($1, $2, $3)",
        [nodeId, idx, hash]
    );
}

async function readChunk(nodeId: string, idx: number): Promise<Buffer> {
    const { rows } = await db.query<{ data: Buffer }>(
        `SELECT c.data FROM file_chunks fc JOIN chunks c ON c.hash = fc.hash
        WHERE fc.node_id = $1 AND fc.idx = $2`,
        [nodeId, idx]
    );
    return rows[0].data;
}

// before deleting a node, we need to lower the ref count for every chunk used by the files inside of it, then we 
// return the affected chunk hashes
export async function decrementChunkRefs(client: DbClient, nodeId: string): Promise<Buffer[]> {
    const { rows } = await client.query<{ hash: Buffer }>(
        `WITH RECURSIVE tree AS (
            SELECT id FROM nodes WHERE id = $1
            UNION ALL
            SELECT n.id FROM nodes n JOIN tree t ON n.parent_id = t.id
        ),
        counts AS (
            SELECT fc.hash, count(*)::int AS n
            FROM file_chunks fc JOIN tree t ON t.id = fc.node_id
            GROUP BY fc.hash
        )
        UPDATE chunks c SET ref_count = c.ref_count - counts.n
        FROM counts WHERE c.hash = counts.hash
        RETURNING c.hash`,
        [nodeId]
    );
    return rows.map(r => r.hash);
}

// after we delete a node, we delete any chunks that have a ref count <= 0 (aka no file uses these chunks)
export async function deleteUnusedChunks(client: DbClient, hashes: Buffer[]): Promise<void> {
    if (hashes.length === 0) {
        return;
    }

    await client.query("DELETE FROM chunks WHERE hash = ANY($1::bytea[]) AND ref_count <= 0", [hashes]);
}

// impl

async function upload(userId: string, parentId: string | null, name: string, mimeType: string, stream: Readable): Promise<Node> {
    // find the node's owner's id, because a user can upload a file into a folder they don't own if they have edit permission
    let ownerId = userId;
    if (parentId) {
        const { node: parent } = await checkPermission(userId, parentId, "edit");
        if (parent.type !== "folder") {
            throw new HttpError(400, "Parent is not a folder.");
        }
        ownerId = parent.owner_id;
    }

    // we use postgres transaction, so if any single change to the db fails, we rollback everything
    const node = await withTransaction(async client => {
        const created = await createFileNode(client, ownerId, parentId, name, mimeType);

        let size = 0;
        let idx = 0;
        for await (const chunk of splitIntoChunks(stream)) {
            size += chunk.length;
            if (size > MAX_FILE_SIZE) {
                throw new HttpError(413, "File too large!");
            }

            await appendChunk(client, created.id, idx++, chunk);
        }

        if (!(await addStorageUsed(client, ownerId, size))) {
            throw new HttpError(413, "Storage quota exceeded!");
        }

        return setFileSize(client, created.id, size);
    });

    console.log(`file uploaded: "${node.name}" (${node.size} bytes) by ${userId} into ${parentId ?? "root"}`);
    return node;
}

export async function* readFileBytes(nodeId: string, start: number, end: number): AsyncGenerator<Buffer> {
    const first = Math.floor(start / CHUNK_SIZE);
    const last = Math.floor(end / CHUNK_SIZE);

    for (let i = first; i <= last; i++) {
        const data = await readChunk(nodeId, i);
        const chunkStart = i * CHUNK_SIZE;

        // trim the first and last chunk to the exact number of bytes the request asked for
        const from = Math.max(start - chunkStart, 0);
        const to = Math.min(end - chunkStart + 1, data.length);

        yield data.subarray(from, to);
    }
}

// routes

export const fileRoutes = Router();
fileRoutes.use(requireLogin);

fileRoutes.post("/upload", async (req, res) => {
    const parentId = optionalIdSchema.parse(req.query.parentId ?? null);

    // busboy is event based, we can wrap it in a promise to be able to await it
    const node = await new Promise<Node>((resolve, reject) => {
        const bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: MAX_FILE_SIZE + 1 } });
        let gotFile = false;

        bb.on("file", (_field, stream, info) => {
            gotFile = true;
            const name = nameSchema.safeParse(info.filename);
            if (!name.success) {
                stream.resume(); // drain the rest of the upload so the request can finish
                return reject(new HttpError(400, "Invalid file name."));
            }

            upload(req.session.userId!, parentId, name.data, info.mimeType, stream)
                .then(resolve, err => {
                    stream.resume();
                    reject(err);
                });
        });

        bb.on("error", reject);
        bb.on("close", () => {
            if (!gotFile) reject(new HttpError(400, "No file uploaded!"));
        });

        req.pipe(bb);
    });

    res.status(201).json(node);
});

fileRoutes.get("/:id/download", (req, res) => sendFile(req, res, "download"));
fileRoutes.get("/:id/preview", (req, res) => sendFile(req, res, "preview"));

// sends a file to the specified request, and either directly downloads the file, or shows a preview if the filetype is previewable
async function sendFile(req: Request, res: Response, mode: "download" | "preview") {
    const { node } = await checkPermission(req.session.userId!, idSchema.parse(req.params.id), "view");
    if (node.type !== "file") {
        throw new HttpError(400, "Not a file.");
    }

    const range = parseRangeHeader(req.headers.range, node.size);
    if (range === "invalid") {
        res.status(416).set("Content-Range", `bytes */${node.size}`).end();
        return;
    }

    const start = range?.start ?? 0;
    const end = range?.end ?? node.size - 1;

    let contentType = node.mime_type ?? "application/octet-stream"; // apply the file's mime type, or just a regular octet stream
    let disposition = mode === "preview" ? "inline" : "attachment"; // either preview the file, or download it as an attachment

    // previews: only show safe types in the browser, anything else gets downloaded instead
    if (mode === "preview") {
        const previewType = getPreviewType(contentType);
        if (previewType) {
            contentType = previewType;
        } else {
            disposition = "attachment"; // force attachment type, if the file isn't safely previewable
        }
    }

    // status code 206 if a range header is provided (used for video streaming, audio streaming, etc)
    res.status(range ? 206 : 200).set({
        "Content-Type": contentType,
        "Content-Length": String(end - start + 1),
        "Accept-Ranges": "bytes",
        "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(node.name)}`,
        "X-Content-Type-Options": "nosniff", // the browser must use our content type, never guess its own
    });
    if (range) {
        res.set("Content-Range", `bytes ${start}-${end}/${node.size}`);
    }

    // only log full requests, range requests happen constantly while watching or listening to audio & video files
    if (!range) {
        console.log(`file ${mode === "preview" ? "previewed" : "downloaded"}: "${node.name}" by ${req.session.userId}`);
    }

    await sendStream(Readable.from(readFileBytes(node.id, start, end)), res);
}
import { Router, type Request, type Response } from "express";
import { Readable } from "node:stream";
import { streamTo } from "../lib/stream.js";
import busboy from "busboy";
import { FileService } from "../services/file-service.js";
import { requireAuth } from "../middleware/require-auth.js";
import { parseRange } from "../lib/range.js";
import { MAX_FILE_SIZE } from "../lib/constants.js";
import { HttpError } from "../lib/http-error.js";
import type { Node } from "../models/node.js";
import { idSchema, optionalIdSchema, nameSchema } from "../lib/schemas.js";
import { previewContentType } from "../lib/preview.js";

export function fileRoutes(files: FileService) {
    const router = Router();
    
    // users must be logged in in order to use any of these endpoints
    router.use(requireAuth);

    router.post("/upload", async (req, res) => {
        const parentId = optionalIdSchema.parse(req.query.parentId ?? null);

        const node = await new Promise<Node>((resolve, reject) => {
            const bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: MAX_FILE_SIZE + 1 } });
            let gotFile = false;

            bb.on("file", (_field, stream, info) => {
                gotFile = true;
                const name = nameSchema.safeParse(info.filename);
                if (!name.success) {
                    stream.resume();
                    return reject(new HttpError(400, "Invalid file name."));
                }

                files.upload(req.session.userId!, parentId, name.data, info.mimeType, stream)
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

    router.get("/:id/download", (req, res) => sendFile(files, req, res, "attachment"));
    router.get("/:id/preview", (req, res) => sendFile(files, req, res, "inline"));

    return router;
}

async function sendFile(files: FileService, req: Request, res: Response, sendType: "attachment" | "inline") {
    const node = await files.openFile(req.session.userId!, idSchema.parse(req.params.id));

    const range = parseRange(req.headers.range, node.size);
    if (range === "invalid") {
        res.status(416).set("Content-Range", `bytes */${node.size}`).end();
        return;
    }

    const start = range?.start ?? 0;
    const end = range?.end ?? node.size - 1;

    let contentType = node.mime_type ?? "application/octet-stream";
    let disposition = sendType;

    if (sendType === "inline") {
        const safeType = previewContentType(contentType);
        if (safeType) {
            contentType = safeType;
        } else {
            disposition = "attachment";
        }
    }

    res.status(range ? 206 : 200).set({
        "Content-Type": contentType,
        "Content-Length": String(end - start + 1),
        "Accept-Ranges": "bytes",
        "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(node.name)}`,
        "X-Content-Type-Options": "nosniff",
    });
    if (range) {
        res.set("Content-Range", `bytes ${start}-${end}/${node.size}`);
    }

    // only log full requests, range requests happen constantly while seeking a video
    if (!range) {
        console.log(`File ${sendType === "inline" ? "previewed" : "downloaded"}: "${node.name}" by ${req.session.userId}`);
    }

    await streamTo(Readable.from(files.readRange(node, start, end)), res);
}
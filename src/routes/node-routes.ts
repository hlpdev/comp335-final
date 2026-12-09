import { Router } from "express";
import { Readable } from "node:stream";
import { ZipArchive } from "archiver";
import { z } from "zod";
import { NodeService } from "../services/node-service.js";
import { FileService } from "../services/file-service.js";
import { requireAuth } from "../middleware/require-auth.js";
import { idSchema, optionalIdSchema, nameSchema } from "../lib/schemas.js";
import { streamTo } from "../lib/stream.js";

const createFolderBody = z.object({
    parentId: optionalIdSchema.default(null),
    name: nameSchema,
});

const updateBody = z.object({
    name: nameSchema.optional(),
    parentId: optionalIdSchema.optional(), // null means move to root
}).refine(b => b.name !== undefined || b.parentId !== undefined, "Nothing to update.");

export function nodeRoutes(nodes: NodeService, files: FileService) {
    const router = Router();
    
    // users must be logged in in order to use any of these endpoints
    router.use(requireAuth);

    // get list of nodes in root dir or under parentId
    router.get("/", async (req, res) => {
        const parentId = optionalIdSchema.parse(req.query.parentId ?? null);
        res.json(await nodes.list(req.session.userId!, parentId));
    });

    // fetch node
    router.get("/:id", async (req, res) => {
        res.json(await nodes.get(req.session.userId!, idSchema.parse(req.params.id)));
    });

    // folder creation
    router.post("/folders", async (req, res) => {
        const { parentId, name } = createFolderBody.parse(req.body);
        res.status(201).json(await nodes.createFolder(req.session.userId!, parentId, name));
    });

    // node edit
    router.patch("/:id", async (req, res) => {
        const changes = updateBody.parse(req.body);
        res.json(await nodes.update(req.session.userId!, idSchema.parse(req.params.id), changes));
    });

    // node deletion
    router.delete("/:id", async (req, res) => {
        await nodes.delete(req.session.userId!, idSchema.parse(req.params.id));
        res.status(204).end();
    });

    // stream a folder as a zip file
    router.get("/:id/zip", async (req, res) => {
        const { folder, entries } = await nodes.getZipEntries(req.session.userId!, idSchema.parse(req.params.id));

        res.set({
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(folder.name + ".zip")}`,
        });

        const archive = new ZipArchive({ zlib: { level: 1 }});
        const done = streamTo(archive, res);

        for (const entry of entries) {
            if (entry.type === "folder") {
                archive.append(Buffer.alloc(0), { name: entry.path, type: "directory" });
            } else {
                archive.append(Readable.from(files.readRange(entry, 0, entry.size - 1)), { name: entry.path });
            }
        }

        archive.finalize().catch(() => {}); // errors will appear via done
        await done;
    });

    return router;
}
import { Router } from "express";
import { Readable } from "node:stream";
import { ZipArchive } from "archiver";
import { z } from "zod";
import { db, withTransaction, HttpError, idSchema, optionalIdSchema, nameSchema, type DbClient, type Node, type NodeType, type Permission } from "./common.js";
import { checkPermission } from "./permissions.js";
import { addStorageUsed, requireLogin } from "./auth.js";
import { decrementChunkRefs, deleteUnusedChunks, readFileBytes, sendStream } from "./files.js";

// types

// one part of the breadcrumb / current directory label at the top of tghe page
type Breadcrumb = {
    id: string,
    name: string,
    shared: boolean, // true if this exact folder was shared with the viewing user
};

// one file or folder withing a zip file
type ZipEntry = {
    id: string,
    type: NodeType,
    path: string,
    size: number,
};

// db queries

async function listRoot(ownerId: string): Promise<Node[]> {
    const { rows } = await db.query<Node>(
        "SELECT * FROM nodes WHERE owner_id = $1 AND parent_id IS NULL ORDER BY type DESC, name", // folders first
        [ownerId]
    );
    return rows;
}

async function listChildren(parentId: string): Promise<Node[]> {
    const { rows } = await db.query<Node>(
        "SELECT * FROM nodes WHERE parent_id = $1 ORDER BY type DESC, name",
        [parentId]
    );
    return rows;
}

async function insertFolder(ownerId: string, parentId: string | null, name: string): Promise<Node> {
    const { rows } = await db.query<Node>(
        `INSERT INTO nodes (owner_id, parent_id, type, name)
        VALUES ($1, $2, 'folder', $3) RETURNING *`,
        [ownerId, parentId, name]
    );
    return rows[0];
}

async function setName(client: DbClient, nodeId: string, name: string): Promise<Node> {
    const { rows } = await client.query<Node>(
        "UPDATE nodes SET name = $2, updated_at = now() WHERE id = $1 RETURNING *",
        [nodeId, name]
    );
    return rows[0];
}

async function setParent(client: DbClient, nodeId: string, parentId: string | null): Promise<Node> {
    const { rows } = await client.query<Node>(
        "UPDATE nodes SET parent_id = $2, updated_at = now() WHERE id = $1 RETURNING *",
        [nodeId, parentId]
    );
    return rows[0];
}

// true if nodeId is folderId itself, or if nodeId is a child of folderId
async function isInside(nodeId: string, folderId: string): Promise<boolean> {
    const { rows } = await db.query<{ found: boolean }>(
        `WITH RECURSIVE ancestors AS (
            SELECT id, parent_id FROM nodes WHERE id = $1
            UNION ALL
            SELECT n.id, n.parent_id FROM nodes n JOIN ancestors a ON n.id = a.parent_id
        )
        SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = $2) AS found`,
        [nodeId, folderId]
    );
    return rows[0].found;
}

// the path / breadcrumb from the uesr's root to the specified node
async function getBreadcrumbs(nodeId: string, userId: string): Promise<Breadcrumb[]> {
    const { rows } = await db.query<Breadcrumb>(
        `WITH RECURSIVE ancestors AS (
            SELECT id, parent_id, name, 0 AS depth FROM nodes WHERE id = $1
            UNION ALL
            SELECT n.id, n.parent_id, n.name, a.depth + 1 FROM nodes n JOIN ancestors a ON n.id = a.parent_id
        )
        SELECT a.id, a.name,
            EXISTS (SELECT 1 FROM shares s WHERE s.node_id = a.id AND s.user_id = $2) AS shared
        FROM ancestors a
        ORDER BY a.depth DESC`,
        [nodeId, userId]
    );
    return rows;
}

// total size of every file inside the given node
async function getTotalSize(client: DbClient, nodeId: string): Promise<number> {
    const { rows } = await client.query<{ total: number }>(
        `WITH RECURSIVE tree AS (
            SELECT id, size FROM nodes WHERE id = $1
            UNION ALL
            SELECT n.id, n.size FROM nodes n JOIN tree t ON n.parent_id = t.id
        )
        SELECT COALESCE(SUM(size), 0)::bigint AS total FROM tree`,
        [nodeId]
    );
    return rows[0].total;
}

// removes a node, and deleting a folder deletes everything inside it (ON DELETE CASCADE in schema.sql)
async function removeNode(client: DbClient, nodeId: string): Promise<void> {
    await client.query("DELETE FROM nodes WHERE id = $1", [nodeId]);
}

// everything inside a folder, at any depth, with paths relative to the given folder/node (ex: "comp335/notes/week1.pdf")
async function listEverythingInside(folderId: string): Promise<ZipEntry[]> {
    const { rows } = await db.query<ZipEntry>(
        `WITH RECURSIVE tree AS (
            SELECT id, type, name::text AS path, size FROM nodes WHERE parent_id = $1
            UNION ALL
            SELECT n.id, n.type, t.path || '/' || n.name, n.size
            FROM nodes n JOIN tree t ON n.parent_id = t.id
        )
        SELECT id, type, path, size FROM tree ORDER BY path`,
        [folderId]
    );
    return rows;
}

// impl

// return children nodes within the given node (or null if you want to list nodes in a user's root folder)
async function listNodes(userId: string, parentId: string | null): Promise<Node[]> {
    if (!parentId) {
        return listRoot(userId);
    }

    const { node: parent } = await checkPermission(userId, parentId, "view");
    if (parent.type !== "folder") {
        throw new HttpError(400, "Not a folder.");
    }

    return listChildren(parentId);
}

async function getNode(userId: string, nodeId: string): Promise<{ node: Node, permission: Permission, breadcrumbs: Breadcrumb[] }> {
    const { node, permission } = await checkPermission(userId, nodeId, "view");
    let breadcrumbs = await getBreadcrumbs(nodeId, userId);

    // shared users only see the path from the folder that was shared with them, not the owner's folders above it
    if (permission !== "owner") {
        breadcrumbs = breadcrumbs.slice(breadcrumbs.findIndex(b => b.shared));
    }

    return { node, permission, breadcrumbs };
}

// creates a new folder node
async function createFolder(userId: string, parentId: string | null, name: string): Promise<Node> {
    // creating inside a shared folder: the new folder belongs to the shared folder's owner
    let ownerId = userId;
    if (parentId) {
        const { node: parent } = await checkPermission(userId, parentId, "edit");
        if (parent.type !== "folder") {
            throw new HttpError(400, "Parent is not a folder!");
        }
        ownerId = parent.owner_id;
    }

    const folder = await insertFolder(ownerId, parentId, name);
    console.log(`folder created: "${name}" by ${userId} in ${parentId ?? "root"}`);

    return folder;
}

// rename and / or update the parent of a node
async function updateNode(userId: string, nodeId: string, changes: { name?: string, parentId?: string | null }): Promise<Node> {
    const { node } = await checkPermission(userId, nodeId, "edit");
    const moving = changes.parentId !== undefined && changes.parentId !== node.parent_id;

    if (moving) {
        if (changes.parentId === null) {
            // the root belongs to the owner, so only they can move things there
            if (node.owner_id !== userId) {
                throw new HttpError(403, "Only the owner can move this to their root folder!");
            }
        } else {
            const { node: target } = await checkPermission(userId, changes.parentId!, "edit");

            if (target.type !== "folder") {
                throw new HttpError(400, "The destination is not a folder!");
            }
            // moving between owners would change who owns the files and whose quota they count against
            if (target.owner_id !== node.owner_id) {
                throw new HttpError(400, "You can't move items between different users' folders!");
            }
            if (await isInside(target.id, node.id)) {
                throw new HttpError(400, "You can't move a folder into itself!");
            }
        }
    }

    const updated = await withTransaction(async client => {
        let result = node;
        if (changes.name !== undefined) {
            result = await setName(client, nodeId, changes.name);
        }
        if (moving) {
            result = await setParent(client, nodeId, changes.parentId!);
        }
        return result;
    });

    if (changes.name !== undefined) {
        console.log(`renamed: "${node.name}" -> "${changes.name}" by ${userId}`);
    }
    if (moving) {
        console.log(`moved: "${node.name}" to ${changes.parentId ?? "root"} by ${userId}`);
    }

    return updated;
}

async function deleteNode(userId: string, nodeId: string): Promise<void> {
    const { node } = await checkPermission(userId, nodeId, "edit");

    // delete nodes within a transaction, so if something goes wrong, we can rollback completely
    const freed = await withTransaction(async client => {
        const size = await getTotalSize(client, node.id);
        const hashes = await decrementChunkRefs(client, node.id);

        await removeNode(client, node.id);
        await deleteUnusedChunks(client, hashes);
        await addStorageUsed(client, node.owner_id, -size);

        return size;
    });

    console.log(`deleted: ${node.type} "${node.name}" by ${userId} (freed ${freed} bytes)`);
}

// routes

const createFolderBody = z.object({
    parentId: optionalIdSchema.default(null),
    name: nameSchema,
});

const updateBody = z.object({
    name: nameSchema.optional(),
    parentId: optionalIdSchema.optional(), // null = move to root
}).refine(b => b.name !== undefined || b.parentId !== undefined, "Nothing to update.");

export const nodeRoutes = Router();
nodeRoutes.use(requireLogin);

// goes to root folder
nodeRoutes.get("/", async (req, res) => {
    const parentId = optionalIdSchema.parse(req.query.parentId ?? null);
    res.json(await listNodes(req.session.userId!, parentId));
});

// goes to a specific node
nodeRoutes.get("/:id", async (req, res) => {
    res.json(await getNode(req.session.userId!, idSchema.parse(req.params.id)));
});

nodeRoutes.post("/folders", async (req, res) => {
    const { parentId, name } = createFolderBody.parse(req.body);
    res.status(201).json(await createFolder(req.session.userId!, parentId, name));
});

// rename and / or change the parent of a node: { name?, parentId? }
nodeRoutes.patch("/:id", async (req, res) => {
    const changes = updateBody.parse(req.body);
    res.json(await updateNode(req.session.userId!, idSchema.parse(req.params.id), changes));
});

// delete a node
nodeRoutes.delete("/:id", async (req, res) => {
    await deleteNode(req.session.userId!, idSchema.parse(req.params.id));
    res.status(204).end();
});

// streams a folder as a zip file, built asynchronously  
nodeRoutes.get("/:id/zip", async (req, res) => {
    const userId = req.session.userId!;
    const { node: folder } = await checkPermission(userId, idSchema.parse(req.params.id), "view");
    if (folder.type !== "folder") {
        throw new HttpError(400, "Only folders can be zipped.");
    }

    // everything goes inside a top-level folder named after the one being downloaded
    const entries = (await listEverythingInside(folder.id)).map(e => ({ ...e, path: `${folder.name}/${e.path}` }));
    console.log(`zip download: "${folder.name}" (${entries.length} entries) by ${userId}`);

    res.set({
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(folder.name + ".zip")}`,
    });

    const archive = new ZipArchive({ zlib: { level: 1 } });

    for (const entry of entries) {
        if (entry.type === "folder") {
            archive.append(Buffer.alloc(0), { name: entry.path, type: "directory" }); // keeps empty folders in the zip
        } else {
            archive.append(Readable.from(readFileBytes(entry.id, 0, entry.size - 1)), { name: entry.path });
        }
    }

    archive.finalize().catch(() => {}); // any error also shows up through sendStream
    await sendStream(archive, res);
});
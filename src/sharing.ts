import { Router } from "express";
import { z } from "zod";
import { db, HttpError, idSchema, type Node, type SharePermission } from "./common.js";
import { checkPermission } from "./permissions.js";
import { findUserByEmail, requireLogin } from "./auth.js";

// types

// a user that a node is shared with
type ShareEntry = {
    user_id: string,
    email: string,
    permission: SharePermission,
};

// a node + a share permission & the email of the node's owner
type SharedNode = Node & {
    permission: SharePermission,
    owner_email: string,
};

// db queries

// insert a share, or update the permission if the node is already shared with that user
async function upsertShare(nodeId: string, userId: string, permission: SharePermission): Promise<void> {
    await db.query(
        `INSERT INTO shares (node_id, user_id, permission) VALUES ($1, $2, $3)
        ON CONFLICT (node_id, user_id) DO UPDATE SET permission = EXCLUDED.permission`,
        [nodeId, userId, permission]
    );
}

async function removeShare(nodeId: string, userId: string): Promise<void> {
    await db.query("DELETE FROM shares WHERE node_id = $1 AND user_id = $2", [nodeId, userId]);
}

async function listShares(nodeId: string): Promise<ShareEntry[]> {
    const { rows } = await db.query<ShareEntry>(
        `SELECT s.user_id, u.email, s.permission
        FROM shares s JOIN users u ON u.id = s.user_id
        WHERE s.node_id = $1 ORDER BY u.email`,
        [nodeId]
    );
    return rows;
}

// returns nodes shared directly with the given user
async function listSharedWith(userId: string): Promise<SharedNode[]> {
    const { rows } = await db.query<SharedNode>(
        `SELECT n.*, s.permission, u.email AS owner_email
        FROM shares s
        JOIN nodes n ON n.id = s.node_id
        JOIN users u ON u.id = n.owner_id
        WHERE s.user_id = $1
        ORDER BY n.type DESC, n.name`,
        [userId]
    );
    return rows;
}

// routes

const shareBody = z.object({
    email: z.email(),
    permission: z.enum(["view", "edit"]),
});

export const shareRoutes = Router();
shareRoutes.use(requireLogin);

// this has to be above the /:nodeId route, otherwise express would treat "with-me" as a node's id
shareRoutes.get("/with-me", async (req, res) => {
    res.json(await listSharedWith(req.session.userId!));
});

// only the owner of a node can see, add, or remove shares
shareRoutes.get("/:nodeId", async (req, res) => {
    const nodeId = idSchema.parse(req.params.nodeId);
    await checkPermission(req.session.userId!, nodeId, "owner");

    res.json(await listShares(nodeId));
});

// share a node with a user, or change their permission
shareRoutes.put("/:nodeId", async (req, res) => {
    const userId = req.session.userId!;
    const nodeId = idSchema.parse(req.params.nodeId);
    const { email, permission } = shareBody.parse(req.body);
    await checkPermission(userId, nodeId, "owner");

    const target = await findUserByEmail(email);
    if (!target) {
        throw new HttpError(404, "No user with that email!");
    }

    if (target.id === userId) {
        throw new HttpError(400, "You can't share with yourself!");
    }

    await upsertShare(nodeId, target.id, permission);
    console.log(`shared: node ${nodeId} with ${target.email} (${permission}) by ${userId}`);

    res.status(204).end();
});

// stop sharing a node with a user
shareRoutes.delete("/:nodeId/:userId", async (req, res) => {
    const userId = req.session.userId!;
    const nodeId = idSchema.parse(req.params.nodeId);
    const targetId = idSchema.parse(req.params.userId);
    await checkPermission(userId, nodeId, "owner");

    await removeShare(nodeId, targetId);
    console.log(`unshared: node ${nodeId} from ${targetId} by ${userId}`);

    res.status(204).end();
});
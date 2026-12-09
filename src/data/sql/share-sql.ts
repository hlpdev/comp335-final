import { db } from "../db.js"
import type { Permission, ShareEntry, SharedNode } from "../../models/share.js"

export class ShareSql {
    async upsert(nodeId: string, userId: string, permission: Permission): Promise<void> {
        await db.query(
            `INSERT INTO shares (node_id, user_id, permission) VALUES ($1, $2, $3)
            ON CONFLICT (node_id, user_id) DO UPDATE SET permission = EXCLUDED.permission`,
            [nodeId, userId, permission]
        );
    }

    async remove(nodeId: string, userId: string): Promise<void> {
        await db.query("DELETE FROM shares WHERE node_id = $1 AND user_id = $2", [nodeId, userId]);
    }

    // all shares for a specific node
    async listForNode(nodeId: string): Promise<ShareEntry[]> {
        const { rows } = await db.query<ShareEntry>(
            `SELECT s.user_id, u.email, s.permission
            FROM shares s JOIN users u ON u.id = s.user_id
            WHERE s.node_id = $1 ORDER BY u.email`,
            [nodeId]
        );

        return rows;
    }

    // nodes shared with the specified user
    async listSharedWith(userId: string): Promise<SharedNode[]> {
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

}
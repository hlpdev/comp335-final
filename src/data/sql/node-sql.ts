import { db, type Queryable } from "../db.js";
import type { Node, PathEntry, ZipEntry } from "../../models/node.js";

export class NodeSql {
    async findById(id: string, q: Queryable = db): Promise<Node | null> {
        const { rows } = await q.query<Node>("SELECT * FROM nodes WHERE id = $1", [id]);
        return rows[0] ?? null;
    }

    async getSharePermission(nodeId: string, userId: string): Promise<"edit"| "view" | null> {
        const { rows } = await db.query<{ can_edit: boolean | null }>(
            `WITH RECURSIVE ancestors AS (
                SELECT id, parent_id FROM nodes WHERE id = $1
                UNION ALL
                SELECT n.id, n.parent_id FROM nodes n JOIN ancestors a ON n.id = a.parent_id
            )
            SELECT bool_or(s.permission = 'edit') AS can_edit
            FROM shares s JOIN ancestors a ON a.id = s.node_id
            WHERE s.user_id = $2`,
            [nodeId, userId]
        );

        const canEdit = rows[0].can_edit;
        return canEdit === null ? null : canEdit ? "edit" : "view";
    }

    async createFile(q: Queryable, ownerId: string, parentId: string | null, name: string, mimeType: string): Promise<Node> {
        const { rows } = await q.query<Node>(
            `INSERT INTO nodes (owner_id, parent_id, type, name, mime_type)
            VALUES ($1, $2, 'file', $3, $4) RETURNING *`,
            [ownerId, parentId, name, mimeType]
        );

        return rows[0];
    }

    async setFileSize(q: Queryable, id: string, size: number): Promise<Node> {
        const { rows } = await q.query<Node>(
            "UPDATE nodes SET size = $2, updated_at = now() WHERE id = $1 RETURNING *",
            [id, size]
        );

        return rows[0];
    }

    async listRoot(ownerId: string): Promise<Node[]> {
        const { rows } = await db.query<Node>(
            "SELECT * FROM nodes WHERE owner_id = $1 AND parent_id IS NULL ORDER BY type DESC, name",
            [ownerId]
        );

        return rows;
    }

    async listChildren(parentId: string): Promise<Node[]> {
        const { rows } = await db.query<Node>(
            "SELECT * FROM nodes WHERE parent_id = $1 ORDER BY type DESC, name",
            [parentId]
        );

        return rows;
    }

    async createFolder(ownerId: string, parentId: string | null, name: string): Promise<Node> {
        const { rows } = await db.query<Node>(
            `INSERT INTO nodes (owner_id, parent_id, type, name)
            VALUES ($1, $2, 'folder', $3) RETURNING *`,
            [ownerId, parentId, name]
        );

        return rows[0];
    }

    async rename(q: Queryable, id: string, name: string): Promise<Node> {
        const { rows } = await q.query<Node>(
            "UPDATE nodes SET name = $2, updated_at = now() WHERE id = $1 RETURNING *",
            [id, name]
        );

        return rows[0];
    }

    async move(q: Queryable, id: string, parentId: string | null): Promise<Node> {
        const { rows } = await q.query<Node>(
            "UPDATE nodes SET parent_id = $2, updated_at = now() WHERE id = $1 RETURNING *",
            [id, parentId]
        );

        return rows[0];
    }

    // true if ancestorId === nodeId or if nodeId is a descendent of ancestorId
    async isAncestor(ancestorId: string, nodeId: string): Promise<boolean> {
        const { rows } = await db.query<{ found: boolean }>(
            `WITH RECURSIVE ancestors AS (
                SELECT id, parent_id FROM nodes WHERE id = $2
                UNION ALL
                SELECT n.id, n.parent_id FROM nodes n JOIN ancestors a ON n.id = a.parent_id
            )
            SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = $1) AS found`,
            [ancestorId, nodeId]
        );

        return rows[0].found;
    }

    // gets full path from root of a node
    async getPath(nodeId: string, userId: string): Promise<PathEntry[]> {
        const { rows } = await db.query<PathEntry>(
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

    // total recursive size of a folder
    async subtreeSize(q: Queryable, id: string): Promise<number> {
        const { rows } = await q.query<{ total: number }>(
            `WITH RECURSIVE tree AS (
                SELECT id, size FROM nodes WHERE id = $1
                UNION ALL
                SELECT n.id, n.size FROM nodes n JOIN tree t ON n.parent_id = t.id
            )
            SELECT COALESCE(SUM(size), 0)::bigint AS total FROM tree`,
            [id]
        );

        return rows[0].total;
    }

    async delete(q: Queryable, id: string): Promise<void> {
        await q.query("DELETE FROM nodes WHERE id = $1", [id]);
    }

    // everything inside of a folder / every descendent of a node, with relative paths, for zipping a folder
    async listSubtree(folderId: string): Promise<ZipEntry[]> {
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
}
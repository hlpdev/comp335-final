import { createHash } from "node:crypto";
import { db, type Queryable } from "../db.js";

export class ChunkSql {
    async append(q: Queryable, nodeId: string, idx: number, data: Buffer): Promise<void> {
        const hash = createHash("sha256").update(data).digest();

        await q.query(
            `INSERT INTO chunks (hash, data, ref_count) VALUES ($1, $2, 1)
            ON CONFLICT (hash) DO UPDATE SET ref_count = chunks.ref_count + 1`,
            [hash, data]
        );

        await q.query(
            "INSERT INTO file_chunks (node_id, idx, hash) VALUES ($1, $2, $3)",
            [nodeId, idx, hash]
        );
    }

    async read(nodeId: string, idx: number): Promise<Buffer> {
        const { rows } = await db.query<{ data: Buffer }>(
            `SELECT c.data FROM file_chunks fc JOIN chunks c ON c.hash = fc.hash
            WHERE fc.node_id = $1 AND fc.idx = $2`,
            [nodeId, idx]
        );

        return rows[0].data;
    }

    // lower ref_count for every chunk used by files under this node, and return the hashes of the modified chunks
    async releaseSubtree(q: Queryable, nodeId: string): Promise<Buffer[]> {
        const { rows } = await q.query<{ hash: Buffer }>(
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

    // delete chunks from a list of hashes that nothing references anymore
    async deleteUnreferenced(q: Queryable, hashes: Buffer[]): Promise<void> {
        if (hashes.length === 0) {
            return;
        }

        await q.query("DELETE FROM chunks WHERE hash = ANY($1::bytea[]) AND ref_count <= 0", [hashes]);
    }
}
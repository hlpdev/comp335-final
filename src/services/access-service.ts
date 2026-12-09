import { NodeSql } from "../data/sql/node-sql.js";
import type { AccessLevel, Node } from "../models/node.js";
import { HttpError } from "../lib/http-error.js";

const RANK: Record<AccessLevel, number> = { view: 1, edit: 2, owner: 3 };

export class AccessService {
    constructor(private nodes: NodeSql) {}

    async getLevel(userId: string, node: Node): Promise<AccessLevel | null> {
        if (node.owner_id === userId) {
            return "owner";
        }

        return this.nodes.getSharePermission(node.id, userId);
    }

    async resolve(userId: string, nodeId: string, needed: AccessLevel): Promise<{ node: Node, level: AccessLevel }> {
        const node = await this.nodes.findById(nodeId);
        const level = node ? await this.getLevel(userId, node) : null;

        // If the user doesn't have access at all, we send 404 instead of 403 so file IDs cannot be probed
        if (!node || !level) {
            throw new HttpError(404, "Not found.");
        }

        if (RANK[level] < RANK[needed]) {
            throw new HttpError(403, "You don't have permission to do that!");
        }

        return { node, level };
    }

    async require(userId: string, nodeId: string, needed: AccessLevel): Promise<Node> {
        return (await this.resolve(userId, nodeId, needed)).node;
    }
}
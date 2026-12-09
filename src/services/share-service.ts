import { ShareSql } from "../data/sql/share-sql.js";
import { UserSql } from "../data/sql/user-sql.js";
import { AccessService } from "./access-service.js";
import { HttpError } from "../lib/http-error.js";
import type { Permission, ShareEntry, SharedNode } from "../models/share.js";

export class ShareService {
    constructor(private shares: ShareSql, private users: UserSql, private access: AccessService) {}

    async list(userId: string, nodeId: string): Promise<ShareEntry[]> {
        await this.access.require(userId, nodeId, "owner");
        return this.shares.listForNode(nodeId);
    }

    async share(userId: string, nodeId: string, email: string, permission: Permission): Promise<void> {
        await this.access.require(userId, nodeId, "owner");

        const target = await this.users.findByEmail(email.toLowerCase());
        if (!target) {
            throw new HttpError(404, "No user with that email!");
        }

        if (target.id === userId) {
            throw new HttpError(400, "You can't share to yourself!");
        }

        await this.shares.upsert(nodeId, target.id, permission);
        console.log(`Shared: node ${nodeId} with ${target.email} (${permission}) by ${userId}`);
    }

    async unshare(userId: string, nodeId: string, targetUserId: string): Promise<void> {
        await this.access.require(userId, nodeId, "owner");
        await this.shares.remove(nodeId, targetUserId);
        console.log(`Unshared: node ${nodeId} from ${targetUserId} by ${userId}`);
    }

    async sharedWithMe(userId: string): Promise<SharedNode[]> {
        return this.shares.listSharedWith(userId);
    }
}
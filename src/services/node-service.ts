import { NodeSql } from "../data/sql/node-sql.js";
import { ChunkSql } from "../data/sql/chunk-sql.js";
import { UserSql } from "../data/sql/user-sql.js";
import { withTransaction } from "../data/db-transaction.js";
import { AccessService } from "./access-service.js";
import { HttpError } from "../lib/http-error.js";
import type { AccessLevel, Node, PathEntry, ZipEntry } from "../models/node.js";

export class NodeService {
    constructor(private nodes: NodeSql, private chunks: ChunkSql, private users: UserSql, private access: AccessService) {}

    // List children of a node
    async list(userId: string, parentId: string | null): Promise<Node[]> {
        if (!parentId) {
            return this.nodes.listRoot(userId);
        }

        // user must have view access or higher
        const parent = await this.access.require(userId, parentId, "view");
        if (parent.type !== "folder") {
            throw new HttpError(400, "Not a folder.");
        }

        return this.nodes.listChildren(parentId);
    }

    async get(userId: string, id: string): Promise<{ node: Node, access: AccessLevel, path: PathEntry[] }> {
        // user must have at least view access to fetch a node
        const { node, level } = await this.access.resolve(userId, id, "view");
        let path = await this.nodes.getPath(id, userId);

        // shared users only see the path from the folder that was shared with them
        if (level !== "owner") {
            path = path.slice(path.findIndex(p => p.shared));
        }

        return { node, access: level, path};
    }

    async createFolder(userId: string, parentId: string | null, name: string): Promise<Node> {
        let ownerId = userId;

        // if a parentId is specified, then we need to run permission and node type checks on the parent
        if (parentId) {
            // user must have at least edit access in the destination
            const parent = await this.access.require(userId, parentId, "edit");
            if (parent.type !== "folder") {
                throw new HttpError(400, "Parent is not a folder!");
            }

            ownerId = parent.owner_id;
        }

        const folder = await this.nodes.createFolder(ownerId, parentId, name);
        console.log(`Folder created: "${name}" by ${userId} in ${parentId ?? "root"}`);

        return folder;
    }

    async update(userId: string, id: string, changes: { name?: string, parentId?: string | null }): Promise<Node> {
        // user must have edit access to update a node
        const node = await this.access.require(userId, id, "edit");

        // if the node is being moved
        const moving = changes.parentId !== undefined && changes.parentId !== node.parent_id;

        if (moving) {
            if (changes.parentId === null) { // if the destination is a root directory, then the editor must be the node's owner
                if (node.owner_id !== userId) {
                    throw new HttpError(403, "Only the owner can move this to their root directory!");
                }
            } else {
                const target = await this.access.require(userId, changes.parentId!, "edit");

                if (target.type !== "folder") { // destination parent must be a folder
                    throw new HttpError(400, "The destination is not a folder!");
                }

                if (target.owner_id !== node.owner_id) { // destination parent's owner must be the same owner as the previous parent
                    throw new HttpError(400, "You cannot move items between different users' shared folders!");
                }

                if (await this.nodes.isAncestor(node.id, target.id)) { // destination parent cannot be a child of the current node
                    throw new HttpError(400, "YOu cannot move a folder into itself!");
                }
            }
        }

        const updated = await withTransaction(async client => {
            let result = node;
            if (changes.name !== undefined) {
                result = await this.nodes.rename(client, id, changes.name);
            }
            if (moving) {
                result = await this.nodes.move(client, id, changes.parentId!);
            }

            return result;
        });

        if (changes.name !== undefined) {
            console.log(`Renamed: "${node.name}" -> "${changes.name}" by ${userId}`);
        }
        if (moving) {
            console.log(`Moved: "${node.name}" to ${changes.parentId ?? "root"} by ${userId}`);
        }

        return updated;
    }

    async delete(userId: string, id: string): Promise<void> {
        // user must have edit access to delete a node
        const node = await this.access.require(userId, id, "edit");

        const freed = await withTransaction(async client => {
            const size = await this.nodes.subtreeSize(client, node.id); // get the sum of all chunk sizes within the node
            const hashes = await this.chunks.releaseSubtree(client, node.id); // get chunk hashes contained within the node

            await this.nodes.delete(client, node.id); // delete the node
            await this.chunks.deleteUnreferenced(client, hashes); // delete chunks that were previously referenced that are no longer referenced by any node
            await this.users.addStorageUsed(client, node.owner_id, -size); // reimburse the size of the file

            return size;
        });

        console.log(`Deleted: ${node.type} "${node.name}" by ${userId} (freed ${freed} bytes)`);
    }

    // gets a flat array of descendent nodes along with their relative path for creating a zip file
    async getZipEntries(userId: string, id: string): Promise<{ folder: Node, entries: ZipEntry[] }> {
        // user must have at least view access to download a directory
        const folder = await this.access.require(userId, id, "view");
        if (folder.type !== "folder") { // if the node isn't a folder, error out
            throw new HttpError(400, "Only folders can be zipped.");
        }

        const entries = (await this.nodes.listSubtree(id)).map(e => ({ ...e, path: `${folder.name}/${e.path}` }));

        console.log(`Zip download: "${folder.name}" (${entries.length} entries) by ${userId}`);

        return { folder, entries };
    }
}
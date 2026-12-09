import type { Readable } from "node:stream";
import { NodeSql } from "../data/sql/node-sql.js";
import { ChunkSql } from "../data/sql/chunk-sql.js";
import { UserSql } from "../data/sql/user-sql.js";
import { withTransaction } from "../data/db-transaction.js";
import { AccessService } from "./access-service.js";
import { chunkStream } from "../lib/chunker.js";
import { CHUNK_SIZE, MAX_FILE_SIZE } from "../lib/constants.js";
import { HttpError } from "../lib/http-error.js";
import type { Node } from "../models/node.js";

export class FileService {
    constructor(private nodes: NodeSql, private chunks: ChunkSql, private users: UserSql, private access: AccessService) {}

    async upload(userId: string, parentId: string | null, name: string, mimeType: string, stream: Readable): Promise<Node> {
        let ownerId = userId;

        // if uploading to a folder (non-root), then get the actual owner's id
        if (parentId) {
            const parent = await this.access.require(userId, parentId, "edit");
            if (parent.type !== "folder") {
                throw new HttpError(400, "Parent is not a folder.");
            }

            ownerId = parent.owner_id;
        }

        const node = await withTransaction(async client => {
            const created = await this.nodes.createFile(client, ownerId, parentId, name, mimeType);

            let size = 0;
            let idx = 0;
            for await (const chunk of chunkStream(stream, CHUNK_SIZE)) {
                size += chunk.length;
                if (size > MAX_FILE_SIZE) {
                    throw new HttpError(413, "File too large!");
                }

                await this.chunks.append(client, created.id, idx++, chunk);
            }

            if (!await this.users.addStorageUsed(client, ownerId, size)) {
                throw new HttpError(413, "Storage quota exceeded!");
            }

            return this.nodes.setFileSize(client, created.id, size);
        });

        console.log(`File uploaded: "${node.name}" (${node.size} bytes) by ${userId} into ${parentId ?? "root"}`);

        return node;
    }

    async openFile(userId: string, nodeId: string): Promise<Node> {
        const node = await this.access.require(userId, nodeId, "view");
        if (node.type !== "file") {
            throw new HttpError(400, "Not a file.");
        }

        return node;
    }

    async *readRange(node: Pick<Node, "id">, start: number, end: number): AsyncGenerator<Buffer> {
        const first = Math.floor(start / CHUNK_SIZE);
        const last = Math.floor(end / CHUNK_SIZE);

        for (let i = first; i <= last; i++) {
            const data = await this.chunks.read(node.id, i);
            const chunkStart = i * CHUNK_SIZE;

            const from = Math.max(start - chunkStart, 0);
            const to = Math.min(end - chunkStart + 1, data.length);
            
            yield data.subarray(from, to);
        }
    }
}
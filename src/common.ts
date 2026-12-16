import pg from "pg";
import { config } from "./config.js";
import { z } from "zod";

pg.types.setTypeParser(20, Number); // bigint -> number

export const db = new pg.Pool({ connectionString: config.DATABASE_URL });

// db client can either be a shared pool, or it can be a pg client within a transaction
export type DbClient = pg.Pool | pg.PoolClient;

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await db.connect();
    try {
        await client.query("BEGIN"); // begin a transaction
        const result = await fn(client); // run the transaction / changes provided
        await client.query("COMMIT"); // commit the transaction / all changes
        return result;
    } catch (err) {
        await client.query("ROLLBACK"); // rollback any changes in the event of an error
        throw err;
    } finally {
        client.release();
    }
}

// custom error which is turned into a json response by the error handler
export class HttpError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

// shared types

export type NodeType = "file" | "folder";

export type Permission = "view" | "edit" | "owner";

// same as Permission minus "owner"
export type SharePermission = Exclude<Permission, "owner">;

export type Node = {
    id: string,
    owner_id: string, // owner user's ID
    parent_id: string | null, // parent node ID, null if root folder of a user
    type: NodeType, // folder or file
    name: string, // filename
    size: number, // filesize
    mime_type: string | null, // http filetype
    created_at: Date, // when the file was created
    updated_at: Date, // when the file was last updated
};

export const idSchema = z.uuid();
export const optionalIdSchema = z.uuid().nullable();

// must be between 1 and 255 chars, trimmed of whitespace, with no slashes & single + double period strings
export const nameSchema = z.string().trim().min(1).max(255).refine(n => !/[\/\\]/.test(n) && n !== "." && n !== "..", "Invalid filename.");
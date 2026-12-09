import { db, Queryable } from "../db.js";
import type { User } from "../../models/user.js";

export class UserSql {
    async findById(id: string): Promise<User | null> {
        const { rows } = await db.query<User>("SELECT * FROM users WHERE id = $1", [id]);
        return rows[0] ?? null;
    }

    async findByEmail(email: string): Promise<User | null> {
        const { rows } = await db.query<User>("SELECT * FROM users WHERE email = $1", [email]);
        return rows[0] ?? null;
    }

    async create(email: string, passwordHash: string): Promise<User> {
        const { rows } = await db.query<User>(
            "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING *",
            [email, passwordHash]
        );
        return rows[0];
    }

    async addStorageUsed(q: Queryable, id: string, delta: number): Promise<boolean> {
        const { rowCount } = await q.query(
            "UPDATE users SET storage_used = storage_used + $2 WHERE id = $1 AND storage_used + $2 <= storage_quota",
            [id, delta]
        );
        
        return rowCount === 1;
    }
}
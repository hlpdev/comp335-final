import pg from "pg";
import { config } from "../config.js";

pg.types.setTypeParser(20, Number);

export const db = new pg.Pool({
    connectionString: config.DATABASE_URL
});

// either the shared pool or within an already existing transaction
export type Queryable = pg.Pool | pg.PoolClient;
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import type { Request } from "express";
import { db } from "../data/db.js";
import { config } from "../config.js";

declare module "express-session" {
    interface SessionData {
        userId: string;
    }
}

const PgStore = connectPgSimple(session);

export const sessionMiddleware = session({
    store: new PgStore({ pool: db, createTableIfMissing: true }),
    secret: config.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: 1000 * 60 * 60 * 24 * 7 }, // 1 week
});

export function startSession(req: Request, userId: string): Promise<void> {
    return new Promise((resolve, reject) => {
        req.session.regenerate(err => {
            if (err) return reject(err);

            req.session.userId = userId;
            resolve();
        });
    });
}
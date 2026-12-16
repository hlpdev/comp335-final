import { Router, type Request, type Response, type NextFunction } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { config } from "./config.js";
import { db, HttpError, type DbClient } from "./common.js";

// types

export type User = {
    id: string,
    email: string,
    password_hash: string,
    storage_used: number,
    storage_quota: number,
    created_at: Date,
};

// user type that can be viewed publicly
export type PublicUser = Omit<User, "password_hash">;

// funny syntax to remove field from obj
function removePassword({ password_hash, ...rest }: User): PublicUser {
    return rest;
}

// session stuff

declare module "express-session" {
    interface SessionData {
        userId: string;
    }
}

const PgStore = connectPgSimple(session);

// sessions are stored in postgres
export const sessionMiddleware = session({
    store: new PgStore({ pool: db, createTableIfMissing: true }),
    secret: config.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: 1000 * 60 * 60 * 24 * 7 }, // 1 week expiry
});

// make a new session on login
function loginUser(req: Request, userId: string): Promise<void> {
    return new Promise((resolve, reject) => {
        req.session.regenerate(err => {
            if (err) return reject(err);

            req.session.userId = userId;
            resolve();
        });
    });
}

// return 401 on any route that requires a user to be logged in
export function requireLogin(req: Request, res: Response, next: NextFunction) {
    if (!req.session.userId) {
        return next(new HttpError(401, "Not logged in."));
    }

    next();
}

// db queries

export async function findUserById(id: string): Promise<User | null> {
    const { rows } = await db.query<User>("SELECT * FROM users WHERE id = $1", [id]);
    return rows[0] ?? null;
}

export async function findUserByEmail(email: string): Promise<User | null> {
    const { rows } = await db.query<User>("SELECT * FROM users WHERE email = $1", [email.toLowerCase()]);
    return rows[0] ?? null;
}

async function createUser(email: string, passwordHash: string): Promise<User> {
    const { rows } = await db.query<User>(
        "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING *",
        [email, passwordHash]
    );

    return rows[0];
}

// checks the user's quota and updates the storage in one statement so two simultaneous uploads can't both succeed
export async function addStorageUsed(client: DbClient, userId: string, amount: number): Promise<boolean> {
    const { rowCount } = await client.query(
        "UPDATE users SET storage_used = storage_used + $2 WHERE id = $1 AND storage_used + $2 <= storage_quota",
        [userId, amount]
    );
    return rowCount === 1; // returns true if the user's quota can fit the file & if the user's quota was updated successfully
}

// impl

async function register(email: string, password: string): Promise<PublicUser> {
    email = email.toLowerCase();
    if (await findUserByEmail(email)) {
        throw new HttpError(409, "Email already in use!");
    }

    const hash = await bcrypt.hash(password, 12);
    const user = await createUser(email, hash);
    console.log("new user:", email);

    return removePassword(user);
}

async function login(email: string, password: string): Promise<PublicUser> {
    const user = await findUserByEmail(email);

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        throw new HttpError(401, "Invalid email or password!");
    }

    console.log("user logged in:", user.email);
    return removePassword(user);
}

// routes

const credentials = z.object({
    email: z.email(),
    password: z.string().min(8).max(128),
});

export const authRoutes = Router();

// register a new user & return the user obj with status 201
authRoutes.post("/register", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const user = await register(email, password);

    await loginUser(req, user.id);
    res.status(201).json(user);
});

// logs a user in
authRoutes.post("/login", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const user = await login(email, password);

    await loginUser(req, user.id);
    res.json(user);
});

// logs a user out
authRoutes.post("/logout", requireLogin, (req, res) => {
    console.log("user logged out:", req.session.userId);
    req.session.destroy(err => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: "Failed to log out." });
        }

        res.clearCookie("connect.sid");
        res.json({ message: "Logged out successfully." });
    });
});

// returns the logged in user's profile
authRoutes.get("/me", requireLogin, async (req, res) => {
    const user = await findUserById(req.session.userId!);
    if (!user) {
        throw new HttpError(404, "User not found!");
    }

    res.json(removePassword(user));
});
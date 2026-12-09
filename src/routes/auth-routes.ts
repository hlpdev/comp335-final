import { Router } from "express";
import { z } from "zod";
import { UserService} from "../services/user-service.js";
import { requireAuth } from "../middleware/require-auth.js";
import { startSession } from "../lib/session.js";

const credentials = z.object({
    email: z.email(),
    password: z.string().min(8).max(128),
});

export function authRoutes(users: UserService) {
    const router = Router();

    router.post("/register", async (req, res) => {
        const { email, password } = credentials.parse(req.body);
        const user = await users.register(email, password);
        await startSession(req, user.id);
        res.status(201).json(user);
    });

    router.post("/login", async (req, res) => {
        const { email, password } = credentials.parse(req.body);
        const user = await users.login(email, password);
        await startSession(req, user.id);
        res.json(user);
    });

    router.post("/logout", requireAuth, async (req, res) => {
        console.log("User logged out:", req.session.userId);
        req.session.destroy((err) => {
            if (err) {
                console.error(err);
                return res.status(500).json({ error: "Failed to log out." });
            }
            res.clearCookie("connect.sid");
            res.json({ message: "Logged out successfully." });
        });
    });

    router.get("/me", requireAuth, async (req, res) => {
        res.json(await users.getById(req.session.userId!));
    });

    return router;
}
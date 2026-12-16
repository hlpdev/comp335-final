import express, { type Request, type Response, type NextFunction } from "express";
import { ZodError } from "zod";
import { config } from "./config.js";
import { db, HttpError } from "./common.js";
import { sessionMiddleware, authRoutes } from "./auth.js";
import { fileRoutes } from "./files.js";
import { nodeRoutes } from "./nodes.js";
import { shareRoutes } from "./sharing.js";

const app = express();
app.set("trust proxy", 1); // render runs behind a proxy, this is needed for secure cookies (previously caused an error in my browser when testing)
app.use(express.json());
app.use(sessionMiddleware);
app.use(express.static("public"));

// db health check
app.get("/api/health", async (req, res) => {
    await db.query("SELECT 1");
    res.json({ ok: true });
});

app.use("/api/auth", authRoutes);
app.use("/api/files", fileRoutes);
app.use("/api/nodes", nodeRoutes);
app.use("/api/shares", shareRoutes);

// error handler, any error thrown in a route ends up here
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    // if a download fails halfway through, the headers were already sent, so we can't send json anymore
    if (res.headersSent) {
        return next(err);
    }

    // our own http errors
    if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message });
    }

    // input validation errors
    if (err instanceof ZodError) {
        return res.status(400).json({ error: "Invalid input.", issues: err.issues });
    }

    // postgres unique violation, ex: two files with the same name in one folder
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
        return res.status(409).json({ error: "Already exists." });
    }

    // any unexpected error
    console.error(err);
    res.status(500).json({ error: "Internal server error." });
});

// start
app.listen(config.PORT, () => console.log(`server listening on :${config.PORT}`));
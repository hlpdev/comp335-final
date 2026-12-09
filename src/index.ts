import express from "express";
import { config } from "./config.js";
import { db } from "./data/db.js";
import { sessionMiddleware } from "./lib/session.js";
import { errorHandler } from "./middleware/error-handler.js";
import { UserSql } from "./data/sql/user-sql.js";
import { NodeSql } from "./data/sql/node-sql.js";
import { ChunkSql } from "./data/sql/chunk-sql.js";
import { ShareSql } from "./data/sql/share-sql.js";
import { UserService } from "./services/user-service.js";
import { AccessService } from "./services/access-service.js";
import { FileService } from "./services/file-service.js";
import { authRoutes } from "./routes/auth-routes.js";
import { fileRoutes } from "./routes/file-routes.js";
import { nodeRoutes } from "./routes/node-routes.js";
import { shareRoutes } from "./routes/share-routes.js";
import { NodeService } from "./services/node-service.js";
import { ShareService } from "./services/share-service.js";

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use(sessionMiddleware);
app.use(express.static("public"));

// data
const userSql = new UserSql();
const nodeSql = new NodeSql();
const chunkSql = new ChunkSql();
const shareSql = new ShareSql();

// services
const accessService = new AccessService(nodeSql);
const userService = new UserService(userSql);
const fileService = new FileService(nodeSql, chunkSql, userSql, accessService);
const nodeService = new NodeService(nodeSql, chunkSql, userSql, accessService);
const shareService = new ShareService(shareSql, userSql, accessService);

// routes

// db check
app.get("/api/health", async (req, res) => {
    await db.query("SELECT 1");
    res.json({ ok: true });
});

app.use("/api/auth", authRoutes(userService));
app.use("/api/files", fileRoutes(fileService));
app.use("/api/nodes", nodeRoutes(nodeService, fileService));
app.use("/api/shares", shareRoutes(shareService));

app.use(errorHandler);

// start
app.listen(config.PORT, () => console.log(`Server listening on :${config.PORT}`));
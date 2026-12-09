import { Router } from "express";
import { z } from "zod";
import { ShareService } from "../services/share-service.js";
import { requireAuth } from "../middleware/require-auth.js";
import { idSchema } from "../lib/schemas.js";

const shareBody = z.object({
    email: z.email(),
    permission: z.enum(["view", "edit"]),
});

export function shareRoutes(shares: ShareService) {
    const router = Router();
    
    // users must be logged in in order to use any of these endpoints
    router.use(requireAuth);

    // nodes that are shared with the logged in user
    router.get("/with-me", async (req, res) => {
        res.json(await shares.sharedWithMe(req.session.userId!));
    });

    // who a node is shared with
    router.get("/:nodeId", async (req, res) => {
        res.json(await shares.list(req.session.userId!, idSchema.parse(req.params.nodeId)));
    });

    // share, or change permission
    router.put("/:nodeId", async (req, res) => {
        const { email, permission } = shareBody.parse(req.body);
        await shares.share(req.session.userId!, idSchema.parse(req.params.nodeId), email, permission);
        res.status(204).end();
    });

    router.delete("/:nodeId/:userId", async (req, res) => {
        await shares.unshare(req.session.userId!, idSchema.parse(req.params.nodeId), idSchema.parse(req.params.userId));
        res.status(204).end();
    });

    return router;
}
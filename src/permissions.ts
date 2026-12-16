import { db, HttpError, type Node, type Permission, type SharePermission } from "./common.js";

// used for checking permission level hierarchy 
const RANK: Record<Permission, number> = { view: 1, edit: 2, owner: 3 };

// db queries

export async function findNode(id: string): Promise<Node | null> {
    const { rows } = await db.query<Node>("SELECT * FROM nodes WHERE id = $1", [id]);
    return rows[0] ?? null;
}

// walks up from the specified node to the root, and returns the highest share permission the user has on any of the parent folders
// ex: sharing a folder, shares every child of that folder
async function getSharePermission(nodeId: string, userId: string): Promise<SharePermission | null> {
    const { rows } = await db.query<{ can_edit: boolean | null }>(
        `WITH RECURSIVE ancestors AS (
            SELECT id, parent_id FROM nodes WHERE id = $1
            UNION ALL
            SELECT n.id, n.parent_id FROM nodes n JOIN ancestors a ON n.id = a.parent_id
        )
        SELECT bool_or(s.permission = 'edit') AS can_edit
        FROM shares s JOIN ancestors a ON a.id = s.node_id
        WHERE s.user_id = $2`,
        [nodeId, userId]
    );

    const canEdit = rows[0].can_edit;
    return canEdit === null ? null : canEdit ? "edit" : "view";
}

// impl

// throws unless the user has at least "needed" permission on the node, and then returns the node and the user's permission level
export async function checkPermission(userId: string, nodeId: string, needed: Permission): Promise<{ node: Node, permission: Permission }> {
    const node = await findNode(nodeId);

    let permission: Permission | null = null;
    if (node) {
        permission = node.owner_id === userId ? "owner" : await getSharePermission(node.id, userId);
    }

    // throw a 404 instead of a 403 when they have no access at all, so files cannot be probed by malicious users
    if (!node || !permission) {
        throw new HttpError(404, "Not found.");
    }

    if (RANK[permission] < RANK[needed]) {
        throw new HttpError(403, "You don't have permission to do that!");
    }

    return { node, permission };
}
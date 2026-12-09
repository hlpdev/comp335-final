import type { Node } from "./node.js";

export type Permission = "view" | "edit";

export type ShareEntry = {
    user_id: string,
    email: string,
    permission: Permission
}

// node type + permission & owner email fields
export type SharedNode = Node & {
    permission: Permission,
    owner_email: string
}
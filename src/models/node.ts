export type NodeType = "file" | "folder";
export type AccessLevel = "view" | "edit" | "owner";

// used for folder navigation
export type PathEntry = {
    id: string,
    name: string,
    shared: boolean, // true if this exact node was shared to the viewing user
}

// used for packing a folder into a zip file
export type ZipEntry = {
    id: string,
    type: NodeType,
    path: string,
    size: number
}

// represents a file or folder
export type Node = {
    id: string,
    owner_id: string,
    parent_id: string | null,
    type: NodeType,
    name: string,
    size: number,
    mime_type: string | null,
    created_at: Date,
    updated_at: Date
};
// made with AI, used purely for viewing the database update live

import pg from "pg";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const sections: [string, string][] = [
    ["users", "SELECT email, storage_used, storage_quota FROM users ORDER BY email"],

    ["file tree", `
        WITH RECURSIVE t AS (
            SELECT id, owner_id, type, name, size, 0 AS depth, name::text AS sort
            FROM nodes WHERE parent_id IS NULL
            UNION ALL
            SELECT n.id, n.owner_id, n.type, n.name, n.size, t.depth + 1, t.sort || '/' || n.name
            FROM nodes n JOIN t ON n.parent_id = t.id
        )
        SELECT u.email AS owner,
               repeat('    ', depth) || name || CASE WHEN type = 'folder' THEN '/' ELSE '' END AS tree,
               size
        FROM t JOIN users u ON u.id = t.owner_id
        ORDER BY u.email, sort`],

    ["shares", `
        SELECT n.name, u.email AS shared_with, s.permission
        FROM shares s JOIN nodes n ON n.id = s.node_id JOIN users u ON u.id = s.user_id
        ORDER BY n.name`],

    ["chunks", `
        SELECT left(encode(hash, 'hex'), 12) AS hash, length(data) AS bytes, ref_count
        FROM chunks ORDER BY ref_count DESC`],

    ["dedup", `
        SELECT pg_size_pretty(COALESCE((SELECT sum(size) FROM nodes WHERE type = 'file'), 0)) AS logical_size,
               pg_size_pretty(COALESCE((SELECT sum(length(data)) FROM chunks), 0)) AS actually_stored`],
];

async function print() {
    const results = await Promise.all(sections.map(([, sql]) => db.query(sql)));

    console.clear();
    console.log(`db snapshot @ ${new Date().toLocaleTimeString()}  (ctrl+c to stop)\n`);
    sections.forEach(([title], i) => {
        console.log(`=== ${title} ===`);
        if (results[i].rows.length > 0) {
            console.table(results[i].rows);
        } else {
            console.log("(empty)\n");
        }
    });
}

await print();
setInterval(() => print().catch(console.error), 2000);
const folderId = new URLSearchParams(location.search).get("folder");
let access = "owner"; // your access level in the current folder
let sharingNodeId = null; // node open in share panel

const $ = id => document.getElementById(id);

/// helpers

async function api(method, url, body) {
    const isForm = body instanceof FormData;
    const res = await fetch(url, {
        method,
        headers: body && !isForm ? { "Content-Type": "application/json" } : {},
        body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401) {
        location.href = "/";
        return;
    }

    if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        $("error").textContent = err.error;
        throw new Error(err.error);
    }

    $("error").textContent = "";
    return res.status === 204 ? null : res.json();
}

function formatSize(bytes) {
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) {
        bytes /= 1024;
        i++;
    }

    return `${bytes.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function el(tag, text) {
    const e = document.createElement(tag);
    if (text !== undefined) {
        e.textContent = text;
    }

    return e;
}

function link(text, href, newTab = false) {
    const a = el("a", text);
    a.href = href;

    if (newTab) {
        a.target = "_blank";
    }

    return a;
}

function button(text, onClick) {
    const b = el("button", text);
    b.addEventListener("click", onClick);
    return b;
}

function td(...children) {
    const cell = el("td");
    cell.append(...children);
    return cell;
}

//// impl

async function load() {
    const me = await api("GET", "/api/auth/me");

    // account info
    $("user-email").textContent = me.email;
    $("storage").textContent = `${formatSize(me.storage_used)} / ${formatSize(me.storage_quota)} used`;

    // breadcrumb
    $("breadcrumbs").replaceChildren(link("My Drive", "/drive.html"));
    if (folderId) {
        const info = await api("GET", `/api/nodes/${folderId}`);
        access = info.permission;

        for (const p of info.breadcrumbs) {
            $("breadcrumbs").append(" / ", link(p.name, `/drive.html?folder=${p.id}`));
        }
    }

    const canEdit = access !== "view";
    $("upload-form").hidden = !canEdit;
    $("folder-form").hidden = !canEdit;
    $("zip-button").hidden = !folderId;

    // cut and paste
    const cut = JSON.parse(sessionStorage.getItem("cut") ?? "null");
    $("paste-button").hidden = !cut || !canEdit;
    if (cut) $("paste-button").textContent = `Paste "${cut.name}" here`;

    // fodler contents
    const nodes = await api("GET", folderId ? `/api/nodes?parentId=${folderId}` : "/api/nodes");
    const tbody = $("files").querySelector("tbody");
    tbody.replaceChildren(...nodes.map(fileRow));
    if (nodes.length === 0) {
        tbody.append(el("tr", "This folder is empty."));
    }

    $("shared-with-me").hidden = !!folderId;
    if (!folderId) {
        const shared = await api("GET", "/api/shares/with-me");
        $("shared-with-me").querySelector("tbody").replaceChildren(...shared.map(n => {
            const tr = el("tr");
            tr.append(td(nodeLink(n)), el("td", n.owner_email), el("td", n.permission));

            return tr;
        }));
    }
}

function nodeLink(node) {
    return node.type === "folder"
        ? link(node.name + "/", `/drive.html?folder=${node.id}`)
        : link(node.name, `/api/files/${node.id}/preview`, true);
}

function thumbNail(node) {
    if (node.type === "folder") {
        return "Folder"
    } else {
        const thumbNailFile = document.createElement("img");
        thumbNailFile.src = link(node.name, `/api/files/${node.id}/preview`, true);
        thumbNailFile.width = 200;
        return thumbNailFile;
    }
}

function fileRow(node) {
    const actions = td(
        node.type === "file"
            ? link("Download", `/api/files/${node.id}/download`)
            : link("Download", `/api/nodes/${node.id}/zip`)
    );

    if (access !== "view") {
        actions.append(
            button("Rename", () => renameNode(node)),
            button("Cut", () => cutNode(node)),
            button("Delete", () => deleteNode(node))
        );
    }

    if (access === "owner") {
        actions.append(button("Share", () => openSharing(node)));
    }

    const tr = el("tr");
    tr.append(
        td(thumbNail(node)),
        td(nodeLink(node)),
        el("td", node.type === "file" ? formatSize(node.size) : ""),
        el("td", new Date(node.updated_at).toLocaleString()),
        actions
    );

    return tr;
}

/// actions

async function renameNode(node) {
    const name = prompt("New name:", node.name);
    if (!name || name === node.name) return;

    await api("PATCH", `/api/nodes/${node.id}`, { name });

    load();
}

function cutNode(node) {
    sessionStorage.setItem("cut", JSON.stringify({ id: node.id, name: node.name }));

    load();
}

async function deleteNode(node) {
    if (!confirm(`Delete ${node.type === "folder" ? `the folder "${node.name}" and its contents` : `"${node.anme}"`}?`)) return;

    await api("DELETE", `/api/nodes/${node.id}`);

    load();
}

$("paste-button").addEventListener("click", async () => {
    const cut = JSON.parse(sessionStorage.getItem("cut"));
    await api("PATCH", `/api/nodes/${cut.id}`, { parentId: folderId });
    sessionStorage.removeItem("cut");

    load();
});

$("upload-form").addEventListener("submit", async e => {
    e.preventDefault();

    const url = "/api/files/upload" + (folderId ? `?parentId=${folderId}` : "");
    await api("POST", url, new FormData(e.target));
    e.target.reset();

    load();
});

$("folder-form").addEventListener("submit", async e => {
    e.preventDefault();

    const name = new FormData(e.target).get("name");
    await api("POST", "/api/nodes/folders", { name, parentId: folderId });
    e.target.reset();

    load();
});

$("zip-button").addEventListener("click", () => {
    location.href = `/api/nodes/${folderId}/zip`;
});

$("logout").addEventListener("click", async () => {
    await api("POST", "/api/auth/logout");
    location.href = "/";
});

/// sharing

async function openSharing(node) {
    sharingNodeId = node.id;

    $("share-name").textContent = node.name;
    $("share-panel").hidden = false;

    await refreshShares();
}

async function refreshShares() {
    const shares = await api("GET", `/api/shares/${sharingNodeId}`);
    $("share-list").replaceChildren(...shares.map(s => {
        const li = el("li", `${s.email} (${s.permission}) `);

        li.append(button("Remove", async () => {
            await api("DELETE", `/api/shares/${sharingNodeId}/${s.user_id}`);
            refreshShares();
        }));

        return li;
    }));

    if (shares.length === 0) {
        $("share-list").append(el("li", "Not shared with anyone."));
    }
}

$("share-form").addEventListener("submit", async e => {
    e.preventDefault();

    await api("PUT", `/api/shares/${sharingNodeId}`, Object.fromEntries(new FormData(e.target)));
    e.target.reset();

    refreshShares();
});

$("share-close").addEventListener("click", () => {
    $("share-panel").hidden = true;
});

///

load();
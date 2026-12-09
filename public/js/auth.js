// if we're already logged in, redirect to the drive
fetch("/api/auth/me").then(res => {
    if (res.ok) {
        location.href = "/drive.html"
    }
});

document.getElementById("login-form").addEventListener("submit", async e => {
    e.preventDefault();

    const result = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
    });

    if (res.ok) {
        location.href = "/drive.html";
    } else {
        document.getElementById("error").textContent = (await res.json()).error;
    }
});

document.getElementById("register-form").addEventListener("submit", async e => {
    e.preventDefault();

    const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
    });

    if (res.ok) {
        location.href = "/drive.html";
    } else {
        document.getElementById("error").textContent = (await res.json()).error;
    }
});
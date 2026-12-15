const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID, createHash } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const run = promisify(execFile);

function history(sql, ...args) {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(path.join(process.env.APPDATA, "Wispr Flow", "flow.sqlite"), { readOnly: true });
    try {
        return db.prepare(sql).get(...args);
    } finally {
        db.close();
    }
}

function latest() {
    return history("SELECT rowid AS id, timestamp, status, duration FROM History ORDER BY rowid DESC LIMIT 1");
}

function recording(row) {
    return row && row.status === null && row.duration === null;
}

async function shortcut() {
    if (process.platform !== "win32") throw new Error("Wispr requires Windows.");
    const config = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, "Wispr Flow", "config.json"), "utf8"));
    if (config.prefs?.user?.shortcuts?.["162+32+91"] !== "popo") {
        throw new Error("Check the Wispr hands-free shortcut (Ctrl + Win + Space).");
    }
    try {
        await run(path.join(__dirname, "assets", "WindowsShortcut.exe"), ["--toggle"], { windowsHide: true, timeout: 4000 });
    } catch (error) {
        throw new Error(error.stderr?.trim() || "Windows could not send the Wispr shortcut.");
    }
}

exports.activate = (ctx) => {
    ctx.handle("get-settings", () => {
        try {
            const raw = fs.readFileSync(path.join(ctx.dataDirectory, "settings.json"), "utf8");
            return { autoWispr: JSON.parse(raw)?.autoWispr === true };
        } catch (error) {
            if (error.code === "ENOENT") return { autoWispr: false };
            throw error;
        }
    });
    ctx.handle("set-auto-wispr", ({ autoWispr }) => {
        if (typeof autoWispr !== "boolean") throw new Error("Expected a boolean.");
        fs.mkdirSync(ctx.dataDirectory, { recursive: true });
        const temp = path.join(ctx.dataDirectory, randomUUID() + ".tmp");
        try {
            fs.writeFileSync(temp, JSON.stringify({ autoWispr }), { flag: "wx" });
            fs.renameSync(temp, path.join(ctx.dataDirectory, "settings.json"));
        } finally {
            fs.rmSync(temp, { force: true });
        }
        return { autoWispr };
    });
    let session;
    let ignored;
    let busy = false;
    function sameRow(row, other) {
        return Boolean(row && other && row.id === other.id && row.timestamp === other.timestamp);
    }
    // Empty History entries can outlive a failed start. Only a recording
    // we started can block a manual answer. Avoid toggling unknown sessions.
    function state(row) {
        if (!recording(row) || sameRow(row, ignored) || Date.now() - Date.parse(row.timestamp) >= 22 * 60000) {
            return { active: false, uncertain: false };
        }
        const owned = sameRow(row, session);
        return { active: owned, uncertain: !owned, id: row.id, timestamp: row.timestamp };
    }
    function exclusive(handler) {
        return async input => {
            if (busy) throw new Error("Wispr is still handling a shortcut.");
            busy = true;
            try { return await handler(input); }
            finally { busy = false; }
        };
    }
    function check(token) {
        if (!session || token !== session.token) throw new Error("This recording is no longer available.");
        return session;
    }
    ctx.handle("recording-state", () => busy ? { active: true, busy: true } : state(latest()));
    ctx.handle("reset-recording", exclusive(async reference => {
        const row = latest();
        if (!sameRow(row, reference) || !recording(row)) {
            throw new Error("Wispr changed since the check. Check the Flow Bar again.");
        }
        ignored = row;
        if (sameRow(row, session)) session = undefined;
        return { ok: true };
    }));
    ctx.handle("toggle", exclusive(async () => {
        if (state(latest()).active) throw new Error("Finish the current question recording first.");
        await shortcut();
        return { ok: true };
    }));
    ctx.handle("start", exclusive(async () => {
        const before = latest();
        const previous = state(before);
        if (previous.active || previous.uncertain) return { recovery: previous };
        const started = Date.now();
        await shortcut();
        for (let attempt = 0; attempt < 24; attempt++) {
            await delay(125);
            const row = latest();
            if (row && row.id !== before?.id && recording(row) && Date.parse(row.timestamp) >= started - 1000) {
                session = { id: row.id, timestamp: row.timestamp, token: randomUUID(), started };
                return { token: session.token };
            }
        }
        throw new Error("Could not confirm recording. Check the Flow Bar before continuing.");
    }));
    ctx.handle("stop", exclusive(async ({ token }) => {
        const current = check(token);
        if (current.stopped) throw new Error("Already stopped. Check the Flow Bar.");
        const remaining = 900 - (Date.now() - current.started);
        if (remaining > 0) await delay(remaining);
        const row = latest();
        if (!sameRow(row, current) || Date.now() - current.started > 20 * 60000) {
            throw new Error("Recording changed. Review your answer before submitting.");
        }
        // A second toggle after a manual stop would start a fresh recording.
        current.manual = !recording(row);
        if (!current.manual) await shortcut();
        current.stopped = true;
        return { ok: true, manual: current.manual };
    }));
    ctx.handle("result", ({ token }) => {
        const current = check(token);
        if (!current.stopped) throw new Error("Stop the recording first.");
        const row = history("SELECT rowid AS id, timestamp, status, pastedText, formattedText FROM History ORDER BY rowid DESC LIMIT 1");
        if (!sameRow(row, current) || row.status === "dismissed") return { cancelled: true };
        const texts = current.manual ? [row.pastedText, row.formattedText] : [row.pastedText];
        const digests = texts.filter(text => text?.trim()).map(text =>
            createHash("sha256").update(text.replace(/\r\n/g, "\n").trim()).digest("hex"));
        return digests.length ? { ready: true, digests } : { ready: false };
    });
};

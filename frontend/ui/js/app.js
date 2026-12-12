// # PENDING-UI patch applied
const API_BASE = '';  // Stays empty to dynamically evaluate your Render URL paths
let authToken = localStorage.getItem('coMpaNeoN_token') || '';
let currentUser = null;
let currentWorkspaceId = null;
let workspaceList = [];

let signupMode = 'solo';

// ========== Auth Layout View Switcher ==========
function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(screenId).classList.add('active');
}

// ========== Global Dynamic HTTP Core Requester ==========
async function api(path, method='GET', body=null, isForm=false) {
    const headers = {};
    if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
    }
    if (!isForm) {
        headers['Content-Type'] = 'application/json';
    }
    
    const options = { method, headers };
    if (body) {
        options.body = isForm ? body : JSON.stringify(body);
    }
    
    const res = await fetch(API_BASE + path, options);
    if (!res.ok) {
        // API-FIX: read the body once, then try to parse as JSON.
        const rawText = await res.text();
        let errorMsg = 'An unexpected server error occurred.';
        if (rawText) {
            try {
                const errData = JSON.parse(rawText);
                errorMsg = errData.detail || errData.message || errData.error || errorMsg;
            } catch (_) {
                errorMsg = rawText;
            }
        }
        throw new Error(`${res.status} ${errorMsg}`);
    }
    // 204 No Content or empty body
    const text = await res.text();
    return text ? JSON.parse(text) : {};
}

// ========== User Registration Logic ==========
async function login() {
    const phone = document.getElementById('loginPhone').value.trim();
    const password = document.getElementById('loginPassword').value;
    if (!phone || !password) {
        alert('Please provide your login credentials.');
        return;
    }
    try {
        const data = await api('/auth/login', 'POST', { phone, password });
        // PENDING-UI: workers awaiting admin approval get no token
        if (data && data.pending) {
            alert(data.message || 'Your signup is awaiting admin approval.');
            return;
        }
        if (typeof handleAuthSuccess === 'function') {
            handleAuthSuccess(data);
            return;
        }
        authToken = data.access_token;
        currentUser = data.user;
        localStorage.setItem('coMpaNeoN_token', authToken);
        localStorage.setItem('coMpaNeoN_user', JSON.stringify(currentUser));
        showScreen('mainScreen');
        await loadWorkspaces();
    } catch (e) { 
        alert(`Login Fault: ${e.message}`); 
    }
}

// ========== Auth Views ==========
function showAuthView(viewName) {
    document.querySelectorAll('.auth-view').forEach(v => v.classList.remove('active'));
    const t = document.getElementById(viewName);
    if (t) t.classList.add('active');
}

function authViewFromKey(key) {
    const map = {
        landing: 'authLanding',
        login: 'authLogin',
        signupChoice: 'authSignupChoice',
        signupSolo: 'authSignupSolo',
        signupOrgCreate: 'authSignupOrgCreate',
        signupOrgJoin: 'authSignupOrgJoin',
    };
    return map[key] || 'authLanding';
}

function bindAuthNav() {
    document.querySelectorAll('[data-view]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const key = btn.dataset.view;
            if (key) showAuthView(authViewFromKey(key));
        });
    });
}

function handleAuthSuccess(data) {
    if (!data || !data.access_token) {
        showAuthView('authLanding');
        return;
    }
    authToken = data.access_token;
    currentUser = data.user;
    localStorage.setItem('coMpaNeoN_token', authToken);
    localStorage.setItem('coMpaNeoN_user', JSON.stringify(currentUser));
    showScreen('mainScreen');
    loadWorkspaces();
}

// Signup — Regular User
async function signupSolo() {
    const full_name = document.getElementById('soloFullName').value.trim();
    const phone = document.getElementById('soloPhone').value.trim();
    const password = document.getElementById('soloPassword').value;
    const country = document.getElementById('signupCountry').value;
    const temperament = document.getElementById('signupTemperament').value;
    if (!full_name || !phone || !password) {
        alert('Name, phone, and password are required.');
        return;
    }
    try {
        const data = await api('/auth/signup', 'POST',
            { full_name, phone, password, country, temperament, language: 'en' });
        handleAuthSuccess(data);
    } catch (e) {
        alert(`Registration failed: ${e.message}`);
    }
}

// Signup — Create Organization
async function signupOrgCreate() {
    // # ORG-EXTRAS-JS
    const phone = document.getElementById('orgPhone').value.trim();
    const password = document.getElementById('orgPassword').value;
    const org_name = document.getElementById('orgName').value.trim();
    const org_email = (document.getElementById('orgEmail') || {}).value || '';
    const country = (document.getElementById('orgCountry') || {}).value || 'Nigeria';
    const org_type = (document.getElementById('orgType') || {}).value || 'software';
    const goals = (document.getElementById('orgGoals') || {}).value || '';
    const ai_temperament = (document.getElementById('orgTemperament') || {}).value || 'sanguine';

    if (!phone || !password || !org_name) {
        alert('Phone, password, and organization name are required.');
        return;
    }
    try {
        const data = await api('/auth/org/create', 'POST', {
            phone, password,
            org_name,
            org_email: org_email || null,
            country,
            org_type,
            goals,
            ai_temperament,
        });
        handleAuthSuccess(data);
    } catch (e) {
        alert(`Org creation failed: ${e.message}`);
    }
}

// Signup — Join Organization as worker
async function signupOrgJoin() {
    const full_name = document.getElementById('joinFullName').value.trim();
    const phone = document.getElementById('joinPhone').value.trim();
    const password = document.getElementById('joinPassword').value;
    const worker_credential = document.getElementById('workerCred').value.trim();
    const department = document.getElementById('joinDept').value.trim();
    const role = document.getElementById('joinRole').value.trim() || 'member';
    const title = document.getElementById('joinTitle').value.trim();
    if (!full_name || !phone || !password || !worker_credential || !department) {
        alert('Name, phone, password, worker credential, and department are required.');
        return;
    }
    try {
        const data = await api('/auth/org/join', 'POST', {
            full_name, phone, password,
            worker_credential, department, role,
            title: title || null,
            language: 'en',
        });
        if (data && data.pending) {
            alert('Signup submitted. An org admin must approve you before you can enter.');
            showAuthView('authLanding');
            return;
        }
        handleAuthSuccess(data);
    } catch (e) {
        alert(`Join failed: ${e.message}`);
    }
}

function bindAuthButtons() {
    const pairs = [
        ['btnLogin', login],
        ['btnSignupSolo', signupSolo],
        ['btnSignupOrgCreate', signupOrgCreate],
        ['btnSignupOrgJoin', signupOrgJoin],
    ];
    pairs.forEach(([id, fn]) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', fn);
    });
}

function logout() {
    authToken = '';
    currentUser = null;
    currentWorkspaceId = null;
    workspaceList = [];
    localStorage.removeItem('coMpaNeoN_token');
    localStorage.removeItem('coMpaNeoN_user');
    document.getElementById('chatBox').innerHTML = '';
    showScreen('authScreen');
}

// ========== Dynamic Workspace Ribbon Controllers ==========
async function loadWorkspaces() {
    // # LOADWS-ALIAS
    // Legacy name. The room system replaced /workspaces with /rooms.
    // Keep the call site working by delegating to loadRooms().
    return loadRooms();
}

function renderWorkspaceTabs() {
    const container = document.getElementById('workspaceTabs');
    if (!container) return;
    
    container.innerHTML = workspaceList.map(ws => `
        <div class="workspace-tab ${ws.id === currentWorkspaceId ? 'active' : ''}" data-id="${ws.id}">
            ${ws.project_name}
        </div>
    `).join('');
    
    container.querySelectorAll('.workspace-tab').forEach(tab => {
        tab.addEventListener('click', async () => {
            currentWorkspaceId = tab.dataset.id;
            renderWorkspaceTabs();
            await loadWorkspaceMessages(currentWorkspaceId);
        });
    });
}

async function createWorkspace(firstMessage) {
    // ACCD-R7: only alert if workspace_id missing; post-create steps must not look like create failure
    try {
        const data = await api('/workspace', 'POST', { first_message: firstMessage });
        const wid = data && (data.workspace_id || data.id || data.room_id);
        if (!wid) {
            alert('Could not create workspace: no id returned');
            return;
        }
        currentWorkspaceId = wid;
        try {
            const box = document.getElementById('chatBox');
            if (box) box.innerHTML = '';
            appendMessage('user', firstMessage);
        } catch (_) {}
        try { await loadWorkspaces(); } catch (e2) {
            console.warn('[ACCD-R7] loadWorkspaces', e2);
        }
        try {
            await sendMessage(firstMessage, true);
        } catch (e3) {
            console.warn('[ACCD-R7] first send', e3);
            appendMessage('ai', 'Workspace ready. Send again if the first reply did not stream.');
        }
    } catch (e) {
        const msg = String((e && e.message) || e || '');
        if (/already|exists|duplicate/i.test(msg)) {
            try { await loadWorkspaces(); } catch (_) {}
            return;
        }
        alert('Could not create workspace: ' + msg);
    }
}

async function loadWorkspaceMessages(wsId) {
    const chatBox = document.getElementById('chatBox');
    chatBox.innerHTML = '';
    
    // Fallback indicator while thread aggregates initial assets
    const loadingDiv = document.createElement('div');
    loadingDiv.className = 'message ai';
    loadingDiv.style.opacity = '0.5';
    loadingDiv.textContent = 'Synchronizing workspace history context...';
    chatBox.appendChild(loadingDiv);

    try {
        // Points natively to your historical message retriever setup
        const messages = await api(`/api/messages/with/${currentUser?.phone || ''}`);
        chatBox.innerHTML = '';
        
        if (messages && messages.length > 0) {
            messages.forEach(msg => {
                appendMessage(msg.sender === currentUser?.phone ? 'user' : 'ai', msg.content);
            });
        } else {
            appendMessage('ai', 'Workspace synchronized. How shall we expand our dataset logic today?');
        }
    } catch (e) {
        chatBox.innerHTML = '';
        appendMessage('ai', 'Workspace activated. Start typing to seed runtime context logs.');
    }
}

// ========== Modern Chat Stream Engine & Bubble Layout Generator ==========
function renderCodeTokens(tokens, lang) {
    const parts = tokens.map(t => {
        const cls = t.kind === 'c' && t.color ? ` code-${t.color.toLowerCase()}` : '';
        const esc = (t.text || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        return cls ? `<span class="${cls.trim()}">${esc}</span>` : esc;
    });
    return `<pre class="code-block" data-lang="${lang || ''}"><code>${parts.join('')}</code></pre>`;
}

function renderStatusFrame(container, jsonPayload) {
    let payload;
    try { payload = JSON.parse(jsonPayload); }
    catch (_) { return; }
    const kind = payload.kind || 'status';
    const msg = payload.msg || '';

    // find or create the "thinking" tray at the top of this message body
    let tray = container.querySelector('.status-tray');
    if (!tray) {
        tray = document.createElement('div');
        tray.className = 'status-tray';
        container.appendChild(tray);
    }

    // collapse trailing "thinking/generating" pills when a new status arrives
    if (kind === 'done' || kind === 'error' || kind === 'verify_result' || kind === 'tool_result') {
        tray.querySelectorAll('.status-pill.pending').forEach(el => el.classList.remove('pending'));
    }

    const pill = document.createElement('div');
    pill.className = 'status-pill';

    if (kind === 'thinking' || kind === 'planning' || kind === 'generating' || kind === 'waiting') {
        pill.classList.add('pending');
    }
    if (kind === 'error') pill.classList.add('err');
    if (kind === 'verify_result' || kind === 'tool_result') {
        pill.classList.add(payload.ok ? 'ok' : 'err');
    }
    if (kind === 'done') pill.classList.add('ok');

    const icon = {
        thinking:    '🧠', planning: '📋', generating: '✍️', waiting: '⏳',
        tool_call:   '🔧', tool_result: '✅', verifying: '🔍',
        verify_result: '🛡️', retry: '🔁', error: '⚠️', done: '🎉',
    }[kind] || '•';

    pill.innerHTML = `<span class="status-icon">${icon}</span><span class="status-text">${kind}${msg ? ' · ' + msg : ''}</span>`;
    tray.appendChild(pill);
}

function renderFrames(container, frames) {
    if (!Array.isArray(frames) || frames.length === 0) return false;

    let prose = '';
    let codeTokens = [];
    let codeLang = '';
    let inCode = false;
    let pendingKind = null;
    let pendingColor = null;

    const flushProse = () => {
        if (!prose) return;
        const p = document.createElement('div');
        p.className = 'frame-prose';
        p.textContent = prose;
        container.appendChild(p);
        prose = '';
    };

    for (const frame of frames) {
        if (frame.startsWith('#begin#') || frame.startsWith('#end#') || frame.startsWith('#meta#')) {
            continue;
        }
        if (frame.startsWith('#status#')) {
            flushProse();
            try { renderStatusFrame(container, frame.slice(8)); }
            catch (_) {}
            continue;
        }

        if (frame.startsWith('#prose#')) {
            flushProse();
            prose += frame.slice(7);
            continue;
        }
        if (frame.startsWith('#code-begin#')) {
            flushProse();
            const parts = frame.slice(12).split('#');
            codeLang = parts[0] || '';
            inCode = true;
            codeTokens = [];
            continue;
        }
        if (frame.startsWith('#code-end#')) {
            const div = document.createElement('div');
            div.innerHTML = renderCodeTokens(codeTokens, codeLang);
            container.appendChild(div);
            inCode = false;
            codeTokens = [];
            codeLang = '';
            continue;
        }
        if (frame.startsWith('#code-error#')) {
            flushProse();
            const div = document.createElement('div');
            div.className = 'frame-error';
            div.textContent = '⚠️ Code block rejected by verification: ' + frame.slice(12);
            container.appendChild(div);
            inCode = false;
            continue;
        }
        if (frame.startsWith('#error#')) {
            flushProse();
            const div = document.createElement('div');
            div.className = 'frame-error';
            div.textContent = '⚠️ ' + frame.slice(7);
            container.appendChild(div);
            continue;
        }
        if (frame.startsWith('#kind#')) { pendingKind = frame.slice(6); continue; }
        if (frame.startsWith('#color#')) { pendingColor = frame.slice(7); continue; }
        if (frame.startsWith('#token#')) {
            const text = frame.slice(7);
            if (inCode) {
                codeTokens.push({ kind: pendingKind || 'w', color: pendingColor, text });
            } else {
                prose += text;
            }
            pendingKind = null;
            pendingColor = null;
        }
    }

    flushProse();
    return true;
}

function appendFrameMessage(role, frames, followUps = []) {
    const chatBox = document.getElementById('chatBox');
    if (!chatBox) return;
    const div = document.createElement('div');
    div.className = `message ${role}`;

    const body = document.createElement('div');
    div.appendChild(body);
    renderFrames(body, frames);

    if (followUps && followUps.length > 0) {
        followUps.forEach(followUpText => {
            const card = document.createElement('div');
            card.className = 'reply-card';
            card.innerHTML = `<span class="reply-tag">💡 Suggested Extension</span><p>${followUpText}</p>`;
            card.addEventListener('click', (e) => {
                e.stopPropagation();
                document.getElementById('promptInput').value = followUpText;
                document.getElementById('btnSend').click();
            });
            div.appendChild(card);
        });
    }

    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
}

function appendMessage(role, text, followUps, attachment) {
    /* ACCD-AUTH-APPEND — single path: full-width stack, letter tint, rich stage */
    const chatBox = document.getElementById("chatBox");
    if (!chatBox) return null;

    role = (role === "ai" || role === "assistant") ? "ai"
         : (role === "other" || role === "peer") ? "other"
         : "user";
    text = (text == null) ? "" : String(text);

    const div = document.createElement("div");
    div.className = "message msg-full " + role;
    div.dataset.role = role;

    // First-letter index color for human bubbles only (not AI)
    if (role !== "ai") {
        const letter = (text.trim().charAt(0) || "?").toUpperCase();
        const idx = (letter >= "A" && letter <= "Z") ? (letter.charCodeAt(0) - 65) : 26;
        div.style.setProperty("--msg-letter-i", String(idx));
        div.dataset.letter = letter;
        div.classList.add("msg-letter-" + (idx % 12));
    }

    const body = document.createElement("div");
    body.className = "msg-body";

    // Soft wrap; mark long bodies (50+ visual lines) for collapse, not mid-stream hard cut
    const lines = text.split(/\n/);
    const long = lines.length >= 50 || text.length >= 4000;
    if (long) {
        div.classList.add("msg-long");
        const prev = document.createElement("div");
        prev.className = "msg-collapse-preview";
        prev.textContent = lines.slice(0, 3).join(" ").slice(0, 160) + "…";
        const tog = document.createElement("button");
        tog.type = "button";
        tog.className = "msg-collapse-toggle";
        tog.textContent = "Show full";
        tog.addEventListener("click", function () {
            const open = div.classList.toggle("msg-expanded");
            tog.textContent = open ? "Collapse" : "Show full";
        });
        div.appendChild(tog);
        div.appendChild(prev);
    }

    // Escape text into structured HTML (no raw HTML injection)
    function esc(s) {
        return String(s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;")
            .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    // Artifact stage: attachment or data-URL / zip / image hints in text
    const stage = document.createElement("div");
    stage.className = "msg-stage";
    let hasStage = false;
    if (attachment && typeof attachment === "object") {
        const url = attachment.url || attachment.download_url || attachment.href || "";
        const mime = (attachment.mime || attachment.type || "").toLowerCase();
        const name = attachment.name || attachment.filename || "file";
        if (url && (mime.indexOf("image/") === 0 || /\.(png|jpe?g|gif|webp)$/i.test(name))) {
            const img = document.createElement("img");
            img.className = "msg-stage-img";
            img.alt = name;
            img.src = url;
            stage.appendChild(img);
            hasStage = true;
        } else if (url) {
            const a = document.createElement("a");
            a.className = "msg-stage-dl";
            a.href = url;
            a.target = "_blank";
            a.rel = "noopener";
            a.textContent = "Download " + name;
            stage.appendChild(a);
            hasStage = true;
        }
        if (attachment.html_table) {
            const iframe = document.createElement("iframe");
            iframe.className = "msg-stage-frame";
            iframe.setAttribute("sandbox", "allow-same-origin");
            iframe.srcdoc = String(attachment.html_table);
            stage.appendChild(iframe);
            hasStage = true;
        }
    }

    // Prefer pre-wrap text block for streaming answers
    const pre = document.createElement("div");
    pre.className = "msg-text";
    pre.innerHTML = esc(text).replace(/\n/g, "<br>");
    body.appendChild(pre);
    if (hasStage) body.appendChild(stage);

    if (followUps && followUps.length) {
        followUps.forEach(function (followUpText) {
            const card = document.createElement("div");
            card.className = "reply-card";
            card.innerHTML = "<span class=\"reply-tag\">Suggested</span><p></p>";
            card.querySelector("p").textContent = followUpText;
            card.addEventListener("click", function (e) {
                e.stopPropagation();
                const inp = document.getElementById("promptInput");
                const btn = document.getElementById("btnSend");
                if (inp) inp.value = followUpText;
                if (btn) btn.click();
            });
            body.appendChild(card);
        });
    }

    div.appendChild(body);
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
    return div;
}



// ========== Research Engine Aggregators ==========
async function openResearch() {
    const panel = document.getElementById('researchPanel');
    if (!panel) return;
    
    panel.style.display = 'block';
    const query = document.getElementById('promptInput').value.trim();
    const container = document.getElementById('researchResults');
    
    if (query) {
        container.innerHTML = '<p style="opacity:0.6;">Querying external index structures (Wikipedia, News, Dictionary)...</p>';
        try {
            const data = await api('/research', 'POST', { query });
            displayResearch(data);
        } catch (e) { 
            container.innerHTML = `<p style="color:#ef4444;">Research Fault: ${e.message}</p>`; 
        }
    } else {
        container.innerHTML = '<p style="opacity:0.5;">Input terms into the prompt bar to crawl cross-domain engines.</p>';
    }
}

function displayResearch(data) {
    const container = document.getElementById('researchResults');
    if (!container) return;
    container.innerHTML = '';

    let fragmentsFound = false;

    if (data.wikipedia && data.wikipedia.extract) {
        fragmentsFound = true;
        container.innerHTML += `
            <div style="margin-bottom: 1rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem;">
                <h4 style="color:var(--neon-blue);">📚 Wikipedia Extract</h4>
                <p style="opacity:0.85;">${data.wikipedia.extract}</p>
                ${data.wikipedia.url ? `<a href="${data.wikipedia.url}" target="_blank" style="opacity:0.7; font-size:0.8rem;">source</a>` : ''}
            </div>`;
    }

    if (data.news && Array.isArray(data.news) && data.news.length > 0) {
        fragmentsFound = true;
        container.innerHTML += `<div style="margin-bottom: 1rem;"><h4 style="color:var(--neon-blue);">📰 News</h4>`;
        data.news.slice(0, 8).forEach(item => {
            const title = item.title || item.headline || 'Untitled';
            const url = item.url || item.link || '#';
            container.innerHTML += `
                <div style="margin-bottom:0.5rem;">
                    <a href="${url}" target="_blank" style="opacity:0.9;">${title}</a>
                </div>`;
        });
        container.innerHTML += `</div>`;
    }

    if (data.dictionary && data.dictionary.length > 0) {
        fragmentsFound = true;
        container.innerHTML += `<div style="margin-bottom: 1rem;"><h4 style="color:var(--neon-blue);">📖 Dictionary</h4>`;
        data.dictionary.slice(0, 5).forEach(entry => {
            container.innerHTML += `<p style="opacity:0.85; margin-bottom:0.4rem;">${entry}</p>`;
        });
        container.innerHTML += `</div>`;
    }

    if (data.books && data.books.length > 0) {
        fragmentsFound = true;
        container.innerHTML += `<div><h4 style="color:var(--neon-blue);">📚 Books</h4>`;
        data.books.slice(0, 5).forEach(b => {
            container.innerHTML += `<p style="opacity:0.85; margin-bottom:0.4rem;">${b.title || b}</p>`;
        });
        container.innerHTML += `</div>`;
    }

    if (!fragmentsFound) {
        container.innerHTML = '<p style="opacity:0.6;">No external fragments matched this query.</p>';
    }
}

document.getElementById('btnLogout').addEventListener('click', logout);

document.getElementById('btnSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').style.display = 'flex';
    if (currentUser) {
        if (document.getElementById('settingsLanguage')) {
            document.getElementById('settingsLanguage').value = currentUser.language || 'en';
        }
        if (document.getElementById('settingsTemperament')) {
            document.getElementById('settingsTemperament').value = currentUser.temperament || 'sanguine';
        }
    }
});

document.getElementById('btnCloseSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').style.display = 'none';
});

document.getElementById('btnSaveSettings').addEventListener('click', async () => {
    const language = document.getElementById('settingsLanguage').value;
    const temperament = document.getElementById('settingsTemperament').value;
    if (currentUser) {
        currentUser.language = language;
        currentUser.temperament = temperament;
        localStorage.setItem('coMpaNeoN_user', JSON.stringify(currentUser));
    }
    document.getElementById('settingsModal').style.display = 'none';
    alert('Local system preferences applied.');
});

document.getElementById('btnCloseResearch').addEventListener('click', () => {
    document.getElementById('researchPanel').style.display = 'none';
});

// Setup bottom application navigation switches
document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', (e) => {
        e.preventDefault();
        document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
        link.classList.add('active');
        const action = link.dataset.action;
        if (action === 'research') {
            openResearch();
        } else if (action === 'workspace') {
            loadWorkspaces();
        } else if (action === 'train') {
        openTrainingModal();
    }
    });
});

// ========== Training Modal ==========
async function openTrainingModal() {
    const modal = document.getElementById('trainingModal');
    const status = document.getElementById('trainingStatusText');
    if (!modal) return;
    modal.style.display = 'flex';
    status.textContent = 'Checking runtime readiness…';
    document.getElementById('trainingResult').innerHTML = '';
    try {
        const s = await api('/train/status');
        if (s.torch_available) {
            status.innerHTML = '✅ Runtime ready. Torch is installed.';
            document.getElementById('btnStartTraining').disabled = false;
        } else {
            status.innerHTML = '⚠️ Torch is not installed on this runtime. Training will fail until it is.';
            document.getElementById('btnStartTraining').disabled = true;
        }
    } catch (e) {
        status.textContent = `Status check failed: ${e.message}`;
        document.getElementById('btnStartTraining').disabled = true;
    }
}

async function startTraining() {
    const epochs = parseInt(document.getElementById('trainEpochs').value, 10) || 1;
    const batch_size = parseInt(document.getElementById('trainBatch').value, 10) || 8;
    const max_texts = parseInt(document.getElementById('trainMaxTexts').value, 10) || 500;
    const result = document.getElementById('trainingResult');
    const btn = document.getElementById('btnStartTraining');
    btn.disabled = true;
    result.innerHTML = 'Queuing run…';
    try {
        const data = await api('/train', 'POST', {
            epochs, batch_size, max_texts, label: 'manual-ui',
        });
        result.innerHTML = `<pre style="white-space:pre-wrap;">${JSON.stringify(data, null, 2)}</pre>`;
    } catch (e) {
        result.innerHTML = `<span style="color:#ef4444;">Training error: ${e.message}</span>`;
    } finally {
        btn.disabled = false;
    }
}

document.getElementById('btnCloseTraining')?.addEventListener('click', () => {
    document.getElementById('trainingModal').style.display = 'none';
});
document.getElementById('btnStartTraining')?.addEventListener('click', startTraining);

// ========== Initialization Engine Spark ==========
if (authToken) {
    try {
        currentUser = JSON.parse(localStorage.getItem('coMpaNeoN_user') || '{}');
        showScreen('mainScreen');
        loadWorkspaces();
    } catch (_) {
        logout();
    }
} else {
    showScreen('authScreen');
    try { showAuthView('authLanding'); } catch (_) {}
}

// Bind auth navigation + submit buttons
try {
    bindAuthNav();
    bindAuthButtons();
    showAuthView('authLanding');
} catch (_) {}


// ========== Particle Bubble Canvas ==========

function initBubbleCanvas() {
    // ACCD-PARTICLE-NETWORK
    var canvas = document.getElementById("bubbleCanvas");
    if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.id = "bubbleCanvas";
        document.body.prepend(canvas);
    }
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var W, H, nodes = [], mouse = { x: null, y: null };
    function resize() {
        W = canvas.width = window.innerWidth;
        H = canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener("resize", resize);
    var N = Math.min(55, Math.floor((W * H) / 28000));
    for (var i = 0; i < N; i++) {
        nodes.push({
            x: Math.random() * W,
            y: Math.random() * H,
            vx: (Math.random() - 0.5) * 0.45,
            vy: (Math.random() - 0.5) * 0.45,
            r: 1.2 + Math.random() * 1.8,
        });
    }
    function frame() {
        ctx.clearRect(0, 0, W, H);
        for (var i = 0; i < nodes.length; i++) {
            var a = nodes[i];
            a.x += a.vx; a.y += a.vy;
            if (a.x < 0 || a.x > W) a.vx *= -1;
            if (a.y < 0 || a.y > H) a.vy *= -1;
            for (var j = i + 1; j < nodes.length; j++) {
                var b = nodes[j];
                var dx = a.x - b.x, dy = a.y - b.y;
                var d2 = dx * dx + dy * dy;
                if (d2 < 140 * 140) {
                    var alpha = 1 - Math.sqrt(d2) / 140;
                    ctx.strokeStyle = "rgba(165,243,252," + (alpha * 0.35).toFixed(3) + ")";
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(a.x, a.y);
                    ctx.lineTo(b.x, b.y);
                    ctx.stroke();
                }
            }
            ctx.beginPath();
            ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(134,239,172,0.55)";
            ctx.fill();
        }
        requestAnimationFrame(frame);
    }
    frame();
}


// boot the canvas once
try { initBubbleCanvas(); } catch (_) {}


// ============================================================================
// ROOMS (workspace CRUD + room chat)
// ============================================================================

let roomList = [];
let currentRoomId = null;
let currentUserRole = 'owner';
let isAdmin = false;
let hasOrg = false;
let activeOrgId = null;
let dmPartner = null;

async function loadMe() {
    try {
        const me = await api('/auth/me');
        currentUserRole = me.primary_role || 'owner';
        isAdmin = !!me.is_admin;
        hasOrg = !!me.has_org;
        try { if (typeof accdApplyAccountTheme === 'function') accdApplyAccountTheme(me); } catch (_t) {}
        currentUser = Object.assign({}, currentUser || {}, me.user, {
            role: currentUserRole,
            orgs: me.orgs || [],
        });
        // ORG-ROOM-CREATE
        const activeOrgs = (me.orgs || []).filter(o => o.credential_active);
        activeOrgId = activeOrgs.length ? activeOrgs[0].org_id : null;
        localStorage.setItem('coMpaNeoN_user', JSON.stringify(currentUser));
    } catch (e) {
        console.warn('loadMe failed:', e.message);
    }
}

async function loadRooms() {
    try {
        roomList = await api('/rooms');
    } catch (e) {
        console.warn('loadRooms failed:', e.message);
        roomList = [];
    }
    renderRoomBar();
    // ACCD-NO-AUTO-ROOM — stay on home until user picks a workspace
    // if (!currentRoomId && roomList.length > 0) {
    //     await openRoom(roomList[0].id);
    // }
}

function renderRoomBar() {
    // # SIDEBAR-V2
    const bar = document.getElementById('roomList');
    if (!bar) return;

    const groups = [
        { key: 'personal_brainstorm', label: 'Personal',     icon: 'fa-brain',         required: true  },
        { key: 'group',               label: 'Groups',        icon: 'fa-users',         required: true  },
        { key: 'meeting',             label: 'Meetings',      icon: 'fa-handshake',     required: false },
        { key: 'team',                label: 'Teams',         icon: 'fa-people-group',  required: false },
        { key: 'department',          label: 'Departments',   icon: 'fa-building',      required: false },
        { key: 'organization',        label: 'Organization',  icon: 'fa-sitemap',       required: false },
    ];

    // bucket rooms by type
    const buckets = {};
    groups.forEach(g => buckets[g.key] = []);
    roomList.forEach(r => {
        if (!buckets[r.workspace_type]) buckets[r.workspace_type] = [];
        buckets[r.workspace_type].push(r);
    });

    // collapse state from localStorage
    let collapse = {};
    try { collapse = JSON.parse(localStorage.getItem('acd_room_collapse') || '{}'); } catch (_) {}

    bar.innerHTML = groups.map(g => {
        const items = buckets[g.key] || [];
        if (!g.required && items.length === 0 && !hasOrg) return '';
        const collapsed = collapse[g.key] === true;
        const arrow = collapsed ? '\u25B8' : '\u25BE';
        const itemsHtml = items.length
            ? items.map(r => `
                <button class="side-item${r.id === currentRoomId ? ' active' : ''}" data-room="${r.id}">
                    <span class="side-item-name">${escapeHtml(r.project_name || 'Untitled')}</span>
                    ${r.member_count > 1 ? `<span class="side-item-badge">${r.member_count}</span>` : ''}
                </button>
            `).join('')
            : `<div class="side-empty">No ${g.label.toLowerCase()} yet</div>`;
        return `
            <div class="side-section">
                <div class="side-header" data-toggle="${g.key}">
                    <span class="side-arrow">${arrow}</span>
                    <i class="fa-solid ${g.icon}"></i>
                    <span class="side-label">${g.label}</span>
                    <span class="side-count">${items.length}</span>
                    <span class="side-add" data-new="${g.key}" title="New ${g.label}">
                        <i class="fa-solid fa-plus"></i>
                    </span>
                </div>
                <div class="side-items${collapsed ? ' hidden' : ''}">
                    ${itemsHtml}
                </div>
            </div>`;
    }).join('');

    // wire section toggles
    bar.querySelectorAll('[data-toggle]').forEach(el => {
        el.addEventListener('click', (e) => {
            if (e.target.closest('[data-new]')) return;
            const key = el.dataset.toggle;
            collapse[key] = !collapse[key];
            localStorage.setItem('acd_room_collapse', JSON.stringify(collapse));
            renderRoomBar();
        });
    });

    // wire + buttons
    bar.querySelectorAll('[data-new]').forEach(el => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            openNewRoomModalFor(el.dataset.new);
        });
    });

    // wire item clicks
    bar.querySelectorAll('.side-item').forEach(el => {
        el.addEventListener('click', () => {
            openRoom(el.dataset.room);
            closeSidebar();
        });
    });
}

function openSidebar() {
    const s = document.getElementById('sidebar');
    const b = document.getElementById('sidebarBackdrop');
    if (s) s.classList.add('open');
    if (b) b.classList.add('open');
}

function closeSidebar() {
    const s = document.getElementById('sidebar');
    const b = document.getElementById('sidebarBackdrop');
    if (s) s.classList.remove('open');
    if (b) b.classList.remove('open');
}

function openNewRoomModalFor(type) {
    const sel = document.getElementById('newRoomType');
    if (sel) {
        // map sidebar key to modal option value (they are the same strings)
        sel.value = type;
    }
    openNewRoomModal();
}

function updateActiveTitle() {
    const t = document.getElementById('activeRoomTitle');
    if (!t) return;
    if (!currentRoomId) { t.textContent = 'CoMpaNeoN AI'; return; }
    const room = roomList.find(r => r.id === currentRoomId);
    t.textContent = room ? room.project_name : 'CoMpaNeoN AI';
}

function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

async function openRoom(id) {
    currentRoomId = id;
    renderRoomBar();
    updateActiveTitle();
    updateInviteButtonVisibility();
    const chatBox = document.getElementById('chatBox');
    chatBox.innerHTML = '';
    try {
        const msgs = await api(`/rooms/${id}/messages`);
        if (!msgs.length) {
            appendMessage('ai', 'Workspace ready. Say something to begin.');
        } else {
            msgs.forEach(m => {
                const mine = m.user_id && currentUser && m.user_id === currentUser.id;
                {
                    const r = String(m.role || 'user').toLowerCase();
                    const isAi = (r === 'ai' || r === 'assistant');
                    const uid = m.user_id != null ? String(m.user_id) : '';
                    const me = currentUser && currentUser.id != null ? String(currentUser.id) : '';
                    const mine = !!(uid && me && uid === me);
                    // ACCD-4: never drop human rows
                    /* ACCD-AI-HISTORY-DEC10 */
                    var _role = String(m.role || m.sender_role || '').toLowerCase();
                    isAi = !!(typeof isAi !== 'undefined' && isAi) || _role === 'ai' || _role === 'assistant' || m.is_ai === true;
                    appendMessage(isAi ? 'ai' : 'user', m.content || '');
                }
            });
        }
    } catch (e) {
        appendMessage('ai', `Could not load room: ${e.message}`);
    }
}

async function createRoom() {
    // ORG-ROOM-CREATE
    const type = document.getElementById('newRoomType').value;
    const name = document.getElementById('newRoomName').value.trim();
    if (!name) { alert('Give the workspace a name.'); return; }

    const orgTypes = new Set(['department', 'team', 'meeting', 'organization']);
    const isOrgType = orgTypes.has(type);

    try {
        let room;
        if (isOrgType) {
            if (!activeOrgId) {
                alert('You are not in an organization. Departments / teams / meetings / org rooms are org-only.');
                return;
            }
            room = await api(`/orgs/${activeOrgId}/rooms`, 'POST', {
                workspace_type: type,
                name: name,
            });
        } else {
            // personal_brainstorm / group
            room = await api('/rooms', 'POST', {
                workspace_type: type,
                project_name: name,
            });
        }
        document.getElementById('newRoomModal').style.display = 'none';
        document.getElementById('newRoomName').value = '';
        await loadRooms();
        const rid = (room && (room.id || room.room_id || (room.room && room.room.id))) || null;
        if (!rid) { alert('Could not create workspace: no room id in response'); return; }
        try { await loadRooms(); } catch (eLoad) { console.warn('[ACCD-5] loadRooms', eLoad); }
        try { await openRoom(rid); } catch (eOpen) { console.warn('[ACCD-5] openRoom', eOpen); }
    } catch (e) {
        alert(`Could not create workspace: ${e.message}`);
    }
}

function openNewRoomModal() {
    const modal = document.getElementById('newRoomModal');
    if (!modal) return;
    // ORG-ROOM-CREATE: org-only types are hidden for solo users
    modal.querySelectorAll('option[data-org-only]').forEach(opt => {
        opt.style.display = hasOrg ? '' : 'none';
    });
    modal.style.display = 'flex';
}

// ============================================================================
// DIRECT MESSAGES (peer-to-peer)
// ============================================================================

async function openDMPanel() {
    const panel = document.getElementById('dmPanel');
    if (!panel) return;
    panel.style.display = 'block';
    document.getElementById('dmThread').style.display = 'none';
    document.getElementById('dmList').style.display = 'block';
    await loadDMConversations();
}

async function loadDMConversations() {
    const list = document.getElementById('dmList');
    list.innerHTML = '<p style="opacity:.6;">Loading…</p>';
    try {
        const convos = await api('/api/messages/conversations');
        if (!convos.length) {
            list.innerHTML = '<p style="opacity:.6;">No conversations yet. Send a message by phone number.</p>';
            return;
        }
        list.innerHTML = convos.map(c => `
            <button class="dm-item" data-phone="${escapeHtml(c.phone)}">
                <div class="dm-phone">${escapeHtml(c.phone)}</div>
                <div class="dm-last">${escapeHtml((c.last_message || '').slice(0, 60))}</div>
                ${c.unread ? `<span class="dm-unread">${c.unread}</span>` : ''}
            </button>
        `).join('');
        list.querySelectorAll('.dm-item').forEach(el => {
            el.addEventListener('click', () => openDMThread(el.dataset.phone));
        });
    } catch (e) {
        list.innerHTML = `<p style="color:#f3a9c1;">Could not load conversations: ${escapeHtml(e.message)}</p>`;
    }
}

async function openDMThread(phone) {
    dmPartner = phone;
    document.getElementById('dmList').style.display = 'none';
    document.getElementById('dmThread').style.display = 'block';
    const box = document.getElementById('dmMessages');
    box.innerHTML = '<p style="opacity:.6;">Loading…</p>';
    try {
        const msgs = await api(`/api/messages/with/${encodeURIComponent(phone)}`);
        box.innerHTML = '';
        if (!msgs.length) {
            box.innerHTML = '<p style="opacity:.5;padding:.75rem;">No messages yet.</p>';
        } else {
            msgs.forEach(m => {
                const mine = m.sender_phone === (currentUser && currentUser.phone);
                const d = document.createElement('div');
                d.className = `dm-bubble ${mine ? 'dm-mine' : 'dm-theirs'}`;
                d.textContent = m.content;
                box.appendChild(d);
            });
        }
        box.scrollTop = box.scrollHeight;
    } catch (e) {
        box.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
}

async function sendDM() {
    const input = document.getElementById('dmInput');
    const content = input.value.trim();
    if (!content || !dmPartner) return;
    input.value = '';
    try {
        await api('/api/messages/send', 'POST', {
            recipient_phone: dmPartner,
            content,
        });
        await openDMThread(dmPartner);
    } catch (e) {
        alert(`Could not send: ${e.message}`);
    }
}

// ============================================================================
// ADMIN (pending workers)
// ============================================================================

async function loadAdminPending() {
    if (!isAdmin) return;
    const section = document.getElementById('adminSection');
    const list = document.getElementById('adminPendingList');
    if (!section || !list) return;
    section.style.display = 'block';
    list.innerHTML = '<p style="opacity:.6;">Loading…</p>';
    try {
        const pending = await api('/admin/pending');
        if (!pending.length) {
            list.innerHTML = '<p style="opacity:.5;">No pending signups.</p>';
            return;
        }
        list.innerHTML = pending.map(p => `
            <div class="admin-row">
                <div>
                    <strong>${escapeHtml(p.full_name || '')}</strong>
                    <div style="opacity:.6;font-size:.78rem;">${escapeHtml(p.phone || '')} · ${escapeHtml(p.department || '')}</div>
                </div>
                <div class="admin-actions">
                    <button class="mini-btn ok" data-approve="${p.membership_id}">
                        <i class="fa-solid fa-check"></i>
                    </button>
                    <button class="mini-btn err" data-reject="${p.membership_id}">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>
        `).join('');
        list.querySelectorAll('[data-approve]').forEach(el => {
            el.addEventListener('click', () => adminApprove(el.dataset.approve));
        });
        list.querySelectorAll('[data-reject]').forEach(el => {
            el.addEventListener('click', () => adminReject(el.dataset.reject));
        });
    } catch (e) {
        list.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
}

async function adminApprove(id) {
    try {
        await api(`/admin/approve/${id}`, 'POST');
        await loadAdminPending();
    } catch (e) { alert(`Approve failed: ${e.message}`); }
}

async function adminReject(id) {
    if (!confirm('Reject this signup?')) return;
    try {
        await api(`/admin/reject/${id}`, 'POST');
        await loadAdminPending();
    } catch (e) { alert(`Reject failed: ${e.message}`); }
}

// ============================================================================
// BOOT WIRING (added to existing init via listeners below)
// ============================================================================

function wireRoomUI() {
    const btnNew = document.getElementById('btnNewRoom');
    if (btnNew) btnNew.addEventListener('click', openNewRoomModal);
    const btnCreate = document.getElementById('btnCreateRoom');
    if (btnCreate) btnCreate.addEventListener('click', createRoom);
    const btnCloseNew = document.getElementById('btnCloseNewRoom');
    if (btnCloseNew) btnCloseNew.addEventListener('click', () => {
        document.getElementById('newRoomModal').style.display = 'none';
    });
    const btnCloseDM = document.getElementById('btnCloseDM');
    if (btnCloseDM) btnCloseDM.addEventListener('click', () => {
        document.getElementById('dmPanel').style.display = 'none';
    });
    const btnDmBack = document.getElementById('btnDmBack');
    if (btnDmBack) btnDmBack.addEventListener('click', () => {
        document.getElementById('dmThread').style.display = 'none';
        document.getElementById('dmList').style.display = 'block';
        loadDMConversations();
    });
    const btnSendDM = document.getElementById('btnSendDM');
    if (btnSendDM) btnSendDM.addEventListener('click', sendDM);
    const dmInput = document.getElementById('dmInput');
    if (dmInput) dmInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') sendDM();
    });
    // hook the bottom nav "messages" icon
    document.querySelectorAll('.nav-link').forEach(link => {
        if (link.dataset.action === 'messages') {
            link.addEventListener('click', openDMPanel);
        }
    });
    // hook settings open → admin section
    const btnSettings = document.getElementById('btnSettings');
    if (btnSettings) {
        btnSettings.addEventListener('click', () => {
            if (isAdmin) loadAdminPending();
        });
    }
}

try { wireRoomUI(); } catch (_) {}

// Override sendMessage so room input posts to the room chat endpoint.
async function sendMessage(text, isFirst=false) {
    if (!text.trim()) return;
    if (!isFirst) appendMessage('user', text);
    try {
        let data;
        if (currentRoomId) {
            data = await api(`/rooms/${currentRoomId}/messages`, 'POST', { content: text });
        } else {
            // no active room — fall back to a personal brainstorm
            const room = await api('/rooms', 'POST', {
                workspace_type: 'personal_brainstorm',
                project_name: text.slice(0, 60) || 'Quick chat',
            });
            currentRoomId = room.id;
            await loadRooms();
            data = await api(`/rooms/${currentRoomId}/messages`, 'POST', { content: text });
        }
        // AI-DEDUP-V2: mark ai_msg_id rendered so WS echo is skipped
        if (data && data.ai_msg_id) _renderedIds.add(data.ai_msg_id);
        if (data && data.frames && data.frames.length > 0) {
            appendFrameMessage('ai', data.frames, []);
        } else if (data && data.content) {
            appendMessage('ai', data.content);
        }
    } catch (e) {
        appendMessage('ai', `System Matrix Sync Failure: ${e.message}`);
    }
}

// Make sure login/signup boot the room pipeline.
const _origHandleAuthSuccess = handleAuthSuccess;
handleAuthSuccess = async function(data) {
    _origHandleAuthSuccess(data);
    try {
        await loadMe();
        await loadRooms();
    } catch (_) {}
};


// ============================================================================
// WORKER CREDENTIAL (admin)
// ============================================================================

async function loadOrgCredential() {
    const box = document.getElementById('adminCredential');
    if (!box) return;
    box.style.display = 'block';
    const code = document.getElementById('credValue');
    code.textContent = 'Loading…';
    try {
        const data = await api('/admin/credential');
        code.textContent = data.worker_credential || '—';
        const when = document.getElementById('credRotatedAt');
        if (when && data.rotated_at) {
            when.textContent = `last rotated ${new Date(data.rotated_at).toLocaleString()}`;
        }
    } catch (e) {
        code.textContent = `error: ${e.message}`;
    }
}

async function rotateOrgCredential() {
    if (!confirm('Rotate the worker credential? The old code will stop working immediately.')) return;
    const code = document.getElementById('credValue');
    code.textContent = 'Rotating…';
    try {
        const data = await api('/admin/credential/rotate', 'POST');
        code.textContent = data.worker_credential || '—';
        const when = document.getElementById('credRotatedAt');
        if (when && data.rotated_at) {
            when.textContent = `last rotated ${new Date(data.rotated_at).toLocaleString()}`;
        }
        alert('Credential rotated. Share the new code with your workers.');
    } catch (e) {
        code.textContent = `error: ${e.message}`;
        alert(`Rotate failed: ${e.message}`);
    }
}

async function copyOrgCredential() {
    const code = document.getElementById('credValue');
    if (!code || !code.textContent) return;
    try {
        await navigator.clipboard.writeText(code.textContent);
        const btn = document.getElementById('btnCopyCred');
        if (btn) {
            const original = btn.innerHTML;
            btn.innerHTML = '<i class="fa-solid fa-check"></i>';
            setTimeout(() => { btn.innerHTML = original; }, 1400);
        }
    } catch (_) {
        alert('Copy failed — select the text manually.');
    }
}

// extend the settings-open hook to load the credential for admins
(function() {
    const btnSettings = document.getElementById('btnSettings');
    if (!btnSettings) return;
    btnSettings.addEventListener('click', () => {
        if (!isAdmin) return;
        // only CEO / c_suite / HR can view credential; backend enforces anyway
        const role = (currentUser && currentUser.role) || currentUserRole;
        if (role === 'ceo' || role === 'c_suite' || role === 'hr') {
            loadOrgCredential();
        }
        const btnRotate = document.getElementById('btnRotateCred');
        if (btnRotate) btnRotate.addEventListener('click', rotateOrgCredential);
        const btnCopy = document.getElementById('btnCopyCred');
        if (btnCopy) btnCopy.addEventListener('click', copyOrgCredential);
    });
})();


// ============================================================================
// SEND BINDING (btnSend + Enter)
// ============================================================================

(function bindSendButton() {
    // # SEND-BIND
    const btn = document.getElementById('btnSend');
    const input = document.getElementById('promptInput');
    if (!btn) {
        console.warn('[acd] btnSend not found — messages cannot be sent');
        return;
    }
    btn.addEventListener('click', () => {
        // ACCD: while recording, main Send posts the voice note
        if (typeof _mediaRecorder !== 'undefined' && _mediaRecorder) {
            stopVoiceRecording(true);
            return;
        }
        const v = (input && input.value) || '';
        if (!v.trim()) return;
        if (input) input.value = '';
        sendMessage(v);
    });
    if (input) {
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                btn.click();
            }
        });
    }
    console.log('[acd] send button wired');
})();


// ============================================================================
// SIDEBAR WIRING
// ============================================================================

(function wireSidebar() {
    const openBtn = document.getElementById('btnSidebar');
    const closeBtn = document.getElementById('btnCloseSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (openBtn) openBtn.addEventListener('click', openSidebar);
    if (closeBtn) closeBtn.addEventListener('click', closeSidebar);
    if (backdrop) backdrop.addEventListener('click', closeSidebar);
})();


// ============================================================================
// INVITE MEMBER
// ============================================================================


async function sendInvite() {
    const room = roomList.find(r => r.id === currentRoomId);
    if (!room) return;
    const phone = document.getElementById('invitePhone').value.trim();
    const out = document.getElementById('inviteResult');
    if (!phone) { out.textContent = 'Enter a phone number.'; return; }
    out.textContent = 'Looking up…';
    try {
        const data = await api(`/rooms/${currentRoomId}/members`, 'POST', { phone });
        if (data.already_member) {
            out.innerHTML = '<span style="color:var(--aqua-bright);">Already a member.</span>';
        } else {
            out.innerHTML = `<span style="color:#86efac;">Added ${escapeHtml(data.invited || phone)}.</span>`;
        }
    } catch (e) {
        out.innerHTML = `<span style="color:#f3a9c1;">${escapeHtml(e.message)}</span>`;
    }
}

function updateInviteButtonVisibility() {
    const btn = document.getElementById('btnInvite');
    if (!btn) return;
    const room = roomList.find(r => r.id === currentRoomId);
    const isPrivate = !room || room.workspace_type === 'personal_brainstorm';
    btn.style.display = isPrivate ? 'none' : '';
}

// hook invite button + modal close + Enter in phone field
(function wireInvite() {
    const btn = document.getElementById('btnInvite');
    if (btn) btn.addEventListener('click', openInviteModal);
    const send = document.getElementById('btnSendInvite');
    if (send) send.addEventListener('click', sendInvite);
    const close = document.getElementById('btnCloseInvite');
    if (close) close.addEventListener('click', () => {
        document.getElementById('inviteModal').style.display = 'none';
    });
    const input = document.getElementById('invitePhone');
    if (input) input.addEventListener('keydown', e => {
        if (e.key === 'Enter') sendInvite();
    });
})();


// ============================================================================
// PROFILE
// ============================================================================

async function openProfile() {
    const modal = document.getElementById('profileModal');
    const body = document.getElementById('profileBody');
    if (!modal || !body) return;
    modal.style.display = 'flex';
    body.innerHTML = '<p style="opacity:.6;">Loading…</p>';
    try {
        const p = await api('/auth/profile');
        // PROFILE-ORG-BRAIN
        const orgs = (p.orgs || []).map(o => {
            const status = o.brain_status || (o.ai_uid ? 'active' : 'pending');
            const brainLine = status === 'active'
                ? `<div class="profile-org-meta" style="opacity:.6; word-break:break-all;">
                       <span class="k" style="font-size:0.68rem; text-transform:uppercase; letter-spacing:0.05em; opacity:.6;">Org brain UID</span>
                       <div style="font-family:var(--font-mono); font-size:0.78rem; margin-top:0.15rem;">${escapeHtml(o.ai_uid || '—')}</div>
                   </div>`
                : `<div class="profile-org-meta" style="opacity:.55; font-style:italic;">
                       Org brain UID: not yet generated — create it in the dashboard
                   </div>`;
            return `
                <div class="profile-org">
                    <div class="profile-org-name">${escapeHtml(o.org_name || '')}</div>
                    <div class="profile-org-meta">${escapeHtml(o.role || '')}${o.department ? ' · ' + escapeHtml(o.department) : ''}${o.title ? ' · ' + escapeHtml(o.title) : ''}</div>
                    <div class="profile-org-meta" style="opacity:.55;">${o.credential_active ? 'member active' : 'membership pending'}</div>
                    ${brainLine}
                </div>`;
        }).join('') || '<p style="opacity:.5; font-size:0.8rem;">No organization memberships</p>';

        body.innerHTML = `
            <div class="profile-header">
                <div class="profile-avatar"><i class="fa-solid fa-user-circle"></i></div>
                <div>
                    <div class="profile-name">${escapeHtml(p.full_name || '')}</div>
                    <div class="profile-phone">${escapeHtml(p.phone || '')}</div>
                </div>
            </div>
            <div class="profile-grid">
                <div class="profile-kv"><span class="k">Country</span><span class="v">${escapeHtml(p.country || '')}</span></div>
                <div class="profile-kv"><span class="k">Language</span><span class="v">${escapeHtml(p.language || '')}</span></div>
                <div class="profile-kv"><span class="k">Temperament</span><span class="v">${escapeHtml(p.temperament || '')}</span></div>
                <div class="profile-kv"><span class="k">Account type</span><span class="v">${escapeHtml(p.account_type || 'regular')}</span></div>
                <div class="profile-kv"><span class="k">Start row</span><span class="v">${escapeHtml(String(p.start_row ?? '—'))}</span></div>
                <div class="profile-kv"><span class="k">Start col</span><span class="v">${escapeHtml(String(p.start_col ?? '—'))}</span></div>
                <div class="profile-kv"><span class="k">Personal brain UID</span><span class="v">${escapeHtml(p.personal_ai_uid || '—')}</span></div>
                <div class="profile-kv"><span class="k">Joined</span><span class="v">${p.created_at ? new Date(p.created_at).toLocaleString() : '—'}</span></div>
            </div>
            <h4 style="margin-top:1rem;"><i class="fa-solid fa-sitemap"></i> Organizations</h4>
            <div style="margin-top:0.5rem;">${orgs}</div>
        `;
    } catch (e) {
        body.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
}

// ============================================================================
// DOCUMENTS SPACE
// ============================================================================

async function openDocuments() {
    hideAllPanels();
    const panel = document.getElementById('docsPanel');
    if (!panel) return;
    panel.style.display = 'block';
    const box = document.getElementById('docsResults');
    box.innerHTML = '<p style="opacity:.6;">Loading artifacts…</p>';
    try {
        const data = await api('/documents');
        if (!data || !data.items || !data.items.length) {
            box.innerHTML = `
                <p style="opacity:.55; padding:1rem 0;">
                    No documents yet. Generated PDFs, ZIPs, summaries, and
                    iterations will appear here as your work produces them.
                </p>`;
            return;
        }
        const iconFor = {
            summary:   'fa-file-lines',
            pdf:       'fa-file-pdf',
            archive:   'fa-file-zipper',
            table:     'fa-table',
            image:     'fa-image',
            diagram:   'fa-diagram-project',
            repo:      'fa-code-branch',
            iteration: 'fa-brain',
            note:      'fa-note-sticky',
        };
        box.innerHTML = data.items.map((it, idx) => `
            <div class="doc-item" data-doc-idx="${idx}" style="cursor:pointer;">
                <div class="doc-icon"><i class="fa-solid ${iconFor[it.kind] || 'fa-file'}"></i></div>
                <div class="doc-body">
                    <div class="doc-name">${escapeHtml(it.name || 'untitled')}</div>
                    <div class="doc-meta">
                        <span class="doc-kind">${escapeHtml(it.kind)}</span>
                        ${it.size ? `<span>${Math.round(it.size / 1024)} KB</span>` : ''}
                        <span>${it.created_at ? new Date(it.created_at).toLocaleDateString() : ''}</span>
                    </div>
                </div>
            </div>
        `).join('');
        box.querySelectorAll('.doc-item[data-doc-idx]').forEach(el => {
            el.addEventListener('click', () => {
                const it = data.items[Number(el.dataset.docIdx)];
                if (!it) return;
                const href = it.url || it.download_url || (it.id ? `/uploads/${encodeURIComponent(it.id)}` : '');
                if (href) { window.open(href, '_blank'); return; }
                if (it.name && typeof window.acdOpenDBase === 'function') {
                    window.acdOpenDBase();
                }
            });
        });
    } catch (e) {
        box.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
}

// ============================================================================
// SCREEN ISOLATION
// ============================================================================

function hideAllPanels() {
    const ids = ['researchPanel', 'dmPanel', 'docsPanel'];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });
}

function showHome() {
    hideAllPanels();
}

// ============================================================================
// WIRING
// ============================================================================

(function wireProfileAndDocs() {
    const btnProfile = document.getElementById('btnProfile');
    if (btnProfile) btnProfile.addEventListener('click', openProfile);
    const btnCloseProfile = document.getElementById('btnCloseProfile');
    if (btnCloseProfile) btnCloseProfile.addEventListener('click', () => {
        document.getElementById('profileModal').style.display = 'none';
    });
    const btnCloseDocs = document.getElementById('btnCloseDocs');
    if (btnCloseDocs) btnCloseDocs.addEventListener('click', () => {
        document.getElementById('docsPanel').style.display = 'none';
    });

    // Rebind nav so each action isolates the panel
    document.querySelectorAll('.nav-link, .header-nav .nav-link').forEach(link => {
        // remove existing listener is hard; add a capturing one first that
        // wins by stopping propagation on the previous handler is impossible
        // without refactoring. Instead, we add a second listener that runs
        // after and enforces the correct panel state.
        link.addEventListener('click', () => {
            const action = link.dataset.action;
            if (action === 'home') {
                showHome();
            } else if (action === 'research') {
                hideAllPanels();
            } else if (action === 'workspace') {
                // workspace nav now opens the documents space
                setTimeout(openDocuments, 0);
            } else if (action === 'messages') {
                hideAllPanels();
            } else if (action === 'train') {
                hideAllPanels();
            }
        });
    });
})();


// ============================================================================
// INPUT + CHIP VISIBILITY
// ============================================================================



// ============================================================================
// DM: start conversation from phone
// ============================================================================

function dmNormalizePhone() {
    const cc = document.getElementById('dmCountryCode').value;
    let raw = (document.getElementById('dmNewPhone').value || '').replace(/\D/g, '');
    if (!raw) return '';
    if (raw.startsWith('0')) raw = raw.slice(1);
    return `+${cc}${raw}`;
}

async function dmStartConversation() {
    const phone = dmNormalizePhone();
    if (!phone || phone.length < 8) {
        alert('Enter a valid phone number.');
        return;
    }
    // Verify the user exists by trying to open the thread
    document.getElementById('dmThread').style.display = 'block';
    document.getElementById('dmList').style.display = 'none';
    document.getElementById('dmNewPhone').value = '';
    dmPartner = phone;
    await openDMThread(phone);
}

// ============================================================================
// INLINE INVITE CHIP
// ============================================================================

function wireRoomChips() {
    const inv = document.getElementById('chipInvite');
    if (inv) inv.addEventListener('click', openInviteModal);
    const mem = document.getElementById('chipMembers');
    if (mem) mem.addEventListener('click', listRoomMembers);
}

async function listRoomMembers() {
    if (!currentRoomId) return;
    try {
        const members = await api(`/rooms/${currentRoomId}/members`);
        const list = members.map(m => `  • ${m.full_name} (${m.phone}) — ${m.role}`).join('\n');
        alert(`Room members (${members.length}):\n${list || '  none'}`);
    } catch (e) {
        alert(`Could not load members: ${e.message}`);
    }
}

// ============================================================================
// BOOT WIRING
// ============================================================================

(function wireInputAndChips() {
    wireRoomChips();
    const btnDmStart = document.getElementById('btnDmStart');
    if (btnDmStart) btnDmStart.addEventListener('click', dmStartConversation);
    const inp = document.getElementById('dmNewPhone');
    if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') dmStartConversation(); });

    // Ensure the input is hidden on first paint
    updateInputVisibility();
})();

// Hook into openRoom to update visibility

/* ACCD-AUTH: removed rebind of openRoom */


// Hide input when logging out
const _origLogout = logout;
logout = function() {
    currentRoomId = null;
    updateInputVisibility();
    _origLogout();
};

// Reload messages for the current room when tabs return (visibilitychange)
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentRoomId) {
        openRoom(currentRoomId).catch(() => {});
    }
});


// ============================================================================
// NAV UNIFIED (single listener, one panel at a time)
// ============================================================================

function _openPanel(which) {
    // close everything first
    ['researchPanel', 'dmPanel', 'docsPanel'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });
    if (which === 'research') {
        try { openResearch(); } catch (_) {}
    } else if (which === 'dm') {
        const el = document.getElementById('dmPanel');
        if (el) el.style.display = 'block';
        try { loadDMConversations(); } catch (_) {}
    } else if (which === 'docs') {
        try { openDocuments(); } catch (_) {}
    }
    // 'home' → all closed; chat box visible
}

(function bindNavUnified() {
    // # NAV-UNIFIED
    const links = document.querySelectorAll('.header-nav .nav-link, .bottom-nav .nav-link');
    links.forEach(link => {
        // replace by cloning to drop any earlier listeners
        const clone = link.cloneNode(true);
        link.parentNode.replaceChild(clone, link);
    });
    document.querySelectorAll('.header-nav .nav-link, .bottom-nav .nav-link').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
            link.classList.add('active');
            const action = link.dataset.action;
            if (action === 'home')       _openPanel('home');
            else if (action === 'research') _openPanel('research');
            else if (action === 'workspace') _openPanel('docs');
            else if (action === 'messages') _openPanel('dm');
            else if (action === 'train') {
                _openPanel('home');
                try { openTrainingModal(); } catch (_) {}
            }
        });
    });
})();

// ============================================================================
// INPUT VISIBILITY (JS only — no CSS !important)
// ============================================================================

function updateInputVisibility() {
    const inputArea = document.getElementById('inputArea');
    const chips = document.getElementById('roomChips');
    const onMain = document.getElementById('mainScreen')?.classList.contains('active');
    const room = (typeof roomList !== 'undefined' && roomList)
      ? roomList.find(r => r.id === currentRoomId) : null;
    const inRoom = !!(onMain && currentRoomId);

    document.body.classList.toggle('workspace-active', inRoom);
    document.body.classList.toggle('ws-room-active', inRoom);
    document.body.classList.toggle('home-active', !!(onMain && !currentRoomId));

    if (inputArea) {
      if (inRoom && !document.body.classList.contains('codespace-active')) {
        inputArea.removeAttribute('hidden');
      } else {
        inputArea.setAttribute('hidden', '');
      }
    }
    var hub = document.getElementById('homeHub');
    if (hub) {
      hub.style.display = (onMain && !currentRoomId) ? 'flex' : 'none';
    }
    if (chips) {
      if (!inRoom) chips.style.display = 'none';
      else {
        const isPrivate = room && room.workspace_type === 'personal_brainstorm';
        chips.style.display = isPrivate ? 'none' : 'flex';
        const cnt = document.getElementById('chipMemberCount');
        if (cnt && room) cnt.textContent = String(room.member_count || 1);
      }
    }
    ['btnVoiceCall', 'btnVideoCall'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.style.display = inRoom ? '' : 'none';
    });
}

// show/hide based on screen
const _origShowScreen = showScreen;
showScreen = function(id) {
    _origShowScreen(id);
    document.body.classList.toggle('logged-in', id === 'mainScreen');
    setTimeout(updateInputVisibility, 0);
};

// ============================================================================
// LAST ROOM PERSISTENCE
// ============================================================================

function rememberRoom(id) {
    if (!id) return;
    try { localStorage.setItem('acd_last_room', id); } catch (_) {}
}

function forgetRoom() {
    try { localStorage.removeItem('acd_last_room'); } catch (_) {}
}

function recallRoom() {
    try { return localStorage.getItem('acd_last_room'); } catch (_) { return null; }
}

// wrap openRoom to remember

/* ACCD-AUTH: removed rebind of openRoom */


// wrap loadRooms to restore last room after list arrives
const _origLoadRooms = loadRooms;
loadRooms = async function() {
    await _origLoadRooms();
    // if a room was remembered and still exists, open it
    const last = recallRoom();
    if (last && roomList.find(r => r.id === last) && last !== currentRoomId) {
        await openRoom(last);
        return;
    }
    // else if no active room, open the first
    // ACCD-NO-AUTO-ROOM

    updateInputVisibility();
};

// wrap logout to forget
const _origLogoutPersist = logout;
logout = function() {
    forgetRoom();
    currentRoomId = null;
    updateInputVisibility();
    _origLogoutPersist();
};

// ============================================================================
// DM: hide compose when in thread, show when in list
// ============================================================================

const _origOpenDMThread = openDMThread;
openDMThread = async function(phone) {
    const compose = document.querySelector('.dm-compose');
    if (compose) compose.style.display = 'none';
    await _origOpenDMThread(phone);
};

const _origLoadDMConversations = loadDMConversations;
loadDMConversations = async function() {
    const compose = document.querySelector('.dm-compose');
    if (compose) compose.style.display = '';
    await _origLoadDMConversations();
};

// ============================================================================
// BOOT: ensure no input on auth, main screen state applied
// ============================================================================

(function bootVisibility() {
    document.body.classList.remove('logged-in');
    setTimeout(updateInputVisibility, 0);
})();


// ============================================================================
// ORG DASHBOARD SCREEN
// ============================================================================

let orgActiveTab = 'pending';

async function openOrgScreen() {
    showScreen('orgScreen');
    // refresh identity so we know the role
    try { await loadMe(); } catch (_) {}
    document.getElementById('orgScreenTitle').textContent = 'Organization';
    await renderOrgTab(orgActiveTab);
}

async function renderOrgTab(tab) {
    orgActiveTab = tab;
    document.querySelectorAll('.org-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.otab === tab);
    });
    const body = document.getElementById('orgBody');
    body.innerHTML = '<p style="opacity:.6; padding:1rem;">Loading…</p>';
    try {
        if (tab === 'pending')      return renderOrgPending(body);
        if (tab === 'members')      return renderOrgMembers(body);
        if (tab === 'credential')   return renderOrgCredential(body);
        if (tab === 'details')      return renderOrgDetails(body);
        if (tab === 'departments')  return renderOrgDepartments(body);
        if (tab === 'boards')       return renderOrgBoards(body);
    } catch (e) {
        body.innerHTML = `<p style="color:#f3a9c1; padding:1rem;">${escapeHtml(e.message)}</p>`;
    }
}

async function renderOrgPending(body) {
    const pending = await api('/admin/pending');
    if (!pending.length) {
        body.innerHTML = '<p class="org-empty">No pending signups.</p>';
        return;
    }
    body.innerHTML = pending.map(p => `
        <div class="org-row">
            <div>
                <div class="org-row-title">${escapeHtml(p.full_name || '')}</div>
                <div class="org-row-sub">${escapeHtml(p.phone || '')} · ${escapeHtml(p.department || '—')}</div>
            </div>
            <div class="org-actions">
                <button class="mini-btn ok" data-approve="${p.membership_id}"><i class="fa-solid fa-check"></i></button>
                <button class="mini-btn err" data-reject="${p.membership_id}"><i class="fa-solid fa-xmark"></i></button>
            </div>
        </div>
    `).join('');
    body.querySelectorAll('[data-approve]').forEach(el => el.addEventListener('click', async () => {
        try { await api(`/admin/approve/${el.dataset.approve}`, 'POST'); renderOrgTab('pending'); }
        catch (e) { alert(e.message); }
    }));
    body.querySelectorAll('[data-reject]').forEach(el => el.addEventListener('click', async () => {
        if (!confirm('Reject this signup?')) return;
        try { await api(`/admin/reject/${el.dataset.reject}`, 'POST'); renderOrgTab('pending'); }
        catch (e) { alert(e.message); }
    }));
}

async function renderOrgMembers(body) {
    const members = await api('/admin/members');
    if (!members.length) {
        body.innerHTML = '<p class="org-empty">No active members yet.</p>';
        return;
    }
    body.innerHTML = members.map(m => `
        <div class="org-row">
            <div>
                <div class="org-row-title">${escapeHtml(m.full_name || '')}</div>
                <div class="org-row-sub">${escapeHtml(m.phone || '')} · ${escapeHtml(m.department || '—')} · ${escapeHtml(m.role || '')}</div>
            </div>
            <div class="org-actions">
                <select class="role-select" data-mid="${m.membership_id}">
                    ${['ceo','c_suite','hr','dept_head','manager','member','reviewer','viewer']
                        .map(r => `<option value="${r}" ${r === m.role ? 'selected' : ''}>${r}</option>`).join('')}
                </select>
            </div>
        </div>
    `).join('');
    body.querySelectorAll('.role-select').forEach(sel => sel.addEventListener('change', async () => {
        try {
            await api('/admin/role', 'POST', { membership_id: sel.dataset.mid, new_role: sel.value });
            sel.style.borderColor = 'var(--aqua)';
            setTimeout(() => { sel.style.borderColor = ''; }, 800);
        } catch (e) { alert(e.message); }
    }));
}

async function renderOrgCredential(body) {
    // # ORG-CRED-GEN
    const data = await api('/admin/credential');
    if (data.needs_generation) {
        body.innerHTML = `
            <p style="font-size:0.85rem; opacity:0.72; padding:0.5rem 0 0.75rem;">
                No worker credential has been created yet. Generate one to
                become the Org brain UID uID and give your workers an entry point.
            </p>
            <button id="btnGenerateOrgCred" class="primary-btn">
                <i class="fa-solid fa-key"></i> Generate worker credential
            </button>
            <div id="orgCredMsg" style="font-size:0.8rem; margin-top:0.5rem;"></div>
        `;
        document.getElementById('btnGenerateOrgCred').addEventListener('click', async () => {
            const msg = document.getElementById('orgCredMsg');
            msg.textContent = 'Generating…';
            try {
                await api('/admin/credential/generate', 'POST');
                renderOrgTab('credential');
            } catch (e) {
                msg.innerHTML = `<span style="color:#f3a9c1;">${escapeHtml(e.message)}</span>`;
            }
        });
        return;
    }

    body.innerHTML = `
        <p style="font-size:0.82rem; opacity:0.72; padding:0.5rem 0 0.75rem;">
            Share this one credential with every worker joining your org.
            Rotating invalidates the old one.
        </p>
        <div class="cred-box">
            <code id="orgCredValue">${escapeHtml(data.worker_credential || '—')}</code>
            <button id="btnCopyOrgCred" class="mini-btn" title="Copy"><i class="fa-solid fa-copy"></i></button>
        </div>
        <button id="btnRotateOrgCred" class="primary-btn secondary-btn" style="margin-top:0.75rem; font-size:0.85rem;">
            <i class="fa-solid fa-arrows-rotate"></i> Rotate credential
        </button>
        <div style="font-size:0.72rem; opacity:0.55; margin-top:0.6rem;">brain uID: ${escapeHtml(data.ai_uid || '—')}</div>
        <div style="font-size:0.72rem; opacity:0.55; margin-top:0.3rem;">
            ${data.rotated_at ? 'last rotated ' + new Date(data.rotated_at).toLocaleString() : ''}
        </div>
    `;
    document.getElementById('btnCopyOrgCred').addEventListener('click', () => {
        navigator.clipboard.writeText(data.worker_credential || '');
    });
    document.getElementById('btnRotateOrgCred').addEventListener('click', async () => {
        if (!confirm('Rotate credential? Old code stops working immediately.')) return;
        try { await api('/admin/credential/rotate', 'POST'); renderOrgTab('credential'); }
        catch (e) { alert(e.message); }
    });
}

async function renderOrgDetails(body) {
    const d = await api('/admin/org-details');
    body.innerHTML = `
        <label class="field-label">Organization name</label>
        <input type="text" id="orgEditName" value="${escapeHtml(d.name || '')}" />
        <label class="field-label">Email</label>
        <input type="text" id="orgEditEmail" value="${escapeHtml(d.email || '')}" />
        <label class="field-label">Country</label>
        <input type="text" id="orgEditCountry" value="${escapeHtml(d.country || '')}" />
        <label class="field-label">Type</label>
        <select id="orgEditType">
            ${['software','healthcare','school','finance','legal','government','ngo','research','retail','other']
              .map(t => `<option value="${t}" ${t === (d.settings?.org_type || 'software') ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
        <label class="field-label">Goals</label>
        <input type="text" id="orgEditGoals" value="${escapeHtml(d.settings?.goals || '')}" />
        <label class="field-label">AI temperament</label>
        <select id="orgEditTemp">
            ${['sanguine','melancholy','phlegmatic','choleric']
              .map(t => `<option value="${t}" ${t === (d.settings?.ai_temperament || 'sanguine') ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
        <button id="btnSaveOrgDetails" class="primary-btn" style="margin-top:1rem;">Save changes</button>
        <div id="orgDetailsMsg" style="font-size:0.8rem; margin-top:0.5rem;"></div>
    `;
    document.getElementById('btnSaveOrgDetails').addEventListener('click', async () => {
        const msg = document.getElementById('orgDetailsMsg');
        msg.textContent = 'Saving…';
        try {
            await api('/admin/org-details', 'PUT', {
                name: document.getElementById('orgEditName').value,
                email: document.getElementById('orgEditEmail').value,
                country: document.getElementById('orgEditCountry').value,
                org_type: document.getElementById('orgEditType').value,
                goals: document.getElementById('orgEditGoals').value,
                ai_temperament: document.getElementById('orgEditTemp').value,
            });
            msg.innerHTML = '<span style="color:#86efac;">Saved.</span>';
        } catch (e) {
            msg.innerHTML = `<span style="color:#f3a9c1;">${escapeHtml(e.message)}</span>`;
        }
    });
}

async function renderOrgDepartments(body) {
    const list = await api('/admin/departments');
    body.innerHTML = `
        <div class="org-add-row">
            <input type="text" id="newDeptName" placeholder="Department name (e.g. Engineering)" />
            <button id="btnAddDept" class="primary-btn" style="width:auto; padding:0 1rem;">
                <i class="fa-solid fa-plus"></i>
            </button>
        </div>
        <div id="orgDeptList">
            ${list.length === 0 ? '<p class="org-empty">No departments yet.</p>' :
              list.map(d => `
                <div class="org-row">
                    <div>
                        <div class="org-row-title">${escapeHtml(d.name)}</div>
                        <div class="org-row-sub">created ${d.created_at ? new Date(d.created_at).toLocaleDateString() : ''}</div>
                    </div>
                </div>
              `).join('')}
        </div>
    `;
    document.getElementById('btnAddDept').addEventListener('click', async () => {
        const name = document.getElementById('newDeptName').value.trim();
        if (!name) return;
        try { await api('/admin/departments', 'POST', { name }); renderOrgTab('departments'); }
        catch (e) { alert(e.message); }
    });
}

async function renderOrgBoards(body) {
    const list = await api('/admin/boards');
    body.innerHTML = `
        <div class="org-add-row">
            <input type="text" id="newBoardName" placeholder="Board name (e.g. security)" />
            <button id="btnAddBoard" class="primary-btn" style="width:auto; padding:0 1rem;">
                <i class="fa-solid fa-plus"></i>
            </button>
        </div>
        <div>
            ${list.length === 0 ? '<p class="org-empty">No boards yet.</p>' :
              list.map(b => `
                <div class="org-row">
                    <div>
                        <div class="org-row-title">${escapeHtml(b.name)}</div>
                        <div class="org-row-sub">min severity: ${escapeHtml(b.min_severity)} · kinds: ${(b.pattern_kinds || []).join(', ') || 'any'}</div>
                    </div>
                    <button class="mini-btn err" data-del-board="${b.id}"><i class="fa-solid fa-trash"></i></button>
                </div>
              `).join('')}
        </div>
    `;
    document.getElementById('btnAddBoard').addEventListener('click', async () => {
        const name = document.getElementById('newBoardName').value.trim();
        if (!name) return;
        try { await api('/admin/boards', 'POST', { name }); renderOrgTab('boards'); }
        catch (e) { alert(e.message); }
    });
    body.querySelectorAll('[data-del-board]').forEach(el => el.addEventListener('click', async () => {
        if (!confirm('Delete this board?')) return;
        try { await api(`/admin/boards/${el.dataset.delBoard}`, 'DELETE'); renderOrgTab('boards'); }
        catch (e) { alert(e.message); }
    }));
}

// ============================================================================
// INVITE MODAL REBUILD (3 tabs: friends / phone / link)
// ============================================================================

let inviteActiveTab = 'search';









// ============================================================================
// WIRING
// ============================================================================

(function wireOrgAndInvite() {
    const btnOrg = document.getElementById('btnOrg');
    if (btnOrg) btnOrg.addEventListener('click', openOrgScreen);
    const back = document.getElementById('btnBackFromOrg');
    if (back) back.addEventListener('click', () => showScreen('mainScreen'));

    document.querySelectorAll('.org-tab').forEach(t => {
        t.addEventListener('click', () => renderOrgTab(t.dataset.otab));
    });

    document.querySelectorAll('.invite-tab').forEach(t => {
        t.addEventListener('click', () => switchInviteTab(t.dataset.itab));
    });
    const si = document.getElementById('inviteSearchInput');
    if (si) {
        let tmr = null;
        si.addEventListener('input', () => {
            clearTimeout(tmr);
            tmr = setTimeout(inviteSearch, 300);
        });
    }
    const sendPhone = document.getElementById('btnSendInvitePhone');
    if (sendPhone) sendPhone.addEventListener('click', inviteByPhoneInput);
    const closeInv = document.getElementById('btnCloseInvite');
    if (closeInv) closeInv.addEventListener('click', () => {
        document.getElementById('inviteModal').style.display = 'none';
    });
    const copyLink = document.getElementById('btnCopyInviteLink');
    if (copyLink) copyLink.addEventListener('click', () => {
        const v = document.getElementById('inviteLinkValue').textContent;
        navigator.clipboard.writeText(v);
    });

    const chipInvite = document.getElementById('chipInvite');
    if (chipInvite) chipInvite.addEventListener('click', openInviteModal);
    const hdrInvite = document.getElementById('btnInvite');
    if (hdrInvite) hdrInvite.addEventListener('click', openInviteModal);
})();

// show org button on main screen when user has an org
const _origUpdateInputVisibilityForOrg = updateInputVisibility;
updateInputVisibility = function() {
    _origUpdateInputVisibilityForOrg();
    const btn = document.getElementById('btnOrg');
    if (btn) btn.style.display = hasOrg ? '' : 'none';
};


// REMOVED: duplicate ORG-BTN-VIS wrapper


// ============================================================================
// INVITE MODAL (single source of truth)
// ============================================================================

function openInviteModal() {
    // # INVITE-CLEAN
    const room = roomList.find(r => r.id === currentRoomId);
    if (!room) { alert('Open a room first.'); return; }
    if (room.workspace_type === 'personal_brainstorm') {
        alert('Personal brainstorm is private. Create a Group to invite.');
        return;
    }
    // share link
    const link = `${window.location.origin}/app/#room=${currentRoomId}`;
    const lv = document.getElementById('inviteLinkValue');
    if (lv) lv.textContent = link;

    // reset
    switchInviteTab('org');
    document.getElementById('inviteSearchInput').value = '';
    document.getElementById('inviteSearchResults').innerHTML =
        '<p class="org-empty">Type a name or phone to search</p>';
    document.getElementById('invitePhoneInput').value = '';
    document.getElementById('invitePhoneResult').innerHTML = '';

    document.getElementById('inviteModal').style.display = 'flex';
    loadInviteCandidates();
}

function switchInviteTab(tab) {
    // # INVITE-CLEAN
    document.querySelectorAll('.invite-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.itab === tab);
    });
    const map = {
        org: 'inviteBodyOrg',
        contacts: 'inviteBodyContacts',
        phone: 'inviteBodyPhone',
        link: 'inviteBodyLink',
    };
    Object.entries(map).forEach(([k, id]) => {
        const el = document.getElementById(id);
        if (el) el.style.display = k === tab ? '' : 'none';
    });
    const sendPhone = document.getElementById('btnSendInvitePhone');
    if (sendPhone) sendPhone.style.display = tab === 'phone' ? '' : 'none';
    if (tab === 'contacts') {
        setTimeout(() => document.getElementById('inviteSearchInput')?.focus(), 50);
    }
}

async function loadInviteCandidates() {
    const box = document.getElementById('inviteCandidates');
    if (!box) return;
    box.innerHTML = '<p style="opacity:.6;">Loading candidates…</p>';
    try {
        const data = await api(`/rooms/${currentRoomId}/candidates`);
        const list = data.candidates || [];
        if (!list.length) {
            box.innerHTML = '<p class="org-empty">No one left to add</p>';
            return;
        }
        box.innerHTML = list.map(c => `
            <div class="invite-result" data-phone="${escapeHtml(c.phone)}">
                <div>
                    <div class="org-row-title">${escapeHtml(c.full_name || '')}</div>
                    <div class="org-row-sub">${escapeHtml(c.phone || '')}${c.department ? ' · ' + escapeHtml(c.department) : ''}${c.role ? ' · ' + escapeHtml(c.role) : ''}</div>
                </div>
                <button class="mini-btn ok"><i class="fa-solid fa-plus"></i></button>
            </div>
        `).join('');
        box.querySelectorAll('.invite-result').forEach(el => el.addEventListener('click', async () => {
            await inviteByPhone(el.dataset.phone, box);
        }));
    } catch (e) {
        box.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
}

async function inviteSearch() {
    const q = document.getElementById('inviteSearchInput').value.trim();
    const box = document.getElementById('inviteSearchResults');
    if (q.length < 2) {
        box.innerHTML = '<p class="org-empty">Type a name or phone to search</p>';
        return;
    }
    box.innerHTML = '<p style="opacity:.6;">Searching…</p>';
    try {
        const data = await api(`/contacts/search?q=${encodeURIComponent(q)}`);
        if (!data.results || !data.results.length) {
            box.innerHTML = '<p class="org-empty">None found</p>';
            return;
        }
        box.innerHTML = data.results.map(r => `
            <div class="invite-result" data-phone="${escapeHtml(r.phone)}">
                <div>
                    <div class="org-row-title">${escapeHtml(r.full_name || '')}</div>
                    <div class="org-row-sub">${escapeHtml(r.phone || '')}</div>
                </div>
                <button class="mini-btn ok"><i class="fa-solid fa-plus"></i></button>
            </div>
        `).join('');
        box.querySelectorAll('.invite-result').forEach(el => el.addEventListener('click', async () => {
            await inviteByPhone(el.dataset.phone, box);
        }));
    } catch (e) {
        box.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
}

async function inviteByPhone(phone, targetBox) {
    const box = targetBox || document.getElementById('inviteSearchResults') || document.getElementById('invitePhoneResult');
    try {
        const data = await api(`/rooms/${currentRoomId}/members`, 'POST', { phone });
        const msg = data.already_member ? 'Already a member.' : `Added ${phone}.`;
        const ok = document.createElement('div');
        ok.style.cssText = 'color:#86efac; font-size:0.8rem; padding:0.3rem 0;';
        ok.textContent = msg;
        box.appendChild(ok);
    } catch (e) {
        const err = document.createElement('div');
        err.style.cssText = 'color:#f3a9c1; font-size:0.8rem; padding:0.3rem 0;';
        err.textContent = e.message;
        box.appendChild(err);
    }
}

async function inviteByPhoneInput() {
    const cc = document.getElementById('inviteCountryCode').value;
    let raw = (document.getElementById('invitePhoneInput').value || '').replace(/\D/g, '');
    if (raw.startsWith('0')) raw = raw.slice(1);
    const phone = `+${cc}${raw}`;
    if (phone.length < 8) { alert('Invalid phone'); return; }
    const box = document.getElementById('invitePhoneResult');
    await inviteByPhone(phone, box);
}

// ============================================================================
// INVITE WIRING (idempotent — safe to re-run)
// ============================================================================

(function wireInviteClean() {
    // bind tabs once
    document.querySelectorAll('.invite-tab').forEach(t => {
        if (t.dataset.bound === '1') return;
        t.dataset.bound = '1';
        t.addEventListener('click', () => switchInviteTab(t.dataset.itab));
    });
    // chipInvite
    const chip = document.getElementById('chipInvite');
    if (chip && chip.dataset.bound !== '1') {
        chip.dataset.bound = '1';
        chip.addEventListener('click', openInviteModal);
    }
    // btnInvite
    const btn = document.getElementById('btnInvite');
    if (btn && btn.dataset.bound !== '1') {
        btn.dataset.bound = '1';
        btn.addEventListener('click', openInviteModal);
    }
    // search input
    const si = document.getElementById('inviteSearchInput');
    if (si && si.dataset.bound !== '1') {
        si.dataset.bound = '1';
        let tmr = null;
        si.addEventListener('input', () => {
            clearTimeout(tmr);
            tmr = setTimeout(inviteSearch, 300);
        });
    }
    // phone add button
    const sp = document.getElementById('btnSendInvitePhone');
    if (sp && sp.dataset.bound !== '1') {
        sp.dataset.bound = '1';
        sp.addEventListener('click', inviteByPhoneInput);
    }
    // close
    const cl = document.getElementById('btnCloseInvite');
    if (cl && cl.dataset.bound !== '1') {
        cl.dataset.bound = '1';
        cl.addEventListener('click', () => {
            document.getElementById('inviteModal').style.display = 'none';
        });
    }
    // copy link
    const cp = document.getElementById('btnCopyInviteLink');
    if (cp && cp.dataset.bound !== '1') {
        cp.dataset.bound = '1';
        cp.addEventListener('click', () => {
            const v = document.getElementById('inviteLinkValue').textContent;
            navigator.clipboard.writeText(v);
        });
    }
})();


// HEADER-INVITE-VIS — show header invite only in non-personal rooms
const _origUpdateInputVisibilityForHeaderInvite = updateInputVisibility;
updateInputVisibility = function() {
    _origUpdateInputVisibilityForHeaderInvite();
    const btn = document.getElementById('btnInvite');
    if (!btn) return;
    const room = roomList.find(r => r.id === currentRoomId);
    const show = room && room.workspace_type !== 'personal_brainstorm';
    btn.style.display = show ? '' : 'none';
};


// ============================================================================
// HOME STATE + GREETING
// ============================================================================

function greetingFor() {
    const h = new Date().getHours();
    if (h < 5)  return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    if (h < 21) return 'Good evening';
    return 'Working late';
}

function showHomeState() {
    // # HOME-STATE
    currentRoomId = null;
    try { localStorage.removeItem('acd_last_room'); } catch (_) {}
    renderRoomBar();
    const title = document.getElementById('activeRoomTitle');
    if (title) title.textContent = 'Accodite Coding Agent';

    const chatBox = document.getElementById('chatBox');
    if (!chatBox) return;
    const name = (currentUser && (currentUser.full_name || currentUser.phone)) || 'there';
    const g = greetingFor();
    chatBox.innerHTML = "";
    chatBox.querySelectorAll('[data-new-room]').forEach(el => {
        el.addEventListener('click', () => {
            document.getElementById('newRoomType').value = el.dataset.newRoom;
            openNewRoomModal();
        });
    });

    updateInputVisibility();
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    document.querySelector('[data-action="home"]')?.classList.add('active');
}

function lastSessionLine() {
    try {
        const last = localStorage.getItem('acd_last_room');
        if (last && roomList.length) {
            const r = roomList.find(x => x.id === last);
            if (r) return `Last session: ${escapeHtml(r.project_name)}. Pick it from the sidebar, or start something new.`;
        }
    } catch (_) {}
    return 'No workspace is open. Pick one from the sidebar, or start a new one.';
}

// On login, greet instead of auto-opening a room
const _origLoadRoomsHome = loadRooms;
loadRooms = async function() {
    await _origLoadRoomsHome();
    // if nothing was remembered, greet
    const last = recallRoom();
    const hasLast = last && roomList.find(r => r.id === last);
    if (!hasLast && !currentRoomId) {
        showHomeState();
    }
};

// Rebind the nav to route home through showHomeState
(function rebindNavHome() {
    const links = document.querySelectorAll('.bottom-nav .nav-link');
    links.forEach(link => {
        // clone to strip old listeners
        const clone = link.cloneNode(true);
        link.parentNode.replaceChild(clone, link);
    });
    document.querySelectorAll('.bottom-nav .nav-link').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
            link.classList.add('active');
            const action = link.dataset.action;
            if (action === 'home') {
                showHomeState();
            } else if (action === 'research') {
                hideAllPanels(); openResearch();
            } else if (action === 'workspace') {
                hideAllPanels(); openDocuments();
            } else if (action === 'messages') {
                hideAllPanels(); openDMPanel();
            } else if (action === 'train') {
                hideAllPanels(); openTrainingModal();
            }
        });
    });
})();


// ============================================================================
// ROOM WEBSOCKET — real-time fan-out
// ============================================================================

let _roomSocket = null;
let _roomSocketRoom = null;

function closeRoomSocket() {
    // # ROOM-WS
    if (_roomSocket) {
        try { _roomSocket.close(); } catch (_) {}
        _roomSocket = null;
        _roomSocketRoom = null;
    }
}

function openRoomSocket(roomId) {
    if (!roomId || !authToken) return;
    if (_roomSocketRoom === roomId && _roomSocket && _roomSocket.readyState === 1) return;
    closeRoomSocket();

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/rooms/${roomId}/ws?token=${encodeURIComponent(authToken)}`;
    try {
        const ws = new WebSocket(url);
        _roomSocket = ws;
        _roomSocketRoom = roomId;

        ws.addEventListener('message', (ev) => {
            let payload;
            try { payload = JSON.parse(ev.data); } catch (_) { return; }
            if (payload.room_id !== currentRoomId) return;

            if (payload.type === 'user_message') {
                const m = payload.message;
                if (!m) return;
                // skip our own message — already rendered optimistically
                const mine = currentUser && m.user_id === currentUser.id;
                if (mine) return;
                appendMessage('user', `${m.full_name || m.phone || ''}: ${m.content}`);
            } else if (payload.type === 'ai_message') {
                const frames = payload.frames || [];
                if (frames.length) {
                    appendFrameMessage('ai', frames, []);
                } else if (payload.message && payload.message.content) {
                    appendMessage('ai', payload.message.content);
                }
            }
        });

        ws.addEventListener('close', () => {
            if (_roomSocketRoom === roomId) {
                setTimeout(() => {
                    if (currentRoomId === roomId) openRoomSocket(roomId);
                }, 2000);
            }
        });

        ws.addEventListener('error', () => {});
    } catch (e) {
        console.warn('[ws] connect failed:', e.message);
    }
}

// hook into openRoom to (re)connect the socket

/* ACCD-AUTH: removed rebind of openRoom */


// close socket on logout / home
const _origShowHomeStateWS = showHomeState;
showHomeState = function() {
    closeRoomSocket();
    _origShowHomeStateWS();
};

const _origLogoutWS = logout;
logout = function() {
    closeRoomSocket();
    _origLogoutWS();
};


// ============================================================================
// ATTACHMENTS — image upload
// ============================================================================

function _apiBase() {
    return (typeof API_BASE !== 'undefined' && API_BASE) ? API_BASE : '';
}

async function uploadImage(file) {
    // # ATTACH-UPLOAD
    const fd = new FormData();
    fd.append('file', file, file.name || 'photo.jpg');
    const res = await fetch(_apiBase() + '/uploads/image', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` },
        body: fd,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
}

// SAFARI-VOICE: pick the format the browser actually supports.
// Safari (macOS/iOS) -> audio/mp4
// Chrome / Firefox    -> audio/webm;codecs=opus
// Older Firefox        -> audio/ogg;codecs=opus
const VOICE_MIME_CANDIDATES = [
    { mime: 'audio/webm;codecs=opus', ext: 'webm' },
    { mime: 'audio/webm',             ext: 'webm' },
    { mime: 'audio/mp4',              ext: 'm4a'  },
    { mime: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
    { mime: 'audio/ogg;codecs=opus',  ext: 'ogg'  },
    { mime: 'audio/ogg',              ext: 'ogg'  },
    { mime: 'audio/wav',              ext: 'wav'  },
];

function pickVoiceFormat() {
    try {
        if (typeof MediaRecorder === 'undefined') return null;
        if (typeof MediaRecorder.isTypeSupported !== 'function') {
            // very old Safari — just try mp4
            return { mime: 'audio/mp4', ext: 'm4a' };
        }
        for (const c of VOICE_MIME_CANDIDATES) {
            try {
                if (MediaRecorder.isTypeSupported(c.mime)) return c;
            } catch (_) {}
        }
        // last resort — let the browser decide
        return { mime: '', ext: 'webm' };
    } catch (_) {
        return null;
    }
}

async function uploadVoice(blob, ext = 'webm') {
    const fd = new FormData();
    fd.append('file', blob, `voice.${ext}`);
    const res = await fetch(_apiBase() + '/uploads/voice', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` },
        body: fd,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
}

async function postMessageWithAttachment({ text = '', attachmentId = null }) {
    if (!currentRoomId) { alert('Open a room first.'); return; }
    const body = { content: text };
    if (attachmentId) body.attachment_id = attachmentId;

    // optimistic user bubble
    appendAttachmentBubble('user', {
        full_name: (currentUser && currentUser.full_name) || '',
        content: text,
        attachment: attachmentId ? { url: `/uploads/${attachmentId}` } : null,
    });

    try {
        await api(`/rooms/${currentRoomId}/messages`, 'POST', body);
    } catch (e) {
        appendMessage('ai', `Send failed: ${e.message}`);
    }
}

function appendAttachmentBubble(role, payload) {
    const chatBox = document.getElementById('chatBox');
    if (!chatBox) return;
    const div = document.createElement('div');
    div.className = `message ${role}`;

    if (role !== 'ai' && payload.full_name) {
        const who = document.createElement('div');
        who.className = 'msg-author';
        who.textContent = payload.full_name;
        div.appendChild(who);
    }

    if (payload.content && payload.content !== '[attachment]') {
        const p = document.createElement('div');
        p.className = 'frame-prose';
        p.textContent = payload.content;
        div.appendChild(p);
    }

    if (payload.attachment) {
        div.appendChild(renderAttachment(payload.attachment));
    }

    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
}

function renderAttachment(att) {
    const url = _apiBase() + (att.url || '');
    const lower = (url.split('?')[0] || '').toLowerCase();
    const isImg = lower.match(/\.(png|jpg|jpeg|gif|webp)$/);
    const isAudio = lower.match(/\.(webm|ogg|mp3|m4a|wav)$/);

    const wrap = document.createElement('div');
    wrap.className = 'attachment';

    if (isImg || (!isAudio && (att.kind || '') === 'image')) {
        const img = document.createElement('img');
        img.src = url;
        img.className = 'attachment-image';
        img.loading = 'lazy';
        img.addEventListener('click', () => window.open(url, '_blank'));
        wrap.appendChild(img);
    } else if (isAudio || (att.kind || '') === 'voice_note') {
        const audio = document.createElement('audio');
        audio.src = url;
        audio.controls = true;
        audio.className = 'attachment-audio';
        wrap.appendChild(audio);
    } else {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.textContent = att.name || 'attachment';
        wrap.appendChild(a);
    }
    return wrap;
}

// wire attach button
(function wireAttach() {
    const btn = document.getElementById('btnAttachImage');
    const input = document.getElementById('imageInput');
    if (btn && input) {
        btn.addEventListener('click', () => input.click());
        input.addEventListener('change', async () => {
            const f = input.files && input.files[0];
            input.value = '';
            if (!f) return;
            if (typeof openImageInspect === 'function') {
                openImageInspect(f);
            } else {
                try {
                    const up = await uploadImage(f);
                    await postMessageWithAttachment({ text: '', attachmentId: up.id });
                } catch (e) {
                    alert(`Image upload failed: ${e.message}`);
                }
            }
        });
    }
})();

// ============================================================================
// VOICE NOTES
// ============================================================================

let _mediaRecorder = null;
let _voiceMime = '';
let _voiceExt = 'webm';
let _mediaChunks = [];
let _mediaStream = null;
let _voiceStart = 0;
let _voiceTimerHandle = null;
let _voiceAnalyser = null;
let _voiceRaf = null;
let _voiceAudioCtx = null;
let _pendingVoiceBlob = null;

function _voiceTimerUpdate() {
    const el = document.getElementById('voiceTimer');
    if (!el) return;
    const s = Math.floor((Date.now() - _voiceStart) / 1000);
    el.textContent = `${Math.floor(s/60)}:${String(s % 60).padStart(2,'0')}`;
}

async function startVoiceRecording() {
    if (!currentRoomId) { alert('Open a room first.'); return; }
    if (_mediaRecorder) return;

    const fmt = pickVoiceFormat();
    if (fmt === null) {
        alert('This browser does not support audio recording.');
        return;
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        _mediaStream = stream;
        _mediaChunks = [];
        _voiceMime = fmt.mime;
        _voiceExt = fmt.ext;

        let mr;
        try {
            mr = fmt.mime
                ? new MediaRecorder(stream, { mimeType: fmt.mime })
                : new MediaRecorder(stream);
        } catch (e) {
            // fallback: let the browser choose
            mr = new MediaRecorder(stream);
            _voiceMime = mr.mimeType || '';
            _voiceExt = _voiceMime.includes('mp4') ? 'm4a'
                      : _voiceMime.includes('ogg') ? 'ogg'
                      : 'webm';
        }

        mr.addEventListener('dataavailable', (e) => {
            if (e.data && e.data.size > 0) _mediaChunks.push(e.data);
        });
        _mediaRecorder = mr;
        mr.start();
        _pendingVoiceBlob = null;
        try {
            _voiceAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
            const src = _voiceAudioCtx.createMediaStreamSource(stream);
            _voiceAnalyser = _voiceAudioCtx.createAnalyser();
            _voiceAnalyser.fftSize = 256;
            src.connect(_voiceAnalyser);
            const canvas = document.getElementById('voiceLevelCanvas');
            const prev = document.getElementById('voicePreview');
            if (prev) { prev.style.display = 'none'; prev.removeAttribute('src'); }
            const hint = document.getElementById('voiceHint');
            if (hint) hint.textContent = 'Recording — main Send or Send note posts the clip';
            function drawLevel() {
                if (!_voiceAnalyser || !canvas) return;
                const ctx = canvas.getContext('2d');
                const buf = new Uint8Array(_voiceAnalyser.frequencyBinCount);
                _voiceAnalyser.getByteFrequencyData(buf);
                ctx.fillStyle = '#0b1220';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                const n = buf.length;
                const w = canvas.width / n;
                for (let i = 0; i < n; i++) {
                    const h = (buf[i] / 255) * canvas.height;
                    ctx.fillStyle = '#00ffaa';
                    ctx.fillRect(i * w, canvas.height - h, Math.max(1, w - 1), h);
                }
                _voiceRaf = requestAnimationFrame(drawLevel);
            }
            if (_voiceRaf) cancelAnimationFrame(_voiceRaf);
            drawLevel();
        } catch (_) {}

        _voiceStart = Date.now();
        document.getElementById('voiceOverlay').style.display = 'flex';
        _voiceTimerHandle = setInterval(_voiceTimerUpdate, 250);
        _voiceTimerUpdate();
    } catch (e) {
        alert(`Microphone access denied: ${e.message}`);
    }
}

function _stopVoiceTracks() {
    try { _mediaStream && _mediaStream.getTracks().forEach(t => t.stop()); } catch (_) {}
    _mediaStream = null;
    if (_voiceTimerHandle) { clearInterval(_voiceTimerHandle); _voiceTimerHandle = null; }
    if (_voiceRaf) { cancelAnimationFrame(_voiceRaf); _voiceRaf = null; }
    _voiceAnalyser = null;
    try { _voiceAudioCtx && _voiceAudioCtx.close(); } catch (_) {}
    _voiceAudioCtx = null;
}

async function stopVoiceRecording(send = true) {
    if (!_mediaRecorder) return;
    const mr = _mediaRecorder;
    _mediaRecorder = null;
    const chunks = _mediaChunks;
    _mediaChunks = [];

    await new Promise((resolve) => {
        mr.addEventListener('stop', resolve, { once: true });
        try { mr.stop(); } catch (_) { resolve(); }
    });
    _stopVoiceTracks();
    document.getElementById('voiceOverlay').style.display = 'none';

    if (!send) return;
    const mime = _voiceMime || 'audio/webm';
    const ext = _voiceExt || 'webm';
    const blob = new Blob(chunks, { type: mime });
    if (blob.size < 512) return;

    const btn = document.getElementById('btnMic');
    const orig = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'; }
    try {
        const up = await uploadVoice(blob, ext);
        await postMessageWithAttachment({ text: '', attachmentId: up.id });
    } catch (e) {
        alert(`Voice upload failed: ${e.message}`);
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = orig; }
    }
}

(function wireVoice() {
    const btn = document.getElementById('btnMic');
    if (btn) btn.addEventListener('click', startVoiceRecording);
    const stopBtn = document.getElementById('btnVoiceStop');
    if (stopBtn) stopBtn.addEventListener('click', () => stopVoiceRecording(true));
    const cancelBtn = document.getElementById('btnVoiceCancel');
    if (cancelBtn) cancelBtn.addEventListener('click', () => stopVoiceRecording(false));
})();

// Extend appendMessage so historical messages with attachments render too

/* ACCD-AUTH: removed rebind of appendMessage */



// ============================================================================
// NOTIFICATIONS — in-app toasts + browser Notification API
// ============================================================================

const _notifySeen = new Set();

async function requestNotificationPermission() {
    // # NOTIFY
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    try {
        const p = await Notification.requestPermission();
        return p;
    } catch (_) { return 'denied'; }
}

function toast(title, body, opts = {}) {
    // in-app toast (always shown)
    let tray = document.getElementById('toastTray');
    if (!tray) {
        tray = document.createElement('div');
        tray.id = 'toastTray';
        tray.className = 'toast-tray';
        document.body.appendChild(tray);
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `
        <div class="toast-icon"><i class="fa-solid ${opts.icon || 'fa-bell'}"></i></div>
        <div class="toast-body">
            <div class="toast-title">${escapeHtml(title || '')}</div>
            ${body ? `<div class="toast-text">${escapeHtml(body)}</div>` : ''}
        </div>
        <button class="toast-close"><i class="fa-solid fa-xmark"></i></button>
    `;
    tray.appendChild(el);
    const remove = () => { try { el.remove(); } catch (_) {} };
    el.querySelector('.toast-close').addEventListener('click', remove);
    if (opts.onClick) {
        el.addEventListener('click', (ev) => {
            if (ev.target.closest('.toast-close')) return;
            try { opts.onClick(); } catch (_) {}
            remove();
        });
    }
    setTimeout(remove, opts.ttl || 6000);
}

function browserNotify(title, body, opts = {}) {
    if (!('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;  // only when hidden
    try {
        const n = new Notification(title, {
            body,
            icon: '/app/icons/icon-192.png',
            tag: opts.tag || ('acd-' + Math.random().toString(36).slice(2, 8)),
            silent: false,
        });
        if (opts.onClick) {
            n.addEventListener('click', () => {
                try { window.focus(); } catch (_) {}
                try { opts.onClick(); } catch (_) {}
            });
        }
    } catch (_) {}
}

function notify(title, body, opts = {}) {
    const key = opts.dedupeKey;
    if (key) {
        if (_notifySeen.has(key)) return;
        _notifySeen.add(key);
        if (_notifySeen.size > 200) {
            const iter = _notifySeen.values();
            for (let i = 0; i < 50; i++) { _notifySeen.delete(iter.next().value); }
        }
    }
    toast(title, body, opts);
    browserNotify(title, body, opts);
}

// Wire into the room WebSocket payload — extended handler
const _origOpenRoomSocketForNotify = openRoomSocket;
openRoomSocket = function(roomId) {
    _origOpenRoomSocketForNotify(roomId);

    // attach a second listener that adds notification logic
    if (_roomSocket) {
        _roomSocket.addEventListener('message', (ev) => {
            let payload;
            try { payload = JSON.parse(ev.data); } catch (_) { return; }
            if (payload.room_id !== currentRoomId) {
                // different room — notify
                if (payload.type === 'user_message' && payload.message) {
                    const m = payload.message;
                    if (currentUser && m.user_id === currentUser.id) return;
                    notify(
                        m.full_name || m.phone || 'New message',
                        (m.content || '').slice(0, 90),
                        {
                            icon: 'fa-comment',
                            dedupeKey: 'msg-' + m.id,
                            onClick: () => {
                                const rid = payload.room_id;
                                if (rid) { currentRoomId = rid; openRoom(rid); }
                            },
                        },
                    );
                } else if (payload.type === 'ai_message') {
                    notify(
                        'Accodite',
                        'AI responded in a room you are in',
                        { icon: 'fa-brain', dedupeKey: 'ai-' + (payload.message?.id || Date.now()) },
                    );
                }
                return;
            }
        });
    }
};

// Ask for permission after login (non-blocking)
const _origHandleAuthSuccessForNotify = handleAuthSuccess;
handleAuthSuccess = async function(data) {
    await _origHandleAuthSuccessForNotify(data);
    setTimeout(() => { requestNotificationPermission(); }, 1500);
};

// Also verify permission isn't stale on every app boot
setTimeout(() => { requestNotificationPermission(); }, 2500);


// ============================================================================
// THREAD RENDERING + AUTHOR AVATARS
// ============================================================================

function _avatarHtml(user, size = 28) {
    const url = user && user.avatar_url
        ? (_apiBase() + user.avatar_url)
        : null;
    const name = escapeHtml((user && (user.full_name || user.phone)) || '?');
    const initial = name.trim().charAt(0).toUpperCase() || '?';
    if (url) {
        return `<span class="msg-avatar" style="width:${size}px;height:${size}px;">
                  <img src="${url}" alt="${name}" loading="lazy" />
                </span>`;
    }
    return `<span class="msg-avatar msg-avatar-fallback" style="width:${size}px;height:${size}px;">${initial}</span>`;
}

function renderMessageItem(m, { mine = false } = {}) {
    // # THREAD-RENDER
    const chatBox = document.getElementById('chatBox');
    if (!chatBox) return;
    const div = document.createElement('div');
    div.className = `message ${m.role === 'ai' ? 'ai' : (mine ? 'user' : 'other')}`;
    div.dataset.messageId = m.id;

    // Thread reference
    if (m.replies_to) {
        const ref = document.createElement('div');
        ref.className = 'thread-ref';
        ref.innerHTML = `<i class="fa-solid fa-arrow-turn-up"></i>
            <span>replying to <strong>${escapeHtml(m.replies_to_author || 'message')}</strong>
            <span class="thread-preview">${escapeHtml(m.replies_to_preview || '')}</span></span>`;
        div.appendChild(ref);
    }

    // Author row (name + avatar)
    if (m.role !== 'ai') {
        const head = document.createElement('div');
        head.className = 'msg-head';
        head.innerHTML = `
            ${_avatarHtml({ avatar_url: m.avatar_url, full_name: m.full_name, phone: m.phone })}
            <span class="msg-author">${escapeHtml(m.full_name || m.phone || '')}</span>
        `;
        div.appendChild(head);
    } else {
        const head = document.createElement('div');
        head.className = 'msg-head';
        head.innerHTML = `
            <span class="msg-avatar ai-avatar" style="width:28px;height:28px;"><i class="fa-solid fa-brain"></i></span>
            <span class="msg-author ai-author">Accodite</span>
        `;
        div.appendChild(head);
    }

    // Content
    if (m.content && m.content !== '[attachment]') {
        const p = document.createElement('div');
        p.className = 'frame-prose';
        p.textContent = m.content;
        div.appendChild(p);
    }

    // Attachment
    if (m.attachment) {
        div.appendChild(renderAttachment(m.attachment));
    }

    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
}

// Hook openRoom to use the new renderer

/* ACCD-AUTH: removed rebind of openRoom */


// Hook WS handler to use the new renderer for cross-member messages
const _origOpenRoomSocketThread = openRoomSocket;
openRoomSocket = function(roomId) {
    _origOpenRoomSocketThread(roomId);
    if (!_roomSocket) return;
    _roomSocket.addEventListener('message', (ev) => {
        let payload;
        try { payload = JSON.parse(ev.data); } catch (_) { return; }
        if (payload.room_id !== currentRoomId) return;
        if (payload.type === 'user_message' && payload.message) {
            const m = payload.message;
            const mine = currentUser && m.user_id === currentUser.id;
            if (mine) return;   // already rendered optimistically
            renderMessageItem({
                id: m.id,
                user_id: m.user_id,
                full_name: m.full_name,
                avatar_url: m.avatar_url || null,
                role: 'user',
                content: m.content,
                attachment: m.attachment,
                replies_to: null,
                created_at: m.created_at,
            }, { mine: false });
        }
    });
};


// ============================================================================
// PROFILE AVATAR (upload + display)
// ============================================================================

async function uploadAvatar(file) {
    // # AVATAR-UPLOAD
    const fd = new FormData();
    fd.append('file', file, file.name || 'avatar.png');
    const res = await fetch(_apiBase() + '/uploads/profile/avatar', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` },
        body: fd,
    });
    const txt = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${txt.slice(0, 200)}`);
    return JSON.parse(txt);
}

function renderProfileAvatar(p) {
    const url = p && p.avatar_url ? (_apiBase() + p.avatar_url) : null;
    if (url) {
        return `<div class="profile-avatar profile-avatar-img">
                  <img src="${url}" alt="" onerror="this.style.display='none'" />
                </div>`;
    }
    return `<div class="profile-avatar"><i class="fa-solid fa-user-circle"></i></div>`;
}

// Patch openProfile to render the avatar + upload button
const _origOpenProfileAvatar = openProfile;
openProfile = async function() {
    const modal = document.getElementById('profileModal');
    const body = document.getElementById('profileBody');
    if (!modal || !body) return;
    modal.style.display = 'flex';
    body.innerHTML = '<p style="opacity:.6;">Loading…</p>';
    try {
        const p = await api('/auth/profile');
        const orgs = (p.orgs || []).map(o => {
            const status = o.brain_status || (o.ai_uid && !String(o.ai_uid).startsWith('org-pending-') ? 'active' : 'pending');
            const brainLine = status === 'active'
                ? `<div class="profile-org-meta" style="opacity:.62; word-break:break-all;">
                       <span style="font-size:0.66rem; text-transform:uppercase; letter-spacing:0.06em; opacity:.6;">Org brain UID</span>
                       <div style="font-family:var(--font-mono); font-size:0.78rem; margin-top:0.15rem;">${escapeHtml(o.ai_uid || '—')}</div>
                   </div>`
                : `<div class="profile-org-meta" style="opacity:.55; font-style:italic;">Org brain UID: not yet generated — create it in the dashboard</div>`;
            return `
                <div class="profile-org">
                    <div class="profile-org-name">${escapeHtml(o.org_name || '')}</div>
                    <div class="profile-org-meta">${escapeHtml(o.role || '')}${o.department ? ' · ' + escapeHtml(o.department) : ''}</div>
                    <div class="profile-org-meta" style="opacity:.55;">${o.credential_active ? 'member active' : 'membership pending'}</div>
                    ${brainLine}
                </div>`;
        }).join('') || '<p style="opacity:.5; font-size:0.8rem;">No organization memberships</p>';

        body.innerHTML = `
            <div class="profile-header">
                ${renderProfileAvatar(p)}
                <div>
                    <div class="profile-name">${escapeHtml(p.full_name || '')}</div>
                    <div class="profile-phone">${escapeHtml(p.phone || '')}</div>
                    <button id="btnChangeAvatar" class="primary-btn secondary-btn" style="font-size:0.72rem; padding:0.35rem 0.75rem; margin-top:0.5rem;">
                        <i class="fa-solid fa-camera"></i> Change avatar
                    </button>
                    <input type="file" id="avatarInput" accept="image/*" style="display:none;" />
                </div>
            </div>
            <div class="profile-grid">
                <div class="profile-kv"><span class="k">Country</span><span class="v">${escapeHtml(p.country || '')}</span></div>
                <div class="profile-kv"><span class="k">Language</span><span class="v">${escapeHtml(p.language || '')}</span></div>
                <div class="profile-kv"><span class="k">Temperament</span><span class="v">${escapeHtml(p.temperament || '')}</span></div>
                <div class="profile-kv"><span class="k">Account type</span><span class="v">${escapeHtml(p.account_type || 'regular')}</span></div>
                <div class="profile-kv"><span class="k">Start row</span><span class="v">${escapeHtml(String(p.start_row ?? '—'))}</span></div>
                <div class="profile-kv"><span class="k">Start col</span><span class="v">${escapeHtml(String(p.start_col ?? '—'))}</span></div>
                <div class="profile-kv"><span class="k">Personal brain UID</span><span class="v">${escapeHtml(p.personal_ai_uid || '—')}</span></div>
                <div class="profile-kv"><span class="k">Joined</span><span class="v">${p.created_at ? new Date(p.created_at).toLocaleString() : '—'}</span></div>
            </div>
            <h4 style="margin-top:1rem;"><i class="fa-solid fa-sitemap"></i> Organizations</h4>
            <div style="margin-top:0.5rem;">${orgs}</div>
        `;

        // wire the avatar upload
        const btn = document.getElementById('btnChangeAvatar');
        const inp = document.getElementById('avatarInput');
        if (btn && inp) {
            btn.addEventListener('click', () => inp.click());
            inp.addEventListener('change', async () => {
                const f = inp.files && inp.files[0];
                inp.value = '';
                if (!f) return;
                btn.disabled = true;
                const orig = btn.innerHTML;
                btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading…';
                try {
                    const r = await uploadAvatar(f);
                    currentUser = Object.assign({}, currentUser || {}, { avatar_url: r.avatar_url });
                    localStorage.setItem('coMpaNeoN_user', JSON.stringify(currentUser));
                    openProfile();
                } catch (e) {
                    alert(`Avatar upload failed: ${e.message}`);
                    btn.disabled = false;
                    btn.innerHTML = orig;
                }
            });
        }
    } catch (e) {
        body.innerHTML = `<p style="color:#f3a9c1;">${escapeHtml(e.message)}</p>`;
    }
};


// ============================================================================
// SEARCH PANEL
// ============================================================================

let _searchTimer = null;

async function runSearch() {
    // # SEARCH-PANEL
    const q = (document.getElementById('searchInput').value || '').trim();
    const scope = document.getElementById('searchScope').value || 'all';
    const box = document.getElementById('searchResults');
    if (q.length < 2) {
        box.innerHTML = '<p style="opacity:.55; padding:0.75rem;">Type at least 2 characters.</p>';
        return;
    }
    box.innerHTML = '<p style="opacity:.6; padding:0.75rem;">Searching…</p>';
    try {
        const data = await api(`/search?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(scope)}`);
        const results = data.results || [];
        if (!results.length) {
            box.innerHTML = '<p style="opacity:.5; padding:0.75rem;">No results.</p>';
            return;
        }
        box.innerHTML = results.map(r => `
            <div class="search-item" data-source="${escapeHtml(r.source)}"${r.room_id ? ` data-room="${escapeHtml(r.room_id)}"` : ''}>
                <div class="search-item-head">
                    <span class="search-badge search-badge-${escapeHtml(r.source)}">${escapeHtml(r.source)}</span>
                    <span class="search-title">${escapeHtml(r.title || '')}</span>
                </div>
                <div class="search-snippet">${escapeHtml(r.snippet || '')}</div>
            </div>
        `).join('');
        box.querySelectorAll('.search-item').forEach(el => {
            el.addEventListener('click', () => {
                if (el.dataset.room) {
                    document.getElementById('searchPanel').style.display = 'none';
                    openRoom(el.dataset.room);
                }
            });
        });
    } catch (e) {
        box.innerHTML = `<p style="color:#f3a9c1; padding:0.75rem;">${escapeHtml(e.message)}</p>`;
    }
}

function openSearchPanel() {
    hideAllPanels();
    const panel = document.getElementById('searchPanel');
    if (!panel) return;
    panel.style.display = 'block';
    setTimeout(() => document.getElementById('searchInput')?.focus(), 50);
}

(function wireSearch() {
    const inp = document.getElementById('searchInput');
    if (inp) {
        inp.addEventListener('input', () => {
            clearTimeout(_searchTimer);
            _searchTimer = setTimeout(runSearch, 300);
        });
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') runSearch(); });
    }
    const scopeSel = document.getElementById('searchScope');
    if (scopeSel) scopeSel.addEventListener('change', runSearch);
    const close = document.getElementById('btnCloseSearch');
    if (close) close.addEventListener('click', () => {
        document.getElementById('searchPanel').style.display = 'none';
    });
})();

// Rebind the nav "research" icon to open the search panel
(function rebindResearchToSearch() {
    const link = document.querySelector('.bottom-nav .nav-link[data-action="research"]');
    if (!link) return;
    const clone = link.cloneNode(true);
    link.parentNode.replaceChild(clone, link);
    clone.addEventListener('click', (e) => {
        e.preventDefault();
        document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
        clone.classList.add('active');
        openSearchPanel();
    });
    // swap icon to a magnifier if the icon was something else
    const i = clone.querySelector('i');
    if (i) i.className = 'fa-solid fa-magnifying-glass';
})();


// ============================================================================
// SIDEBAR-COLLAPSE — hide the drawer the moment the user commits to anything
// ============================================================================

// 1) Any nav-link click closes the sidebar first (capture phase)
document.addEventListener('click', (e) => {
    const link = e.target.closest('.bottom-nav .nav-link');
    if (link) {
        try { closeSidebar(); } catch (_) {}
    }
}, true);

// 2) Opening the new-room modal closes the sidebar
const _origOpenNewRoomModalSidebar = openNewRoomModal;
openNewRoomModal = function() {
    try { closeSidebar(); } catch (_) {}
    return _origOpenNewRoomModalSidebar();
};

// 3) Opening a room closes the sidebar

/* ACCD-AUTH: removed rebind of openRoom */


// 4) Escape also closes it
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        try { closeSidebar(); } catch (_) {}
    }
});


// ============================================================================
// REPLY STATE + DEDUP + STRICT AI ECHO SKIP
// ============================================================================

let _replyTo = null;                 // { id, author, preview }
const _renderedIds = new Set();      // message ids already shown

function setReplyTo(ref) {
    // ref = { id, author, preview } or null
    _replyTo = ref;
    const bar = document.getElementById('replyBar');
    if (!bar) {
        const el = document.createElement('div');
        el.id = 'replyBar';
        el.className = 'reply-bar';
        el.style.display = 'none';
        el.innerHTML = `
            <div class="reply-bar-inner">
                <i class="fa-solid fa-reply"></i>
                <div class="reply-bar-text">
                    <div class="reply-bar-who"></div>
                    <div class="reply-bar-preview"></div>
                </div>
                <button class="reply-bar-cancel" title="Cancel reply"><i class="fa-solid fa-xmark"></i></button>
            </div>`;
        const footer = document.getElementById('inputArea');
        if (footer && footer.parentNode) {
            footer.parentNode.insertBefore(el, footer);
        } else {
            document.body.appendChild(el);
        }
        el.querySelector('.reply-bar-cancel').addEventListener('click', () => setReplyTo(null));
    }
    if (_replyTo) {
        bar.querySelector('.reply-bar-who').textContent = 'Replying to ' + (_replyTo.author || 'message');
        bar.querySelector('.reply-bar-preview').textContent = (_replyTo.preview || '').slice(0, 80);
        bar.style.display = '';
    } else {
        bar.style.display = 'none';
    }
}

// Attach a reply chip to every rendered message
function _attachReplyAffordance(el, m) {
    if (!el || !m || !m.id) return;
    el.dataset.messageId = m.id;
    el.style.cursor = 'pointer';
    el.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        setReplyTo({
            id: m.id,
            author: m.full_name || m.phone || (m.role === 'ai' ? 'Accodite' : 'user'),
            preview: (m.content || '').slice(0, 100),
        });
    });
    // mobile: tap the small reply icon that appears on hover/focus
    if (!el.querySelector('.msg-reply-btn')) {
        const btn = document.createElement('button');
        btn.className = 'msg-reply-btn';
        btn.title = 'Reply';
        btn.innerHTML = '<i class="fa-solid fa-reply"></i>';
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            setReplyTo({
                id: m.id,
                author: m.full_name || m.phone || (m.role === 'ai' ? 'Accodite' : 'user'),
                preview: (m.content || '').slice(0, 100),
            });
        });
        el.appendChild(btn);
    }
}

// Wrap renderMessageItem to dedup + attach reply chip
const _origRenderMessageItemReply = renderMessageItem;
renderMessageItem = function(m, opts = {}) {
    if (m && m.id) {
        if (_renderedIds.has(m.id)) return;
        _renderedIds.add(m.id);
    }
    _origRenderMessageItemReply(m, opts);
    // attach reply affordance to the last message bubble
    const chatBox = document.getElementById('chatBox');
    const last = chatBox && chatBox.lastElementChild;
    if (last && last.classList.contains('message')) {
        _attachReplyAffordance(last, m);
    }
};

// Wrap appendMessage/appendFrameMessage similarly so AI responses also get reply chips

/* ACCD-AUTH: removed rebind of appendMessage */


// Update sendMessage to include ref_message_id + clear reply bar
const _origSendMessageReply = sendMessage;
sendMessage = async function(text, isFirst = false) {
    const body = { content: text };
    if (_replyTo && _replyTo.id) body.ref_message_id = _replyTo.id;
    if (!currentRoomId) { return _origSendMessageReply(text, isFirst); }
    if (!text.trim() && !_replyTo) return;

    // optimistic user bubble
    const optimistic = {
        id: 'local-' + Date.now(),
        role: 'user',
        content: text,
        full_name: (currentUser && currentUser.full_name) || '',
        avatar_url: (currentUser && currentUser.avatar_url) || null,
        replies_to: _replyTo ? _replyTo.id : null,
        replies_to_author: _replyTo ? _replyTo.author : null,
        replies_to_preview: _replyTo ? _replyTo.preview : null,
    };
    _renderedIds.add(optimistic.id);
    renderMessageItem(optimistic, { mine: true });

    // clear reply state
    setReplyTo(null);

    try {
        const data = await api(`/rooms/${currentRoomId}/messages`, 'POST', body);
        // bind the real id to the optimistic bubble so WS duplicates are skipped
        if (data && data.id) {
            _renderedIds.add(data.id);
            const el = document.querySelector(`.message[data-message-id="${optimistic.id}"]`);
            if (el) el.dataset.messageId = data.id;
        }
        // AI-DEDUP-V2: mark ai_msg_id rendered so WS echo is skipped
        if (data && data.ai_msg_id) _renderedIds.add(data.ai_msg_id);
        if (data && data.frames && data.frames.length > 0) {
            appendFrameMessage('ai', data.frames, []);
        }
    } catch (e) {
        appendMessage('ai', `Send failed: ${e.message}`);
    }
};

// WS handler: skip AI message on invoker + dedup
const _origOpenRoomSocketReply = openRoomSocket;
openRoomSocket = function(roomId) {
    _origOpenRoomSocketReply(roomId);
    if (!_roomSocket) return;
    _roomSocket.addEventListener('message', (ev) => {
        let payload;
        try { payload = JSON.parse(ev.data); } catch (_) { return; }
        if (payload.room_id !== currentRoomId) return;

        if (payload.type === 'ai_message') {
            // STRICT-GATE: skip the echo for the member who triggered it
            if (payload.invoked_by && currentUser && payload.invoked_by === currentUser.id) {
                return;
            }
            const id = payload.message && payload.message.id;
            if (id && _renderedIds.has(id)) return;
            if (id) _renderedIds.add(id);
            const frames = payload.frames || [];
            if (frames.length) {
                appendFrameMessage('ai', frames, []);
            } else if (payload.message && payload.message.content) {
                appendMessage('ai', payload.message.content);
            }
        }
    });
};

// reset dedup on room switch

/* ACCD-AUTH: removed rebind of openRoom */



// ============================================================================
// AI-INDENT — visual swipe-reply for threaded AI responses
// ============================================================================

// Extend renderMessageItem so an AI message with replies_to gets a class
// that indents it under the referenced message.
const _origRenderMessageItemIndent = renderMessageItem;
renderMessageItem = function(m, opts = {}) {
    // call the base renderer
    _origRenderMessageItemIndent(m, opts);
    // find the bubble just rendered
    const chatBox = document.getElementById('chatBox');
    const el = chatBox && chatBox.lastElementChild;
    if (!el || !el.classList.contains('message')) return;
    if (m && m.replies_to && m.role === 'ai') {
        el.classList.add('threaded-reply');
        el.dataset.repliesTo = m.replies_to;
        // make sure the thread-ref shows the invoker's name when we have it
        const ref = el.querySelector('.thread-ref');
        if (ref) {
            const nameSpan = ref.querySelector('strong');
            if (nameSpan && m.replies_to_author) {
                nameSpan.textContent = m.replies_to_author;
            }
        }
    }
};

// WS handler: propagate replies_to_author / preview from the payload
const _origOpenRoomSocketIndent = openRoomSocket;
openRoomSocket = function(roomId) {
    _origOpenRoomSocketIndent(roomId);
    if (!_roomSocket) return;
    _roomSocket.addEventListener('message', (ev) => {
        let payload;
        try { payload = JSON.parse(ev.data); } catch (_) { return; }
        if (payload.room_id !== currentRoomId) return;
        if (payload.type === 'ai_message' && payload.message) {
            const m = payload.message;
            const id = m.id;
            if (id && _renderedIds.has(id)) return;
            if (id) _renderedIds.add(id);
            const frames = payload.frames || [];
            const wrapped = {
                id,
                role: 'ai',
                content: m.content,
                full_name: 'Accodite',
                replies_to: m.replies_to,
                replies_to_author: m.replies_to_author,
                replies_to_preview: m.replies_to_preview,
            };
            if (frames.length) {
                // use frame rendering path then attach thread info
                appendFrameMessage('ai', frames, []);
                const chatBox = document.getElementById('chatBox');
                const el = chatBox && chatBox.lastElementChild;
                if (el && el.classList.contains('message') && wrapped.replies_to) {
                    el.classList.add('threaded-reply');
                    const ref = document.createElement('div');
                    ref.className = 'thread-ref';
                    ref.innerHTML = `<i class="fa-solid fa-arrow-turn-up"></i>
                        <span>replying to <strong>${escapeHtml(wrapped.replies_to_author || 'message')}</strong>
                        <span class="thread-preview">${escapeHtml((wrapped.replies_to_preview || '').slice(0,80))}</span></span>`;
                    el.insertBefore(ref, el.firstChild);
                }
            } else if (m.content) {
                renderMessageItem(wrapped, { mine: false });
            }
        }
    });
};


// ============================================================================
// HARD-BOOT — runs LAST, unconditionally fixes state
// Earlier patches (bootVisibility at ~line 1809) remove .logged-in and
// nothing puts it back if showScreen already ran. This restores it.
// ============================================================================

(function hardBootStateFix() {
    // # HARD-BOOT
    const hasToken = (typeof authToken !== 'undefined' && authToken);
    const mainEl = document.getElementById('mainScreen');
    const onMain = mainEl && mainEl.classList.contains('active');

    console.log('[hardboot] token:', !!hasToken, 'mainActive:', !!onMain);

    if (!hasToken) return;

    // 1) force body.logged-in when we're on the main screen
    if (onMain) {
        document.body.classList.add('logged-in');
    } else {
        // if not on main yet, put them there
        try { showScreen('mainScreen'); } catch (_) {}
        document.body.classList.add('logged-in');
    }

    // 2) force the nav visible by inline styles (beats every stylesheet)
    document.querySelectorAll('.bottom-nav, .bottom-nav-fixed').forEach(nav => {
        nav.style.setProperty('display', 'flex', 'important');
        nav.style.setProperty('visibility', 'visible', 'important');
        nav.style.setProperty('opacity', '1', 'important');
        nav.style.setProperty('position', 'fixed', 'important');
        nav.style.setProperty('left', '0', 'important');
        nav.style.setProperty('right', '0', 'important');
        nav.style.setProperty('bottom', '0', 'important');
        nav.style.setProperty('height', '64px', 'important');
        nav.style.setProperty('z-index', '60', 'important');
    });

    // 3) if on main and no room is open, show the home greeting
    if (onMain && (typeof currentRoomId === 'undefined' || !currentRoomId)) {
        try {
            if (typeof showHomeState === 'function') showHomeState();
        } catch (e) {
            console.warn('[hardboot] showHomeState failed:', e);
        }
    }

    // 4) reassert after a tick in case something async strips the class
    setTimeout(() => {
        if (authToken) {
            document.body.classList.add('logged-in');
            document.querySelectorAll('.bottom-nav').forEach(nav => {
                nav.style.setProperty('display', 'flex', 'important');
            });
        }
    }, 300);

    console.log('[hardboot] applied. Navs on page:',
        document.querySelectorAll('.bottom-nav').length);
})();


// ============================================================================
// ACD-NAV-GLOBAL — the single source of truth for nav clicks
// Called inline from the HTML. Not affected by any CSS or DOM cloning.
// ============================================================================

window.acdNav = function(action, el) {
    // # ACD-NAV-GLOBAL
    console.log('[acdNav]', action);

    // active state
    document.querySelectorAll('.bottom-nav .nav-link').forEach(l => l.classList.remove('active'));
    if (el) el.classList.add('active');

    try {
        if (action === 'home') {
            if (typeof showHomeState === 'function') showHomeState();
        } else if (action === 'research') {
            if (typeof hideAllPanels === 'function') hideAllPanels();
            if (typeof openSearchPanel === 'function') openSearchPanel();
        } else if (action === 'workspace') {
            if (typeof hideAllPanels === 'function') hideAllPanels();
            if (typeof openDocuments === 'function') openDocuments();
        } else if (action === 'messages') {
            if (typeof hideAllPanels === 'function') hideAllPanels();
            if (typeof openDMPanel === 'function') openDMPanel();
        } else if (action === 'train') {
            if (typeof hideAllPanels === 'function') hideAllPanels();
            if (typeof openTrainingModal === 'function') openTrainingModal();
        }
    } catch (e) {
        console.warn('[acdNav] failed:', action, e);
    }
    return false;
};

// Also handle Enter/Space activation for accessibility
document.addEventListener('click', (e) => {
    const link = e.target.closest('.bottom-nav .nav-link');
    if (!link) return;
    // If inline onclick exists, let it run. Otherwise fall back to this.
    if (link.getAttribute('onclick')) return;
    e.preventDefault();
    window.acdNav(link.dataset.action || 'home', link);
}, false);


// ============================================================================
// LAYOUT-INLINE — force the critical layout with inline styles
// Inline styles beat every stylesheet, so this always wins.
// ============================================================================

function forceLayout() {
    // # LAYOUT-INLINE
    const navH = 64;
    const vh = window.innerHeight;

    // html + body locked
    try {
        document.documentElement.style.setProperty('height', vh + 'px', 'important');
        document.documentElement.style.setProperty('overflow', 'hidden', 'important');
        document.body.style.setProperty('height', vh + 'px', 'important');
        document.body.style.setProperty('overflow', 'hidden', 'important');
    } catch (_) {}

    // app container
    const app = document.querySelector('.app');
    if (app) {
        app.style.setProperty('height', vh + 'px', 'important');
        app.style.setProperty('overflow', 'hidden', 'important');
        app.style.setProperty('display', 'flex', 'important');
        app.style.setProperty('flex-direction', 'column', 'important');
    }

    // main screen
    const ms = document.getElementById('mainScreen');
    if (ms) {
        const isActive = ms.classList.contains('active');
        ms.style.setProperty('height', (vh - navH) + 'px', 'important');
        ms.style.setProperty('max-height', (vh - navH) + 'px', 'important');
        ms.style.setProperty('display', isActive ? 'flex' : 'none', 'important');
        ms.style.setProperty('flex-direction', 'column', 'important');
        ms.style.setProperty('overflow', 'hidden', 'important');

        // header auto
        const hdr = ms.querySelector('.top-header');
        if (hdr) {
            hdr.style.setProperty('flex', '0 0 auto', 'important');
            hdr.style.setProperty('position', 'relative', 'important');
        }
        // room chips auto
        const chips = ms.querySelector('.room-chips');
        if (chips) chips.style.setProperty('flex', '0 0 auto', 'important');

        // chat box — the ONLY thing that scrolls
        const cb = ms.querySelector('.chat-box');
        if (cb) {
            cb.style.setProperty('flex', '1 1 auto', 'important');
            cb.style.setProperty('min-height', '0', 'important');
            cb.style.setProperty('overflow-y', 'auto', 'important');
            cb.style.setProperty('overflow-x', 'hidden', 'important');
            cb.style.setProperty('-webkit-overflow-scrolling', 'touch', 'important');
        }

        // input row always visible on main
        const ia = ms.querySelector('.input-area');
        if (ia) {
            ia.style.setProperty('flex', '0 0 auto', 'important');
            ia.style.setProperty('display', currentRoomId ? 'flex' : 'none', 'important');
            ia.style.setProperty('width', '100%', 'important');
            ia.style.setProperty('box-sizing', 'border-box', 'important');
            ia.style.setProperty('padding-bottom', '0.75rem', 'important');
        }
    }

    // nav pinned
    document.querySelectorAll('.bottom-nav, .bottom-nav-fixed').forEach(nav => {
        nav.style.setProperty('display', 'flex', 'important');
        nav.style.setProperty('position', 'fixed', 'important');
        nav.style.setProperty('left', '0', 'important');
        nav.style.setProperty('right', '0', 'important');
        nav.style.setProperty('bottom', '0', 'important');
        nav.style.setProperty('height', navH + 'px', 'important');
        nav.style.setProperty('z-index', '60', 'important');
    });
}

// run on boot
setTimeout(forceLayout, 100);
// run on resize / orientation
window.addEventListener('resize', () => setTimeout(forceLayout, 50));
// run whenever the screen changes
const _origShowScreenLayout = showScreen;
showScreen = function(id) {
    _origShowScreenLayout(id);
    setTimeout(forceLayout, 30);
};

// re-run whenever openRoom is called (toggles input)

/* ACCD-AUTH: removed rebind of openRoom */


// expose for debugging
window.forceLayout = forceLayout;
console.log('[acd] layout force installed');


// ============================================================================
// ROUTER-V2 — one function, one job per tab. Nothing stacks.
// ============================================================================

function _hideAllPanelsHard() {
    // hide every overlay panel and modal except the nav
    const ids = [
        'searchPanel', 'docsPanel', 'dmPanel',
        'trainingModal', 'profileModal', 'newRoomModal', 'inviteModal'
    ];
    ids.forEach(id => {
        const e = document.getElementById(id);
        if (e) e.style.setProperty('display', 'none', 'important');
    });
}

function _showPanelHard(id, displayMode = 'block') {
    _hideAllPanelsHard();
    const el = document.getElementById(id);
    if (el) el.style.setProperty('display', displayMode, 'important');
}

// --- unique render per tab ---

function acdShowHome() {
    // hide all overlay panels, then show home state in the chat area
    _hideAllPanelsHard();
    if (typeof showHomeState === 'function') showHomeState();
    // ensure mainScreen's chat box is on top
    const ms = document.getElementById('mainScreen');
    if (ms) ms.style.setProperty('display', 'flex', 'important');
}

function acdShowSearch() {
    _showPanelHard('searchPanel');
    // render fresh
    const inp = document.getElementById('searchInput');
    if (inp) {
        setTimeout(() => inp.focus(), 60);
    }
    const box = document.getElementById('searchResults');
    if (box && !box.dataset.rendered) {
        box.innerHTML = '<p style="opacity:.55; padding:0.75rem;">Type to search across everything in this instance.</p>';
    }
}

function acdShowDocs() {
    _showPanelHard('docsPanel');
    // if the loader exists, call it after showing so the container is visible
    if (typeof openDocuments === 'function') {
        try { openDocuments(); } catch (e) { console.warn('[acd] docs render failed:', e); }
    } else {
        const box = document.getElementById('docsResults');
        if (box) box.innerHTML = '<p style="opacity:.55; padding:0.75rem;">Documents load when the loader is available.</p>';
    }
}

function acdShowDM() {
    _showPanelHard('dmPanel');
    // reset to list view
    const list = document.getElementById('dmList');
    const thread = document.getElementById('dmThread');
    if (list) list.style.display = '';
    if (thread) thread.style.display = 'none';
    if (typeof loadDMConversations === 'function') {
        try { loadDMConversations(); } catch (e) { console.warn('[acd] dm load failed:', e); }
    }
}

function acdShowTrain() {
    _showPanelHard('trainingModal', 'flex');
    // the modal content has its own load
    if (typeof openTrainingModal === 'function') {
        try { openTrainingModal(); } catch (e) { console.warn('[acd] train load failed:', e); }
    }
}

// --- THE nav dispatcher ---

window.acdNav = function(action, el) {
    console.log('[acdNav] →', action);

    // set active state on the nav
    document.querySelectorAll('.bottom-nav .nav-link').forEach(l => l.classList.remove('active'));
    if (el) el.classList.add('active');

    try {
        switch (action) {
            case 'home':      acdShowHome();  break;
            case 'research':  acdShowSearch(); break;
            case 'workspace': acdShowDocs();  break;
            case 'messages':  acdShowDM();    break;
            case 'train':     acdShowTrain(); break;
            default:          acdShowHome();
        }
    } catch (e) {
        console.warn('[acdNav] dispatch error:', action, e);
    }
    return false;
};

// Reassert after a tick (defends against any async DOM restoration)
window.acdShowHome = acdShowHome;
window.acdShowSearch = acdShowSearch;
window.acdShowDocs = acdShowDocs;
window.acdShowDM = acdShowDM;
window.acdShowTrain = acdShowTrain;

console.log('[acd] ROUTER-V2 installed');


// ============================================================================

// REMOVED: INPUT-HARD-DISPLAY (superseded by ACCD-UI-SINGLE)


// ============================================================================
// THEME-TOGGLE — light / dark mode with localStorage persistence
// ============================================================================

function acdApplyTheme(theme) {
    // # THEME-TOGGLE
    const t = (theme === 'light') ? 'light' : 'dark';
    if (t === 'light') {
        document.body.classList.add('light-mode');
    } else {
        document.body.classList.remove('light-mode');
    }
    try { localStorage.setItem('acd_theme', t); } catch (_) {}
    // keep the <meta> theme-color in sync for mobile browsers
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f4f5f8' : '#0c0c10');
}

function acdToggleTheme() {
    const isLight = document.body.classList.contains('light-mode');
    acdApplyTheme(isLight ? 'dark' : 'light');
}

function acdBootTheme() {
    let saved = null;
    try { saved = localStorage.getItem('acd_theme'); } catch (_) {}
    if (saved === 'light' || saved === 'dark') {
        acdApplyTheme(saved);
    } else {
        // default: follow the OS preference on first visit
        const prefersLight = window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: light)').matches;
        acdApplyTheme(prefersLight ? 'light' : 'dark');
    }
}

// wire the button (delegated so it survives header re-renders)
document.addEventListener('click', (e) => {
    const btn = e.target.closest('#btnTheme');
    if (!btn) return;
    e.preventDefault();
    acdToggleTheme();
}, false);

// run on boot
acdBootTheme();

// if the OS preference changes, follow it when the user hasn't made a choice
try {
    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: light)');
        mq.addEventListener && mq.addEventListener('change', (ev) => {
            let saved = null;
            try { saved = localStorage.getItem('acd_theme'); } catch (_) {}
            if (!saved) acdApplyTheme(ev.matches ? 'light' : 'dark');
        });
    }
} catch (_) {}

console.log('[acd] theme toggle installed');


// ============================================================================
// INPUT-HOME-ROOM — input row visible both in rooms and on the home screen
// ============================================================================


// REMOVED: INPUT-ALWAYS-VISIBLE
console.log('[acd] input-home-room installed');


// ============================================================================
// INPUT-PIN-FIXED — force the input row to fixed position above the nav
// Same rules as layout.css, applied inline with !important so no residual
// stylesheet can move, hide, or shrink it.

// REMOVED: pin-fixed



// ============================================================================
// FORCE-INPUT-ALWAYS — the input row is NEVER hidden on the main screen.
// Overrides every earlier patch that touched input visibility.
// No CSS involved — inline styles with !important, set by JS.
// ============================================================================


// REMOVED: forceInputAlways



// ============================================================================
// MSG-ACTIONS — clean dedup + single WS listener + long-press menu
// ============================================================================

// --- 1. Fix HTTP-side AI render to check the dedup set FIRST ---

const _origSendMessageActions = sendMessage;
sendMessage = async function(text, isFirst = false) {
    const body = { content: text };
    if (_replyTo && _replyTo.id) body.ref_message_id = _replyTo.id;
    if (!currentRoomId) { return _origSendMessageActions(text, isFirst); }
    if (!text.trim() && !_replyTo) return;

    // optimistic bubble
    const optimistic = {
        id: 'local-' + Date.now(),
        role: 'user',
        content: text,
        full_name: (currentUser && currentUser.full_name) || '',
        avatar_url: (currentUser && currentUser.avatar_url) || null,
        replies_to: _replyTo ? _replyTo.id : null,
        replies_to_author: _replyTo ? _replyTo.author : null,
        replies_to_preview: _replyTo ? _replyTo.preview : null,
    };
    _renderedIds.add(optimistic.id);
    renderMessageItem(optimistic, { mine: true });
    setReplyTo(null);

    try {
        const data = await api(`/rooms/${currentRoomId}/messages`, 'POST', body);
        if (data && data.id) {
            _renderedIds.add(data.id);
            const el = document.querySelector(`.message[data-message-id="${optimistic.id}"]`);
            if (el) el.dataset.messageId = data.id;
        }
        if (data && data.frames && data.frames.length > 0) {
            if (data.ai_msg_id && _renderedIds.has(data.ai_msg_id)) {
                // WS already rendered this AI message — skip
            } else {
                if (data.ai_msg_id) _renderedIds.add(data.ai_msg_id);
                appendFrameMessage('ai', data.frames, []);
            }
        }
    } catch (e) {
        appendMessage('ai', `Send failed: ${e.message}`);
    }
};

// --- 2. Single WS listener per socket (guard with a WeakSet) ---

const _wsWithListener = new WeakSet();

function _attachRoomListener(ws, roomId) {
    if (!ws || _wsWithListener.has(ws)) return;
    _wsWithListener.add(ws);

    ws.addEventListener('message', (ev) => {
        let payload;
        try { payload = JSON.parse(ev.data); } catch (_) { return; }
        if (payload.room_id !== currentRoomId) return;

        if (payload.type === 'user_message' && payload.message) {
            const m = payload.message;
            const mine = currentUser && m.user_id === currentUser.id;
            if (mine) return;
            if (m.id && _renderedIds.has(m.id)) return;
            if (m.id) _renderedIds.add(m.id);
            renderMessageItem({
                id: m.id,
                user_id: m.user_id,
                full_name: m.full_name,
                phone: m.phone,
                avatar_url: m.avatar_url || null,
                role: 'user',
                content: m.content,
                attachment: m.attachment,
                replies_to: m.replies_to || null,
                replies_to_author: m.replies_to_author || null,
                replies_to_preview: m.replies_to_preview || null,
                created_at: m.created_at,
            }, { mine: false });
        } else if (payload.type === 'ai_message' && payload.message) {
            const m = payload.message;
            // skip the invoker — they already have the HTTP response
            if (payload.invoked_by && currentUser && payload.invoked_by === currentUser.id) return;
            if (m.id && _renderedIds.has(m.id)) return;
            if (m.id) _renderedIds.add(m.id);
            const frames = payload.frames || [];
            if (frames.length) {
                appendFrameMessage('ai', frames, []);
                const chatBox = document.getElementById('chatBox');
                const el = chatBox && chatBox.lastElementChild;
                if (el && el.classList.contains('message') && m.replies_to) {
                    el.classList.add('threaded-reply');
                    if (!el.querySelector('.thread-ref')) {
                        const ref = document.createElement('div');
                        ref.className = 'thread-ref';
                        ref.innerHTML = `<i class="fa-solid fa-arrow-turn-up"></i>
                            <span>replying to <strong>${escapeHtml(m.replies_to_author || 'message')}</strong>
                            <span class="thread-preview">${escapeHtml((m.replies_to_preview || '').slice(0,80))}</span></span>`;
                        el.insertBefore(ref, el.firstChild);
                    }
                }
            } else if (m.content) {
                renderMessageItem({
                    id: m.id, role: 'ai', content: m.content,
                    replies_to: m.replies_to,
                    replies_to_author: m.replies_to_author,
                    replies_to_preview: m.replies_to_preview,
                }, { mine: false });
            }
        } else if (payload.type === 'edit_message' && payload.message) {
            const el = document.querySelector(`.message[data-message-id="${payload.message.id}"]`);
            if (el) {
                const prose = el.querySelector('.frame-prose');
                if (prose) prose.textContent = payload.message.content;
            }
        } else if (payload.type === 'delete_message' && payload.message_id) {
            const el = document.querySelector(`.message[data-message-id="${payload.message_id}"]`);
            if (el) el.remove();
        }
    });
}

// override openRoomSocket to attach only one listener per new socket
const _origOpenRoomSocketActions = openRoomSocket;
openRoomSocket = function(roomId) {
    _origOpenRoomSocketActions(roomId);
    if (_roomSocket) _attachRoomListener(_roomSocket, roomId);
};

// --- 3. Long-press menu ---

function _ensureActionsMenu() {
    let m = document.getElementById('msgActionsMenu');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'msgActionsMenu';
    m.className = 'msg-actions-menu';
    m.style.display = 'none';
    document.body.appendChild(m);
    return m;
}

function _openMessageMenu(msgEl, m) {
    const menu = _ensureActionsMenu();
    const mine = currentUser && m.user_id === currentUser.id;
    const isAi = m.role === 'ai';

    const items = [];
    items.push({ action: 'reply',  icon: 'fa-reply',    label: 'Reply' });
    if (!isAi) items.push({ action: 'copy', icon: 'fa-copy', label: 'Copy' });
    if (mine) items.push({ action: 'edit', icon: 'fa-pen',  label: 'Edit' });
    if (mine) items.push({ action: 'delete', icon: 'fa-trash', label: 'Delete', danger: true });

    menu.innerHTML = items.map(it => `
        <button class="msg-action${it.danger ? ' danger' : ''}" data-act="${it.action}">
            <i class="fa-solid ${it.icon}"></i> <span>${it.label}</span>
        </button>
    `).join('');

    const rect = msgEl.getBoundingClientRect();
    menu.style.left = Math.min(window.innerWidth - 200, Math.max(12, rect.left)) + 'px';
    menu.style.top  = Math.max(12, rect.top - 8) + 'px';
    menu.style.display = 'flex';

    const close = () => { menu.style.display = 'none'; };
    setTimeout(() => document.addEventListener('click', close, { once: true }), 30);

    menu.querySelectorAll('[data-act]').forEach(btn => {
        btn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            close();
            const act = btn.dataset.act;
            if (act === 'reply') {
                setReplyTo({
                    id: m.id,
                    author: m.full_name || m.phone || (isAi ? 'Accodite' : 'user'),
                    preview: (m.content || '').slice(0, 100),
                });
                return;
            }
            if (act === 'copy') {
                try { await navigator.clipboard.writeText(m.content || ''); } catch (_) {}
                return;
            }
            if (act === 'edit') {
                const next = prompt('Edit message:', m.content || '');
                if (next === null || next === m.content) return;
                try {
                    await api(`/rooms/${currentRoomId}/messages/${m.id}`, 'PATCH', { content: next });
                    const prose = msgEl.querySelector('.frame-prose');
                    if (prose) prose.textContent = next;
                } catch (e) { alert('Edit failed: ' + e.message); }
                return;
            }
            if (act === 'delete') {
                if (!confirm('Delete this message?')) return;
                try {
                    await api(`/rooms/${currentRoomId}/messages/${m.id}`, 'DELETE');
                    msgEl.remove();
                } catch (e) { alert('Delete failed: ' + e.message); }
            }
        });
    });
}

// attach long-press / context-menu to every rendered message
let _lpTimer = null;
document.addEventListener('touchstart', (e) => {
    const el = e.target.closest('.message');
    if (!el) return;
    clearTimeout(_lpTimer);
    _lpTimer = setTimeout(() => {
        const id = el.dataset.messageId;
        if (!id) return;
        const m = { id, content: (el.querySelector('.frame-prose') || {}).textContent || '',
                    role: el.classList.contains('ai') ? 'ai' : 'user',
                    user_id: currentUser && el.classList.contains('user') ? currentUser.id : null,
                    full_name: currentUser && currentUser.full_name };
        _openMessageMenu(el, m);
    }, 550);
}, { passive: true });

document.addEventListener('touchend',    () => clearTimeout(_lpTimer), { passive: true });
document.addEventListener('touchmove',   () => clearTimeout(_lpTimer), { passive: true });
document.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.message');
    if (!el) return;
    e.preventDefault();
    const id = el.dataset.messageId;
    if (!id) return;
    const m = { id, content: (el.querySelector('.frame-prose') || {}).textContent || '',
                role: el.classList.contains('ai') ? 'ai' : 'user',
                user_id: currentUser && el.classList.contains('user') ? currentUser.id : null,
                full_name: currentUser && currentUser.full_name };
    _openMessageMenu(el, m);
});

console.log('[acd] MSG-ACTIONS installed');


// ============================================================================
// SIDEBAR-MENU — triple-dot per workspace with role-gated actions
// ============================================================================

function _canManageRoom(room) {
    if (!room) return false;
    // own brainstorm / own group / created the room
    if (currentUser && room.user_id && room.user_id === currentUser.id) return true;
    // org roles
    const role = (currentUser && currentUser.role) || currentRole || 'member';
    if (['owner','ceo','c_suite','hr','dept_head','manager'].includes(role)) return true;
    return false;
}

function _openRoomSidebarMenu(room, el) {
    let menu = document.getElementById('roomSidebarMenu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'roomSidebarMenu';
        menu.className = 'msg-actions-menu';
        menu.style.display = 'none';
        document.body.appendChild(menu);
    }

    const canManage = _canManageRoom(room);
    const items = [];
    if (canManage) {
        items.push({ act: 'rename', icon: 'fa-pen',   label: 'Rename' });
        items.push({ act: 'delete', icon: 'fa-trash', label: 'Delete', danger: true });
    }
    items.push({ act: 'copy',   icon: 'fa-link',  label: 'Copy room name' });

    menu.innerHTML = items.map(it => `
        <button class="msg-action${it.danger ? ' danger' : ''}" data-act="${it.act}">
            <i class="fa-solid ${it.icon}"></i> <span>${it.label}</span>
        </button>
    `).join('');

    const rect = el.getBoundingClientRect();
    menu.style.left = Math.min(window.innerWidth - 200, Math.max(8, rect.left - 140)) + 'px';
    menu.style.top  = Math.min(window.innerHeight - 200, rect.top + 8) + 'px';
    menu.style.display = 'flex';

    const close = () => { menu.style.display = 'none'; };
    setTimeout(() => document.addEventListener('click', close, { once: true }), 30);

    menu.querySelectorAll('[data-act]').forEach(btn => {
        btn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            close();
            const act = btn.dataset.act;

            if (act === 'copy') {
                try { await navigator.clipboard.writeText(room.project_name || ''); } catch (_) {}
                return;
            }

            if (act === 'rename') {
                const next = prompt('Rename workspace:', room.project_name || '');
                if (next === null || next === room.project_name) return;
                const trimmed = next.trim();
                if (!trimmed) return;
                try {
                    const orgTypes = new Set(['department','team','meeting','organization']);
                    if (orgTypes.has(room.workspace_type) && room.organization_id) {
                        await api(`/orgs/${room.organization_id}/rooms/${room.id}`, 'PATCH', { name: trimmed });
                    } else {
                        await api(`/rooms/${room.id}`, 'PATCH', { project_name: trimmed });
                    }
                    await loadRooms();
                    showToast(`Renamed to "${trimmed}"`);
                } catch (e) { alert('Rename failed: ' + e.message); }
                return;
            }

            if (act === 'delete') {
                if (!confirm(`Delete workspace "${room.project_name}"?`)) return;
                try {
                    const orgTypes = new Set(['department','team','meeting','organization']);
                    if (orgTypes.has(room.workspace_type) && room.organization_id) {
                        await api(`/orgs/${room.organization_id}/rooms/${room.id}`, 'DELETE');
                    } else {
                        await api(`/rooms/${room.id}`, 'DELETE');
                    }
                    if (currentRoomId === room.id) {
                        currentRoomId = null;
                        showHomeState();
                    }
                    await loadRooms();
                    showToast(`Deleted "${room.project_name}"`);
                } catch (e) { alert('Delete failed: ' + e.message); }
            }
        });
    });
}

function showToast(msg) {
    let tray = document.getElementById('toastTray');
    if (!tray) {
        tray = document.createElement('div');
        tray.id = 'toastTray';
        tray.className = 'toast-tray';
        document.body.appendChild(tray);
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<div class="toast-icon"><i class="fa-solid fa-check"></i></div>
        <div class="toast-body"><div class="toast-title">${escapeHtml(msg)}</div></div>`;
    tray.appendChild(el);
    setTimeout(() => el.remove(), 2500);
}

// Inject triple-dot buttons into every sidebar room item
function _injectSidebarTripleDots() {
    const bar = document.getElementById('roomList');
    if (!bar) return;
    bar.querySelectorAll('.side-item').forEach(item => {
        if (item.querySelector('.side-kebab')) return;
        const roomId = item.dataset.room;
        const room = (typeof roomList !== 'undefined') ? roomList.find(r => r.id === roomId) : null;
        if (!room) return;

        const kebab = document.createElement('button');
        kebab.className = 'side-kebab';
        kebab.title = 'Workspace options';
        kebab.innerHTML = '<i class="fa-solid fa-ellipsis-vertical"></i>';
        kebab.addEventListener('click', (ev) => {
            ev.stopPropagation();
            _openRoomSidebarMenu(room, kebab);
        });
        item.appendChild(kebab);
    });
}

// Wrap renderRoomBar to inject after every render
const _origRenderRoomBarMenu = renderRoomBar;
renderRoomBar = function() {
    const r = _origRenderRoomBarMenu();
    setTimeout(_injectSidebarTripleDots, 0);
    return r;
};

setTimeout(_injectSidebarTripleDots, 300);
setTimeout(_injectSidebarTripleDots, 900);

console.log('[acd] SIDEBAR-MENU installed');

// ============================================================
// ACCD-CODE-CONSOLE (appended at EOF)
// ============================================================
document.addEventListener("DOMContentLoaded", () => {
    // Optional: add a floating button or wire any existing nav item
    // Example – call window.openCodePanel() from any button
    console.log("[ACCD] code console ready – call openCodePanel()");
});


// REMOVED: ACCD-INPUT-BOTTOM


// ============================================================
// ACCD-SCREEN-MODE (EOF)
// home-active  → home actions, no prompt
// workspace-active → prompt at bottom
// other screens → no prompt
// ============================================================
(function () {
  function setMode(mode) {
    document.body.classList.remove("home-active", "workspace-active");
    if (mode === "home") document.body.classList.add("home-active");
      try { document.dispatchEvent(new CustomEvent("acd-home")); } catch (e) {}
      try { if (window.acdInjectDocsButtons) setTimeout(window.acdInjectDocsButtons, 30); } catch (e) {}
    if (mode === "workspace") document.body.classList.add("workspace-active");

    const input = document.getElementById("inputArea");
    if (input) {
      if (mode === "workspace" &&
          !document.body.classList.contains("codespace-active")) {
        input.removeAttribute("hidden");
      } else {
        input.setAttribute("hidden", "");
      }
    }
    const home = document.getElementById("homeActions");
    if (home) {
      home.style.display = mode === "home" ? "flex" : "none";
    }
  }

  window.acdSetScreenMode = setMode;

  // Default after login: home
  document.addEventListener("DOMContentLoaded", function () {
    setMode("home");

    const btnCode = document.getElementById("btnHomeCode");
    const btnConsole = document.getElementById("btnHomeConsole");
    if (btnCode) {
      btnCode.addEventListener("click", function () {
        if (typeof window.openCodePanel === "function") window.openCodePanel();
        else if (typeof window.acdNav === "function") window.acdNav("code");
      });
    }
    if (btnConsole) {
      btnConsole.addEventListener("click", function () {
        // Open code screen focused on console (same space, scroll to bottom)
        if (typeof window.openCodePanel === "function") window.openCodePanel();
        setTimeout(function () {
          const c = document.getElementById("codeConsole");
          if (c) c.scrollIntoView({ behavior: "smooth", block: "end" });
        }, 200);
      });
    }
  });

  // When user opens a room/workspace, switch to workspace mode
  const _origLoadWs = window.loadWorkspaceMessages;
  if (typeof _origLoadWs === "function") {
    window.loadWorkspaceMessages = async function () {
      const r = await _origLoadWs.apply(this, arguments);
      setMode("workspace");
      return r;
    };
  }

  // Nav: home restores home mode; others clear workspace prompt
  const _origNav = window.acdNav;
  window.acdNav = function (action, el) {
    if (action === "home") {
      setMode("home");
      const chat = document.getElementById("chatBox");
      if (chat) chat.style.display = "";
      // ensure main visible
      const main = document.getElementById("mainScreen");
      if (main) {
        main.style.display = "flex";
        main.classList.add("active");
      }
      if (typeof window.hideCodeScreen === "function") window.hideCodeScreen();
    } else if (action === "code") {
      setMode(null);
      if (typeof window.openCodePanel === "function") window.openCodePanel();
      return false;
    } else {
      // messages, research, train, etc. — no prompt
      setMode(null);
      if (typeof window.hideCodeScreen === "function") window.hideCodeScreen();
    }
    if (typeof _origNav === "function") return _origNav(action, el);
    return false;
  };
})();

// ============================================================
// ACCD-HOME-HUB-V2 (EOF)
// Home body: Messages, Search, Files, Train, Codespace
// Prompt input ONLY when a workspace room is open
// Messages → openDMPanel; never leave mainScreen blank
// ============================================================
(function () {
  function hideCodespace() {
    var panel = document.getElementById("codePanel");
    if (panel) panel.style.setProperty("display", "none", "important");
  }

  function setHomeMode(on) {
    document.body.classList.toggle("home-active", !!on);
    document.body.classList.toggle("workspace-active", !on && !!window.currentRoomId);
    var hub = document.getElementById("homeHub");
    var input = document.getElementById("inputArea");
    if (hub) hub.style.display = on ? "flex" : "none";
    if (input) {
      if (!on && window.currentRoomId &&
          !document.body.classList.contains("codespace-active")) {
        input.removeAttribute("hidden");
      } else {
        input.setAttribute("hidden", "");
      }
    }
  }

  function closeAllHubPanels() {
    ["researchPanel", "dmPanel", "docsPanel", "searchPanel"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = "none";
    });
    var tm = document.getElementById("trainingModal");
    if (tm) tm.style.display = "none";
    hideCodespace();
  }

  function openHub(which) {
    closeAllHubPanels();
    setHomeMode(false);
    if (which === "messages") {
      var dm = document.getElementById("dmPanel");
      if (dm) {
        dm.style.display = "block";
        try { if (typeof openDMPanel === "function") openDMPanel(); } catch (e) {}
        try { if (typeof loadDMConversations === "function") loadDMConversations(); } catch (e) {}
      }
      return;
    }
    if (which === "search") {
      var sp = document.getElementById("searchPanel") || document.getElementById("researchPanel");
      if (sp) {
        sp.style.display = "block";
        try { if (typeof openResearch === "function") openResearch(); } catch (e) {}
      }
      return;
    }
    if (which === "docs") {
      var dp = document.getElementById("docsPanel");
      if (dp) {
        dp.style.display = "block";
        try { if (typeof openDocuments === "function") openDocuments(); } catch (e) {}
      }
      return;
    }
    if (which === "train") {
      var tr = document.getElementById("trainingModal");
      if (tr) tr.style.display = "flex";
      return;
    }
    if (which === "codespace") {
      if (typeof window.openCodePanel === "function") window.openCodePanel();
      return;
    }
    if (which === "home") {
      setHomeMode(true);
      // keep mainScreen active
      var main = document.getElementById("mainScreen");
      if (main) {
        main.classList.add("active");
        main.style.display = "flex";
      }
    }
  }

  window.acdOpenHub = openHub;
  window.acdSetHomeMode = setHomeMode;

  // Override/wrap nav so messages always work
  var _nav = window.acdNav;
  window.acdNav = function (action, el) {
    document.querySelectorAll(".nav-link").forEach(function (n) {
      n.classList.remove("active");
    });
    if (el) el.classList.add("active");

    if (action === "home") {
      openHub("home");
      return false;
    }
    if (action === "messages") {
      openHub("messages");
      return false;
    }
    if (action === "research") {
      openHub("search");
      return false;
    }
    if (action === "workspace") {
      openHub("docs");
      return false;
    }
    if (action === "train") {
      openHub("train");
      return false;
    }
    if (action === "code") {
      openHub("codespace");
      return false;
    }
    if (typeof _nav === "function") return _nav(action, el);
    return false;
  };

  document.addEventListener("DOMContentLoaded", function () {
    setHomeMode(true);
    document.querySelectorAll("[data-hub]").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        openHub(btn.getAttribute("data-hub"));
      });
    });
  });

  // When a room opens → workspace mode (show prompt)
  if (typeof window.openRoom === "function") {
    var _or = window.openRoom;
    window.openRoom = async function () {
      var r = await _or.apply(this, arguments);
      setHomeMode(false);
      var input = document.getElementById("inputArea");
      if (input) input.style.setProperty("display", "flex", "important");
      var hub = document.getElementById("homeHub");
      if (hub) hub.style.display = "none";
      return r;
    };
  }
})();


// ============================================================
// ACCD-FIX-ORG-HOME-NAV (EOF — do not interleave)
// 1) hasOrg: true if any org membership (not only has_org flag)
// 2) Home: never show query prompt; clear currentRoomId on home
// 3) Hide bottom-nav duplicates (search/messages/train/workspace)
//    those live on Home body only
// 4) Do not remap workspace→docs (that broke org hamburger rooms)
// ============================================================
(function () {
  // --- Strengthen hasOrg after loadMe ---
  if (typeof loadMe === "function") {
    var _loadMe = loadMe;
    loadMe = async function () {
      await _loadMe.apply(this, arguments);
      try {
        var orgs = (currentUser && currentUser.orgs) || [];
        if (orgs.length > 0) {
          hasOrg = true;
          if (!activeOrgId) {
            var active = orgs.filter(function (o) { return o.credential_active; });
            activeOrgId = (active[0] && active[0].org_id) || orgs[0].org_id || null;
          }
        }
        if (typeof renderRoomBar === "function") renderRoomBar();
        var btnOrg = document.getElementById("btnOrg");
        if (btnOrg) btnOrg.style.display = hasOrg ? "" : "none";
      } catch (e) {}
    };
  }

  // --- Input: home = hidden; only when currentRoomId set ---
  if (typeof updateInputVisibility === "function") {
    var _uiv = updateInputVisibility;
    updateInputVisibility = function () {
      _uiv.apply(this, arguments);
      var inputArea = document.getElementById("inputArea");
      var onHome = !currentRoomId || document.body.classList.contains("home-active");
      if (onHome && inputArea) {
        inputArea.setAttribute("hidden", "");
      }
    };
  }

  function hideDuplicateNav() {
    document.querySelectorAll(".bottom-nav .nav-link, .top-nav .nav-link").forEach(function (link) {
      var a = link.getAttribute("data-action");
      if (a && a !== "home") {
        link.style.display = "none";
      }
    });
  }

  function goHomeStrict() {
    document.body.classList.remove("codespace-active", "ws-room-active");
    document.body.classList.add("home-active");
    document.body.classList.remove("workspace-active");
    currentRoomId = null;
    try { localStorage.removeItem("acd_last_room"); } catch (e) {}
    // close overlays
    ["researchPanel", "dmPanel", "docsPanel", "searchPanel"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = "none";
    });
    var panel = document.getElementById("codePanel");
    if (panel) panel.style.setProperty("display", "none", "important");
    var hub = document.getElementById("homeHub");
    if (hub) hub.style.display = "flex";
    if (typeof showHomeState === "function") {
      try { showHomeState(); } catch (e) {}
    }
    if (typeof updateInputVisibility === "function") updateInputVisibility();
    if (typeof renderRoomBar === "function") renderRoomBar();
  }

  window.acdGoHomeStrict = goHomeStrict;

  // Nav: only home uses showHomeState; messages/research use existing panels
  // DO NOT map workspace → docs (sidebar hamburger owns workspaces)
  var _nav = window.acdNav;
  window.acdNav = function (action, el) {
    document.querySelectorAll(".nav-link").forEach(function (n) {
      n.classList.remove("active");
    });
    if (el) el.classList.add("active");

    if (action === "home") {
      goHomeStrict();
      return false;
    }
    // leave workspace action to original (sidebar / rooms) — critical for org
    if (action === "workspace") {
      document.body.classList.remove("home-active");
      if (typeof _nav === "function") return _nav(action, el);
      // open sidebar for room list
      try {
        var sb = document.getElementById("btnSidebar");
        if (sb) sb.click();
      } catch (e) {}
      return false;
    }
    if (action === "messages") {
      document.body.classList.remove("home-active");
      var hub = document.getElementById("homeHub");
      if (hub) hub.style.display = "none";
      if (typeof openDMPanel === "function") openDMPanel();
      return false;
    }
    if (action === "research") {
      document.body.classList.remove("home-active");
      var hub2 = document.getElementById("homeHub");
      if (hub2) hub2.style.display = "none";
      try { if (typeof openResearch === "function") openResearch(); } catch (e) {}
      var sp = document.getElementById("searchPanel") || document.getElementById("researchPanel");
      if (sp) sp.style.display = "block";
      return false;
    }
    if (action === "train") {
      document.body.classList.remove("home-active");
      var tr = document.getElementById("trainingModal");
      if (tr) tr.style.display = "flex";
      return false;
    }
    if (typeof _nav === "function") return _nav(action, el);
    return false;
  };

  document.addEventListener("DOMContentLoaded", function () {
    hideDuplicateNav();
    // re-hide after any late nav paint
    setTimeout(hideDuplicateNav, 500);
    setTimeout(function () {
      if (typeof loadMe === "function") loadMe().then(function () {
        if (typeof renderRoomBar === "function") renderRoomBar();
      });
    }, 300);
  });
})();


// ============================================================
// ACCD-CHAT-P0-FIX (EOF) — input + double-bubble + multi-room AI
// Does NOT touch createRoom / org membership / sandbox runner.
// ============================================================
(function () {
  // Content fingerprint for messages that lack stable ids
  function _fp(role, text) {
    return role + "::" + String(text || "").slice(0, 240);
  }
  if (typeof window._acdRenderedFp !== "object") {
    window._acdRenderedFp = new Set();
  }

  // --- 1) ONE rule for prompt visibility ---
  function acdForceRoomInput() {
    var ia = document.getElementById("inputArea");
    if (!ia) return;
    var onMain = document.getElementById("mainScreen") &&
      document.getElementById("mainScreen").classList.contains("active");
    var inRoom = !!(typeof currentRoomId !== "undefined" && currentRoomId);
    // Room state controls visibility; CSS owns composer layout.
    var codespaceOpen = document.body.classList.contains("codespace-active");
    if (onMain && inRoom && !codespaceOpen) {
      document.body.classList.remove("home-active");
      document.body.classList.add("workspace-active");
      ia.removeAttribute("hidden");
    } else {
      ia.setAttribute("hidden", "");
      if (onMain && !inRoom) {
        document.body.classList.add("home-active");
        document.body.classList.remove("workspace-active");
      }
    }
  }
  window.acdForceRoomInput = acdForceRoomInput;

  // Re-assert when a room opens
  if (typeof openRoom === "function") {
    var _or = openRoom;
    openRoom = async function (id) {
      if (typeof _renderedIds !== "undefined" && _renderedIds.clear) _renderedIds.clear();
      window._acdRenderedFp = new Set();
      var r = await _or.apply(this, arguments);
      acdForceRoomInput();
      setTimeout(acdForceRoomInput, 50);
      setTimeout(acdForceRoomInput, 300);
      return r;
    };
  }

  // Kill home interval that may hide input while in a room
  if (typeof updateInputVisibility === "function") {
    var _uiv = updateInputVisibility;
    updateInputVisibility = function () {
      _uiv.apply(this, arguments);
      acdForceRoomInput();
    };
  }

  // --- 2) Dedup appendMessage / appendFrameMessage ---

  if (typeof appendFrameMessage === "function") {
    var _af = appendFrameMessage;
    appendFrameMessage = function (role, frames, followUps) {
      var sig = "";
      try { sig = JSON.stringify(frames).slice(0, 300); } catch (e) { sig = String(frames); }
      var key = _fp(role, "frames:" + sig);
      if (window._acdRenderedFp.has(key)) return;
      window._acdRenderedFp.add(key);
      return _af(role, frames, followUps);
    };
  }

  // --- 3) sendMessage: do not paint AI twice if WS already has id ---
  if (typeof sendMessage === "function") {
    var _sm = sendMessage;
    sendMessage = async function (text, isFirst) {
      // Multi-person rooms: ensure @AI is preserved (server gates on it)
      var room = (typeof roomList !== "undefined" && roomList)
        ? roomList.find(function (r) { return r.id === currentRoomId; })
        : null;
      var members = room && (room.member_count || 1);
      // Server rule: 2+ members need @AI — client just sends content as typed
      var result = await _sm.apply(this, arguments);
      acdForceRoomInput();
      return result;
    };
  }

  // Periodic re-assert only while a room is open (stops disappear)
  setInterval(function () {
    if (typeof currentRoomId !== "undefined" && currentRoomId) acdForceRoomInput();
  }, 800);

  document.addEventListener("DOMContentLoaded", acdForceRoomInput);
  setTimeout(acdForceRoomInput, 200);
})();


/* wsRoomChrome: home hides composer; room shows composer + header calls */
(function () {
  function setRoomChrome(active) {
    document.body.classList.toggle("ws-room-active", !!active);
    document.body.classList.toggle("ws-home", !active);
    var ia = document.getElementById("inputArea");
    if (ia) {
      if (active && !document.body.classList.contains("codespace-active")) {
        ia.removeAttribute("hidden");
      } else {
        ia.setAttribute("hidden", "");
      }
    }
    ["btnVoiceCall", "btnVideoCall"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = active ? "" : "none";
    });
  }
  window.wsRoomChrome = setRoomChrome;
  document.addEventListener("DOMContentLoaded", function () {
    setRoomChrome(false);
    var vc = document.getElementById("btnVoiceCall");
    var vd = document.getElementById("btnVideoCall");
    if (vc) vc.onclick = function () { console.log("voice-call stub"); };
    if (vd) vd.onclick = function () { console.log("video-call stub"); };
  });
})();

// ACCD-FILE-VIDEO-UPLOAD — same main payload path as image/voice
async function uploadGenericFile(file, kind) {
    const fd = new FormData();
    fd.append('file', file, file.name || (kind + '.bin'));
    const path = kind === 'video' ? '/uploads/video' : (kind === 'file' ? '/uploads/file' : '/uploads/image');
    let res = await fetch(_apiBase() + path, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` },
        body: fd,
    });
    // fallback: reuse image endpoint if specialized route missing
    if (res.status === 404 && path !== '/uploads/image') {
        res = await fetch(_apiBase() + '/uploads/image', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${authToken}` },
            body: fd,
        });
    }
    const text = await res.text();
    if (!res.ok) throw new Error(res.status + ' ' + text.slice(0, 200));
    return JSON.parse(text);
}

(function wireFileVideoAttach() {
    function bind(btnId, inputId, kind) {
        const btn = document.getElementById(btnId);
        const input = document.getElementById(inputId);
        if (!btn || !input) return;
        btn.addEventListener('click', () => input.click());
        input.addEventListener('change', async () => {
            const f = input.files && input.files[0];
            input.value = '';
            if (!f) return;
            if (!currentRoomId) { alert('Open a room first.'); return; }
            btn.disabled = true;
            try {
                const up = await uploadGenericFile(f, kind);
                await postMessageWithAttachment({ text: '', attachmentId: up.id });
            } catch (e) {
                alert(kind + ' upload failed: ' + e.message);
            } finally {
                btn.disabled = false;
            }
        });
    }
    bind('btnAttachFile', 'fileInput', 'file');
    bind('btnShareVideo', 'videoInput', 'video');
})();

// ============================================================================
// ACCD-VOICE-READER-IMG-INSPECT
// ============================================================================
let _imgInspectSource = null; // HTMLImageElement
let _imgInspectFile = null;

function openImageInspect(file) {
    if (!currentRoomId) { alert('Open a room first.'); return; }
    _imgInspectFile = file;
    const modal = document.getElementById('imageInspectModal');
    const canvas = document.getElementById('imgInspectCanvas');
    const tag = document.getElementById('imgTagComment');
    const range = document.getElementById('imgCropMargin');
    if (!modal || !canvas) return;
    if (tag) tag.value = '';
    if (range) range.value = '0';
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = function () {
        _imgInspectSource = img;
        drawImageInspect();
        URL.revokeObjectURL(url);
        modal.style.display = 'flex';
    };
    img.onerror = function () {
        URL.revokeObjectURL(url);
        alert('Could not load image for inspect');
    };
    img.src = url;
}

function drawImageInspect() {
    const canvas = document.getElementById('imgInspectCanvas');
    const range = document.getElementById('imgCropMargin');
    const img = _imgInspectSource;
    if (!canvas || !img) return;
    const marginPct = Math.max(0, Math.min(40, Number(range && range.value) || 0)) / 100;
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    const mx = Math.floor(sw * marginPct);
    const my = Math.floor(sh * marginPct);
    const cw = Math.max(1, sw - 2 * mx);
    const ch = Math.max(1, sh - 2 * my);
    const maxW = 480;
    const scale = Math.min(1, maxW / cw);
    canvas.width = Math.floor(cw * scale);
    canvas.height = Math.floor(ch * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, mx, my, cw, ch, 0, 0, canvas.width, canvas.height);
}

async function commitImageInspect() {
    const canvas = document.getElementById('imgInspectCanvas');
    const tagEl = document.getElementById('imgTagComment');
    const modal = document.getElementById('imageInspectModal');
    if (!canvas) return;
    const comment = (tagEl && tagEl.value || '').trim();
    await new Promise((resolve, reject) => {
        canvas.toBlob(async (blob) => {
            if (!blob) { reject(new Error('crop failed')); return; }
            try {
                const file = new File([blob], (_imgInspectFile && _imgInspectFile.name) || 'image.jpg', {
                    type: blob.type || 'image/jpeg',
                });
                const up = await uploadImage(file);
                await postMessageWithAttachment({
                    text: comment || '',
                    attachmentId: up.id,
                });
                if (modal) modal.style.display = 'none';
                _imgInspectSource = null;
                _imgInspectFile = null;
                resolve();
            } catch (e) {
                reject(e);
            }
        }, 'image/jpeg', 0.92);
    }).catch((e) => alert('Image send failed: ' + e.message));
}

(function wireImageInspectUI() {
    const range = document.getElementById('imgCropMargin');
    if (range) range.addEventListener('input', drawImageInspect);
    const cancel = document.getElementById('btnImgInspectCancel');
    if (cancel) cancel.addEventListener('click', () => {
        const modal = document.getElementById('imageInspectModal');
        if (modal) modal.style.display = 'none';
        _imgInspectSource = null;
        _imgInspectFile = null;
    });
    const send = document.getElementById('btnImgInspectSend');
    if (send) send.addEventListener('click', () => { commitImageInspect(); });
})();


// REMOVED: ACCD-HOME-CODESPACE (dup of CLEAN-UI)

// =============================================================================
// ACCD-CLEAN-UI (single controller — no force-show, no duplicate routers)
// =============================================================================
(function () {
  function setPrompt(on) {
    var ia = document.getElementById("inputArea");
    if (!ia) return;

    // JavaScript owns visibility state; CSS owns layout and positioning.
    [
      "display", "visibility", "pointer-events",
      "position", "bottom", "left", "right", "z-index"
    ].forEach(function (property) {
      ia.style.removeProperty(property);
    });

    if (on) {
      ia.removeAttribute("hidden");
    } else {
      ia.setAttribute("hidden", "");
    }
  }

  window.updateInputVisibility = function () {
    var ms = document.getElementById("mainScreen");
    var onMain = !!(ms && ms.classList.contains("active"));
    var inRoom = !!(onMain && typeof currentRoomId !== "undefined" && currentRoomId);
    document.body.classList.toggle("workspace-active", inRoom);
    document.body.classList.toggle("home-active", !!(onMain && !inRoom));
    setPrompt(inRoom);
    var hub = document.getElementById("homeHub");
    if (hub) hub.style.display = (onMain && !inRoom) ? "flex" : "none";
  };

  window.acdOpenCodespace = function (ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    // Codespace is an overlay, not a workspace composer state.
    document.body.classList.add("codespace-active");
    var input = document.getElementById("inputArea");
    if (input) input.setAttribute("hidden", "");

    // Do not call acdNav — its default case is home
    if (typeof window.openCodePanel === "function") {
      try { window.openCodePanel(); } catch (e) {}
    }
    var panel = document.getElementById("codePanel");
    if (panel) {
      panel.style.setProperty("display", "flex", "important");
      panel.style.flexDirection = "column";
      panel.style.zIndex = "9999";
    }
    setPrompt(false);
    return false;
  };

  document.addEventListener("click", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest("#codePanel")) return;
    var b = ev.target && ev.target.closest &&
      ev.target.closest("#btnHomeCode, [data-hub=codespace]");
    if (!b) return;
    if (typeof window.acdOpenCodespace === "function") window.acdOpenCodespace(ev);
  }, false);

  setTimeout(window.updateInputVisibility, 0);
  setTimeout(window.updateInputVisibility, 400);

  // Keep Codespace actions out of acdNav's default-home branch.
  var originalNav = window.acdNav;
  if (!window.__acdCodespaceNavWrapped) {
    window.acdNav = function (action, el) {
      if (action === "code" || action === "codespace") {
        window.acdOpenCodespace(null);
        return false;
      }
      return typeof originalNav === "function"
        ? originalNav(action, el)
        : false;
    };
    window.__acdCodespaceNavWrapped = true;
  }


  // ACCD-ROOM-OPEN-IMMEDIATE-V1
  // Enter workspace mode immediately; never route through Home first.
  if (!window.__acdImmediateRoomOpenInstalled &&
      typeof window.openRoom === "function") {
    var _acdOpenRoomImmediate = window.openRoom;

    window.openRoom = function (roomId) {
      var main = document.getElementById("mainScreen");
      var input = document.getElementById("inputArea");
      var hub = document.getElementById("homeHub");

      if (roomId && main && main.classList.contains("active")) {
        document.body.classList.remove("home-active", "codespace-active");
        document.body.classList.add("workspace-active", "ws-room-active");
        try { document.dispatchEvent(new CustomEvent("acd-room-open")); } catch (e) {}
        try { if (window.acdInjectDocsButtons) setTimeout(window.acdInjectDocsButtons, 50); } catch (e) {}


        if (input) input.removeAttribute("hidden");
        if (hub) hub.style.display = "none";
      }

      // Start room loading only after the visible state has switched.
      var result;
      try {
        result = _acdOpenRoomImmediate.apply(this, arguments);
      } catch (error) {
        throw error;
      }

      return Promise.resolve(result).then(function (value) {
        var inRoom = !!(
          main &&
          main.classList.contains("active") &&
          typeof currentRoomId !== "undefined" &&
          currentRoomId
        );

        document.body.classList.toggle("workspace-active", inRoom);
        document.body.classList.toggle("ws-room-active", inRoom);
        document.body.classList.toggle("home-active", !!(
          main && main.classList.contains("active") && !inRoom
        ));

        if (input) {
          if (inRoom && !document.body.classList.contains("codespace-active")) {
            input.removeAttribute("hidden");
          } else {
            input.setAttribute("hidden", "");
          }
        }

        if (hub) hub.style.display = inRoom ? "none" : "flex";
        return value;
      });
    };

    window.__acdImmediateRoomOpenInstalled = true;
  }

  console.log("[acd] CLEAN-UI only");
})();

// ACCD-CODEPANEL-CLICK-PASS
document.addEventListener("click", function (ev) {
  if (ev.target && ev.target.closest && ev.target.closest("#codePanel button")) {
    /* allow codespace toolbar; do not stop */
  }
}, true);


// ACCD-UI-SINGLE — one visibility + codespace open path (last wins)
(function () {
  function applyChrome() {
    try {
      var onMain = !!(document.getElementById("mainScreen") &&
        document.getElementById("mainScreen").classList.contains("active"));
      var inRoom = !!(onMain && typeof currentRoomId !== "undefined" && currentRoomId);
      var codeOn = false;
      try {
        var panel = document.getElementById("codePanel");
        codeOn = !!(panel && panel.style && panel.style.display && panel.style.display !== "none" &&
          window.getComputedStyle(panel).display !== "none");
      } catch (e) {}
      document.body.classList.toggle("workspace-active", inRoom && !codeOn);
      document.body.classList.toggle("ws-room-active", inRoom && !codeOn);
      document.body.classList.toggle("home-active", !!(onMain && !currentRoomId && !codeOn));
      document.body.classList.toggle("codespace-active", codeOn);
      var ia = document.getElementById("inputArea");
      if (ia) {
        if (inRoom && !codeOn) {
          ia.removeAttribute("hidden");
          ia.style.setProperty("display", "flex", "important");
          ia.style.setProperty("visibility", "visible", "important");
          ia.style.setProperty("pointer-events", "auto", "important");
        } else {
          ia.style.setProperty("display", "none", "important");
          ia.style.setProperty("pointer-events", "none", "important");
        }
      }
    } catch (e) {
      console.warn("[acd-ui-single]", e);
    }
  }

  function openCs(ev) {
    if (ev) {
      try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {}
    }
    document.body.classList.add("codespace-active");
    document.body.classList.remove("home-active");
    if (typeof window.openCodePanel === "function") {
      try { window.openCodePanel(); } catch (e) { console.warn("[cs]", e); }
    }
    var panel = document.getElementById("codePanel");
    if (panel) {
      panel.style.setProperty("display", "flex", "important");
      panel.style.zIndex = "9999";
      panel.style.pointerEvents = "auto";
    }
    applyChrome();
    return false;
  }
  window.acdOpenCodespace = openCs;
  window.acdApplyChrome = applyChrome;

  // single click path for hub codespace
  document.addEventListener("click", function (ev) {
    if (ev.target.closest && ev.target.closest("#codePanel")) return;
    var b = ev.target.closest && ev.target.closest("#btnHomeCode, [data-hub=codespace]");
    if (!b) return;
    openCs(ev);
  }, false);

  var _nav = window.acdNav;
  window.acdNav = function (action, el) {
    if (action === "code" || action === "codespace") return openCs(null);
    return typeof _nav === "function" ? _nav(action, el) : false;
  };

  // wrap visibility once more as last layer — calls prior chain then normalize classes
  if (typeof window.updateInputVisibility === "function" || typeof updateInputVisibility === "function") {
    var _u = window.updateInputVisibility || updateInputVisibility;
    var wrapped = function () {
      try { _u.apply(this, arguments); } catch (e) {}
      applyChrome();
    };
    window.updateInputVisibility = wrapped;
    try { updateInputVisibility = wrapped; } catch (e) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { setTimeout(applyChrome, 0); });
  } else {
    setTimeout(applyChrome, 0);
  }
  console.log("[acd] UI-SINGLE installed");
})();


// ACCD-WS-OPEN-FIX
(function () {
  function seatRoomChrome() {
    try {
      document.body.classList.add("workspace-active", "ws-room-active");
      document.body.classList.remove("home-active", "codespace-active");
      var main = document.getElementById("mainScreen");
      if (main) { main.classList.add("active", "workspace-on"); main.style.display = ""; }
      var ia = document.getElementById("inputArea");
      if (ia) { ia.removeAttribute("hidden"); ia.style.setProperty("display", "flex", "important"); }
      if (typeof updateInputVisibility === "function") updateInputVisibility();
      if (typeof window.acdApplyChrome === "function") window.acdApplyChrome();
    } catch (e) {}
  }
  function scrollChatToEnd() {
    var box = document.getElementById("chatBox");
    if (!box) return;
    requestAnimationFrame(function () {
      box.scrollTop = box.scrollHeight + 200;
      var last = box.lastElementChild;
      if (last && last.scrollIntoView) {
        try { last.scrollIntoView({ block: "end" }); } catch (e) {}
      }
    });
  }
  function wrapOpen() {
    var fn = window.openRoom || (typeof openRoom !== "undefined" ? openRoom : null);
    if (!fn || fn._acdWsFix) return;
    var wrapped = async function (id) {
      if (!id) return;
      try { if (typeof closeSidebar === "function") closeSidebar(); } catch (e) {}
      seatRoomChrome();
      var r = await fn.apply(this, arguments);
      seatRoomChrome();
      setTimeout(scrollChatToEnd, 40);
      setTimeout(scrollChatToEnd, 250);
      return r;
    };
    wrapped._acdWsFix = true;
    window.openRoom = wrapped;
    try { openRoom = wrapped; } catch (e) {}
  }
  wrapOpen();
  setTimeout(wrapOpen, 500);
  setTimeout(wrapOpen, 1500);

  // home tools + room codespace + workspace head docs
  function inject() {
    // ACCD: no Codespace/Sheet/Workspace on header/nav — home hub + room docs only
    var hub = document.getElementById("homeActions") || document.getElementById("homeHub");
    if (hub && !document.getElementById("homeToolsMenu")) {
      var wrap = document.createElement("div");
      wrap.id = "homeToolsMenu";
      wrap.innerHTML = '<button type="button" class="btn" id="btnHomeTools">Tools ▾</button><div id="homeToolsDrop" style="display:none;background:#0f172a;border:1px solid #334155;border-radius:8px;padding:6px;position:absolute;z-index:80"><button type="button" class="btn" data-t="pdf">PDF</button><button type="button" class="btn" data-t="zip">ZIP</button><button type="button" class="btn" data-t="sheet">Sheet</button></div>';
      wrap.style.cssText = "position:relative;display:inline-block;margin:4px;";
      hub.appendChild(wrap);
      var drop = wrap.querySelector("#homeToolsDrop");
      wrap.querySelector("#btnHomeTools").onclick = function () {
        drop.style.display = drop.style.display === "none" ? "block" : "none";
      };
      drop.querySelectorAll("[data-t]").forEach(function (btn) {
        btn.onclick = function () {
          drop.style.display = "none";
          var k = btn.getAttribute("data-t");
          if (k === "pdf" || k === "zip") {
            if (window.acdOpenCodespace) window.acdOpenCodespace();
            alert(k.toUpperCase() + ": ask @AI (doc.pdf.create / archive.zip.create) or use codespace");
          }
          if (k === "sheet" && window.acdOpenSheet) window.acdOpenSheet();
        };
      });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", inject);
  else inject();
  setTimeout(inject, 800);
  console.log("[acd] WS-OPEN-FIX");
})();


// ACCD-WS-OPEN-V3 — first sidebar tap must open room, never flash home
(function () {
  var opening = false;
  var openingId = null;

  function seat(id) {
    try {
      if (id) {
        try { currentRoomId = id; } catch (e) {}
        try { window.currentRoomId = id; } catch (e) {}
      }
      document.body.classList.add("workspace-active", "ws-room-active");
      document.body.classList.remove("home-active", "codespace-active");
      var main = document.getElementById("mainScreen");
      if (main) {
        main.classList.add("active", "workspace-on");
        main.style.setProperty("display", "flex", "important");
      }
      var hub = document.getElementById("homeHub");
      if (hub) hub.style.display = "none";
      var welcome = document.querySelector(".home-welcome");
      if (welcome && welcome.parentElement) {
        // leave; openRoom will clear chatBox
      }
      var ia = document.getElementById("inputArea");
      if (ia) {
        ia.removeAttribute("hidden");
        ia.style.setProperty("display", "flex", "important");
        ia.style.setProperty("visibility", "visible", "important");
      }
      try { if (typeof closeSidebar === "function") closeSidebar(); } catch (e) {}
      try { if (typeof updateInputVisibility === "function") updateInputVisibility(); } catch (e) {}
      try { if (typeof window.acdApplyChrome === "function") window.acdApplyChrome(); } catch (e) {}
    } catch (e) {
      console.warn("[ws-open-v3] seat", e);
    }
  }

  // Block showHomeState while a room open is in flight
  if (typeof window.showHomeState === "function" || typeof showHomeState === "function") {
    var _sh = window.showHomeState || showHomeState;
    var guarded = function () {
      if (opening || (window.currentRoomId || (typeof currentRoomId !== "undefined" && currentRoomId))) {
        console.log("[ws-open-v3] skip showHomeState (room open)");
        return;
      }
      return _sh.apply(this, arguments);
    };
    window.showHomeState = guarded;
    try { showHomeState = guarded; } catch (e) {}
  }

  function wrapOpenRoom() {
    var prev = window.openRoom;
    if (typeof prev !== "function") return;
    if (prev._acdV3) return;
    var wrapped = async function (id) {
      id = id || arguments[0];
      if (!id) {
        console.warn("[ws-open-v3] openRoom without id");
        return;
      }
      opening = true;
      openingId = id;
      seat(id);
      try {
        localStorage.setItem("acd_last_room", String(id));
      } catch (e) {}
      try {
        var r = await prev.apply(this, arguments);
        seat(id);
        return r;
      } finally {
        opening = false;
        openingId = null;
        seat(id);
        setTimeout(function () {
          var box = document.getElementById("chatBox");
          if (box) box.scrollTop = box.scrollHeight + 200;
        }, 100);
      }
    };
    wrapped._acdV3 = true;
    window.openRoom = wrapped;
    try { openRoom = wrapped; } catch (e) {}
  }

  // Capture-phase: sidebar room click always routes to openRoom
  document.addEventListener(
    "click",
    function (ev) {
      var el = ev.target && ev.target.closest && ev.target.closest("[data-room], .side-item[data-room]");
      if (!el) return;
      var rid = el.getAttribute("data-room") || el.dataset.room;
      if (!rid) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof window.openRoom === "function") {
        window.openRoom(rid);
      }
    },
    true
  );

  wrapOpenRoom();
  setTimeout(wrapOpenRoom, 300);
  setTimeout(wrapOpenRoom, 1200);
  console.log("[acd] WS-OPEN-V3 installed");
})();


// ACCD-WS-OPEN-V4 — single open gate; home cannot clear room mid-open
(function () {
  var gate = { opening: false, id: null };

  function seat(id) {
    if (id) {
      try { currentRoomId = id; window.currentRoomId = id; } catch (e) {}
    }
    document.body.classList.add("workspace-active", "ws-room-active");
    document.body.classList.remove("home-active", "codespace-active");
    var main = document.getElementById("mainScreen");
    if (main) {
      main.classList.add("active", "workspace-on");
      main.style.setProperty("display", "flex", "important");
    }
    var hub = document.getElementById("homeHub");
    if (hub) hub.style.setProperty("display", "none", "important");
    var ia = document.getElementById("inputArea");
    if (ia) {
      ia.removeAttribute("hidden");
      ia.style.setProperty("display", "flex", "important");
    }
    try { if (typeof closeSidebar === "function") closeSidebar(); } catch (e) {}
  }

  var _sh = window.showHomeState;
  if (typeof _sh === "function") {
    window.showHomeState = function () {
      if (gate.opening) {
        console.log("[ws-v4] block showHomeState during open");
        return;
      }
      var rid = window.currentRoomId || (typeof currentRoomId !== "undefined" ? currentRoomId : null);
      if (rid) {
        console.log("[ws-v4] block showHomeState; room active", rid);
        return;
      }
      return _sh.apply(this, arguments);
    };
    try { showHomeState = window.showHomeState; } catch (e) {}
  }

  function installOpen() {
    var prev = window.openRoom;
    if (typeof prev !== "function" || prev._acdV4) return;
    var wrapped = async function (id) {
      id = id || arguments[0];
      if (!id) return;
      gate.opening = true;
      gate.id = id;
      seat(id);
      try { localStorage.setItem("acd_last_room", String(id)); } catch (e) {}
      try {
        return await prev.apply(this, arguments);
      } finally {
        seat(id);
        gate.opening = false;
        gate.id = null;
      }
    };
    wrapped._acdV4 = true;
    window.openRoom = wrapped;
    try { openRoom = wrapped; } catch (e) {}
  }

  document.addEventListener("click", function (ev) {
    var el = ev.target && ev.target.closest && ev.target.closest("[data-room]");
    if (!el) return;
    var rid = el.getAttribute("data-room");
    if (!rid) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (window.openRoom) window.openRoom(rid);
  }, true);

  installOpen();
  setTimeout(installOpen, 200);
  setTimeout(installOpen, 1000);
  setTimeout(installOpen, 2500);
  console.log("[acd] WS-OPEN-V4");
})();


// ACCD-MODE-GUARD-V1
(function () {
  function leaveCodespace() {
    document.body.classList.remove("codespace-active");
    var panel = document.getElementById("codePanel");
    if (panel) panel.style.setProperty("display", "none", "important");
    if (typeof window.acdCloseDocs === "function") try { window.acdCloseDocs(); } catch (e) {}
  }
  var _show = typeof showHomeState === "function" ? showHomeState : null;
  if (_show) {
    showHomeState = function () {
      leaveCodespace();
      try {
        if (typeof currentRoomId !== "undefined") currentRoomId = null;
        window.currentRoomId = null;
      } catch (e) {}
      document.body.classList.remove("workspace-active");
      document.body.classList.add("home-active");
      var r = _show.apply(this, arguments);
      if (typeof window.updateInputVisibility === "function") {
        try { window.updateInputVisibility(); } catch (e) {}
      }
      return r;
    };
  }
  // Codespace must not fall through to home routers
  var _open = window.acdOpenCodespace;
  window.acdOpenCodespace = function (ev) {
    if (ev) { try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {} }
    document.body.classList.add("codespace-active");
    document.body.classList.remove("home-active");
    if (typeof _open === "function") return _open.apply(this, arguments);
    if (typeof window.openCodePanel === "function") window.openCodePanel();
    return false;
  };
  console.log("[acd] MODE-GUARD-V1");
})();

// ACCD-PHASE0-UI — single codespace open; docs only on home (see gsp_docs injectButtons)
(function () {
  if (window.__ACCD_PHASE0_UI) return;
  window.__ACCD_PHASE0_UI = true;

  function closeDocsSafe() {
    try {
      if (typeof window.acdCloseDocs === "function") window.acdCloseDocs();
    } catch (e) {}
    var docs = document.getElementById("gspDocsPanel");
    if (docs) {
      docs.style.display = "none";
      docs.classList.remove("acd-open");
    }
    document.querySelectorAll("#roomDocsStrip, .acd-room-docs").forEach(function (n) {
      try { n.style.display = "none"; } catch (e) {}
    });
    // never delete strips — reinject on next home/room
    try { if (window.acdInjectDocsButtons) window.acdInjectDocsButtons(); } catch (e) {}
  }

  function revealCodePanel() {
    var panel = document.getElementById("codePanel");
    if (!panel) {
      console.error("[phase0] #codePanel missing");
      return null;
    }
    panel.style.setProperty("display", "flex", "important");
    panel.style.setProperty("z-index", "12000", "important");
    panel.style.setProperty("visibility", "visible", "important");
    panel.style.setProperty("opacity", "1", "important");
    panel.style.flexDirection = "column";
    panel.style.position = "fixed";
    panel.style.inset = "0";
    panel.style.width = "100%";
    panel.style.height = "100%";
    panel.style.background = "#0b1120";
    panel.classList.add("active");
    ["codeBody", "codeConsole", "codeSidebar", "monacoContainer", "codeOutput"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.style.visibility = "visible";
      el.style.opacity = "1";
      if (id === "codeBody" || id === "codeConsole") el.style.display = "flex";
    });
    return panel;
  }

  function openCodespace(ev) {
    if (ev) {
      try {
        ev.preventDefault();
        ev.stopPropagation();
      } catch (e) {}
    }
    closeDocsSafe();
    document.body.classList.add("codespace-active");
    document.body.classList.remove("home-active");
    var input = document.getElementById("inputArea");
    if (input) input.setAttribute("hidden", "");
    revealCodePanel();
    if (typeof window.openCodePanel === "function") {
      try {
        var r = window.openCodePanel();
        if (r && typeof r.then === "function") {
          r.then(revealCodePanel).catch(function () {
            revealCodePanel();
          });
        }
      } catch (e) {
        console.warn("[phase0] openCodePanel", e);
        revealCodePanel();
      }
    }
    setTimeout(revealCodePanel, 50);
    setTimeout(revealCodePanel, 250);
    return false;
  }

  window.acdOpenCodespace = openCodespace;

  function wireHomeCode() {
    var b = document.getElementById("btnHomeCode");
    if (!b) return;
    b.onclick = function (ev) {
      return openCodespace(ev);
    };
  }

  function scrubRoomDocs() {
    document.querySelectorAll("#roomDocsStrip, .acd-room-docs").forEach(function (n) {
      try { /* keep node */ } catch (e) {}
    });
    try { if (window.acdInjectDocsButtons) window.acdInjectDocsButtons(); } catch (e) {}
  }

  function boot() {
    wireHomeCode();
    scrubRoomDocs();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
  setTimeout(boot, 400);
  setTimeout(boot, 1200);
  console.log("[acd] PHASE0-UI codespace single open + home-only docs");
})();

// ACCD-MARATHON-STREAM-UNIFY — one AI bubble via JSON SSE; room still stores user msg
(function () {
  function ensureStreamBubble() {
    var chatBox = document.getElementById("chatBox");
    if (!chatBox) return null;
    var div = document.createElement("div");
    div.className = "message ai accd-stream-bubble";
    var tray = document.createElement("div");
    tray.className = "status-tray";
    div.appendChild(tray);
    var body = document.createElement("div");
    body.className = "accd-stream-body";
    body.textContent = "";
    div.appendChild(body);
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
    return { div: div, tray: tray, body: body };
  }
      if (typeof sendMessage === "function") {
    var _smMarathon = sendMessage;
    sendMessage = async function (text, isFirst) {
      var t = String(text || "");
      var data = await _smMarathon(t, isFirst);
      // Prefer live SSE bubble when stream exists; skip duplicate one-shot AI if we stream
      // delegated to ACCD-TRIGGER-GATE (V2); skip double stream here
      if (false) { try { await window.accdStreamAiReply(t); } catch (e) {} }
      return data;
    };
  }
})();

// ACCD-STREAM-UNIFY-V2 — stream for org AND regular users; hard-suppress server AI; slide target
(function () {
  function ensureStreamBubble(targetMeta) {
    var chatBox = document.getElementById("chatBox");
    if (!chatBox) return null;
    var div = document.createElement("div");
    div.className = "message ai accd-stream-bubble";
    if (targetMeta && targetMeta.id) {
      div.setAttribute("data-replies-to", targetMeta.id);
      var bar = document.createElement("div");
      bar.className = "reply-bar-inline";
      bar.style.cssText = "font-size:12px;opacity:0.75;margin-bottom:6px;border-left:2px solid var(--neon-blue,#4f8cff);padding-left:8px;";
      bar.textContent = "↩ " + (targetMeta.author || "message") + ": " + String(targetMeta.preview || "").slice(0, 80);
      div.appendChild(bar);
    }
    var tray = document.createElement("div");
    tray.className = "status-tray";
    div.appendChild(tray);
    var body = document.createElement("div");
    body.className = "accd-stream-body";
    body.textContent = "";
    div.appendChild(body);
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
    return { div: div, tray: tray, body: body };
  }
    
  // ACCD-TRIGGER-GATE: stream AI only when server would invoke
  // - personal_brainstorm solo (or no room / home chat): auto
  // - group / org / dept / meeting / team: only @AI or @Accodite (or explicit slide-to-AI)
  function accdShouldInvokeAi(text) {
    var raw = String(text || "");
    if (/(?:^|\s)@(?:ai|accodite)\b/i.test(raw)) return true;
    if (typeof _replyTo !== "undefined" && _replyTo && _replyTo.id) {
      var targetEl = document.querySelector('.message[data-message-id="' + String(_replyTo.id).replace(/"/g, "") + '"]');
      if ((targetEl && targetEl.classList.contains("ai")) || String(_replyTo.author || "").toLowerCase() === "accodite") {
        return true;
      }
    }
    if (!currentRoomId) return true;
    var room = null;
    if (typeof roomList !== "undefined" && roomList && roomList.length) {
      for (var i = 0; i < roomList.length; i++) {
        if (roomList[i] && (roomList[i].id === currentRoomId || roomList[i].room_id === currentRoomId)) {
          room = roomList[i];
          break;
        }
      }
    }
    var wtype = (room && (room.workspace_type || room.type)) || "";
    var members = room ? (room.member_count || room.members_count || (room.members && room.members.length) || 1) : 1;
    return (wtype === "personal_brainstorm" || wtype === "personal") && members <= 1;
  }
  window.accdShouldInvokeAi = accdShouldInvokeAi;

  if (typeof sendMessage === "function") {
    var _smV2 = sendMessage;
    sendMessage = async function (text, isFirst) {
      var t = String(text || "");
      var canStream = typeof streamGenerate === "function";
      var wantStream = canStream && accdShouldInvokeAi(t);
      // Only suppress server AI when *this client* will stream the same turn
      window.__accdClientStreamsAi = wantStream;
      var data;
      try {
        data = await _smV2(t, isFirst);
      } finally {
        window.__accdClientStreamsAi = false;
      }
      if (wantStream && t.trim()) {
        if (window.__accdAiStreamBusy) return data;
        window.__accdAiStreamBusy = true;
        try {
          await window.accdStreamAiReply(t, {
            slideTarget: (typeof _replyTo !== "undefined" ? _replyTo : null),
          });
        } catch (e) {
          console.warn("stream ai", e);
        } finally {
          window.__accdAiStreamBusy = false;
        }
      }
      if (typeof clearReplyTarget === "function") {
        try { clearReplyTarget(); } catch (_) {}
      } else if (typeof _replyTo !== "undefined") {
        try { _replyTo = null; } catch (_) {}
      }
      return data;
    };
  }

  // ACCD-AI-DEDUP — only suppress websocket echo while stream is live
  (function () {
    if (window.__accdAiDedup) return;
    window.__accdAiDedup = true;
    var orig = window.accdStreamAiReply;
    if (typeof orig === "function") {
      window.accdStreamAiReply = async function (promptText, opts) {
        window.__accdLastStreamAt = Date.now();
        window.__accdStreamLive = true;
        try {
          return await orig(promptText, opts);
        } finally {
          window.__accdStreamLive = false;
          window.__accdLastStreamAt = Date.now();
        }
      };
    }
  })();

  if (typeof api === "function" && !api.__accdStreamFlag) {
    var _api = api;
    api = async function (path, method, body) {
      if (
        method === "POST" &&
        body &&
        typeof path === "string" &&
        /\/rooms\/[^/]+\/messages$/.test(path) &&
        window.__accdClientStreamsAi
      ) {
        body = Object.assign({}, body, { client_streams_ai: true });
      }
      return _api(path, method, body);
    };
    api.__accdStreamFlag = true;
  }
})();

// ACCD-ONE-STREAM — only one accdStreamAiReply
(function () {
  var FALLBACK =
    "[Accodite] Path OK — no model tokens this turn. Prompt was received.";

  function clearTray(tray) {
    if (!tray) return;
    try {
      tray.innerHTML = "";
      tray.style.display = "none";
    } catch (_) {}
  }

  window.statusToTray = function (tray, ev) {
    if (!tray || !ev) return;
    var stage = String(ev.stage || ev.event || "");
    if (stage === "complete" || stage === "done" || ev.event === "complete") {
      clearTray(tray);
      return;
    }
    if (stage === "error" || ev.event === "error") {
      tray.style.display = "";
      tray.innerHTML = "";
      var pill = document.createElement("div");
      pill.className = "status-pill error";
      pill.textContent = "error · " + String(ev.label || ev.message || "failed");
      tray.appendChild(pill);
      setTimeout(function () {
        clearTray(tray);
      }, 5000);
      return;
    }
    tray.style.display = "";
    var pill = document.createElement("div");
    pill.className = "status-pill pending";
    pill.textContent = (ev.stage || "status") + " · " + (ev.label || "");
    tray.appendChild(pill);
  };

  // Prefer existing bubble factory if present
  function ensureBubble() {
    if (typeof window.accdMakeAiBubble === "function") {
      return window.accdMakeAiBubble();
    }
    var chatBox = document.getElementById("chatBox");
    if (!chatBox) return null;
    var div = document.createElement("div");
    div.className = "message ai";
    div.dataset.role = "ai";
    var tray = document.createElement("div");
    tray.className = "status-tray";
    tray.setAttribute("data-status-tray", "1");
    var body = document.createElement("div");
    body.className = "frame-prose ai-body";
    div.appendChild(tray);
    div.appendChild(body);
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
    return { div: div, tray: tray, body: body };
  }

  window.accdStreamAiReply = async function (promptText, opts) {
    opts = opts || {};
    if (typeof streamGenerate !== "function") {
      console.warn("streamGenerate missing");
      return;
    }
    var bubble = ensureBubble();
    if (!bubble) return;
    var slide =
      opts.slideTarget ||
      (typeof _replyTo !== "undefined" ? _replyTo : null);
    var room =
      opts.room_id ||
      opts.workspace_id ||
      (typeof currentRoomId !== "undefined" ? currentRoomId : null);
    var acc = "";

    function onToken(ev) {
      var piece =
        (ev && (ev.stream_text || ev.text || "")) || "";
      if (ev && ev.stream_text) acc = String(ev.stream_text);
      else if (piece) acc += piece;
      if (bubble.body) bubble.body.textContent = acc;
      if (bubble.tray) clearTray(bubble.tray);
    }
    function onStatus(ev) {
      if (window.statusToTray) window.statusToTray(bubble.tray, ev);
    }
    function onDone(full) {
      var text = String(full || acc || "").trim();
      if (!text) text = FALLBACK;
      if (bubble.body) { if (window.accdRenderStreamBody) window.accdRenderStreamBody(bubble.body, text); else bubble.body.textContent = text; }
      clearTray(bubble.tray);
      window.__accdLastStreamText = text;
      return window.accdPersistStreamAi(text, null, {
        room_id: room,
        workspace_id: room,
        ref_message_id: slide && slide.id ? slide.id : null,
        prompt: String(promptText || "").slice(0, 2000),
      });
    }
    function onErr(err) {
      var msg = "[stream error] " + String(err || "failed");
      if (bubble.body) bubble.body.textContent = msg;
      if (window.statusToTray)
        window.statusToTray(bubble.tray, {
          event: "error",
          stage: "error",
          label: String(err),
        });
    }

    try {
      await streamGenerate(
        promptText,
        onToken,
        function (full) {
          return onDone(full);
        },
        onErr,
        {
          onStatus: onStatus,
          org_id: typeof activeOrgId !== "undefined" ? activeOrgId : null,
          workspace_id: room,
          room_id: room,
          ref_message_id: slide && slide.id ? slide.id : null,
        }
      );
      // if streamGenerate never called onDone with text
      if (!(bubble.body && (bubble.body.textContent || "").trim())) {
        await onDone("");
      } else if (
        bubble.body &&
        !(window.__accdLastStreamText || "").trim()
      ) {
        await onDone(bubble.body.textContent);
      }
    } catch (e) {
      onErr(e);
    }
  };
  console.log("[ACCD] one stream + persist role=ai");
})();

// History: treat role ai|assistant as AI bubbles when rendering
(function () {
  if (window.__accdHistoryAi) return;
  window.__accdHistoryAi = true;
  var orig = window.renderMessageItem;
  if (typeof orig === "function") {
    window.renderMessageItem = function (m, opts) {
      if (m && (m.role === "assistant" || m.role === "ai")) {
        m = Object.assign({}, m, { role: "ai", full_name: m.full_name || "Accodite" });
      }
      return orig.call(this, m, opts);
    };
  }
})();

// ACCD-ATTACH-EYE
(function bindAttachEye() {
  function go() {
    var eye = document.getElementById("btnAttachEye");
    var tray = document.getElementById("wsAttachTray");
    var note = document.getElementById("wsAttachNote");
    if (!eye || !tray) return;
    if (eye.dataset.bound === "1") return;
    eye.dataset.bound = "1";
    eye.style.cursor = "pointer";
    eye.style.pointerEvents = "auto";
    eye.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var open = tray.classList.toggle("open");
      eye.setAttribute("aria-expanded", open ? "true" : "false");
      if (note) note.classList.toggle("open", open);
      tray.style.display = open ? "flex" : "";
      tray.style.pointerEvents = open ? "auto" : "";
    }, { passive: false });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
  else go();
  setTimeout(go, 400);
  setTimeout(go, 1200);
})();

// ACCD-VOICE-REC-BAR
(function bindVoiceRecBar() {
  function $(id) { return document.getElementById(id); }
  function go() {
    var start = $("btnVoiceRecStart");
    var stop = $("btnVoiceRecStop");
    var bar = $("voiceRecBar");
    var mic = $("btnMic");
    if (!start || start.dataset.bound) return;
    start.dataset.bound = "1";
    start.onclick = function () {
      if (bar) bar.classList.add("on");
      if (typeof window.startVoiceNote === "function") window.startVoiceNote();
      else if (mic) mic.click();
    };
    if (stop) stop.onclick = function () {
      if (typeof window.stopVoiceNote === "function") window.stopVoiceNote();
      else if (mic) mic.click();
    };
    // mirror timer if voiceTimer exists
    var src = $("voiceTimer");
    var dst = $("voiceRecTimer");
    if (src && dst) {
      setInterval(function () { dst.textContent = src.textContent || "0:00"; }, 400);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
  else go();
})();


// ACCD-ROOM-ID-FRONTLINE
// currentRoomId is always public room:<phone>:<slug> — never SQL UUID.
(function () {
  function pickRoomId(obj) {
    if (!obj || typeof obj !== "object") return null;
    var id = obj.room_id || obj.id || null;
    if (!id) return null;
    id = String(id);
    // Prefer explicit room: form
    if (id.indexOf("room:") === 0) return id;
    // If server still sent uuid, refuse for storage when room_id present
    if (obj.room_id) return String(obj.room_id);
    return id;
  }

  window.accdSetCurrentRoom = function (room) {
    var rid = pickRoomId(room);
    if (rid) {
      window.currentRoomId = rid;
      try {
        if (typeof currentRoomId !== "undefined") currentRoomId = rid;
      } catch (_) {}
    }
    return rid;
  };

  // Wrap list/create handlers if present
  var _open = window.openRoom || window.enterRoom || window.selectRoom;
  if (typeof _open === "function" && !_open._frontline) {
    window.openRoom = window.enterRoom = window.selectRoom = function (room) {
      window.accdSetCurrentRoom(room);
      return _open.apply(this, arguments);
    };
    window.openRoom._frontline = true;
  }

  // After create room API success
  if (typeof api === "function" && !api._roomIdPick) {
    var _api = api;
    api = async function (path, method, body) {
      var res = await _api(path, method, body);
      try {
        if (
          method &&
          String(method).toUpperCase() === "POST" &&
          /\/rooms\/?$/.test(String(path)) &&
          res &&
          (res.room_id || res.id)
        ) {
          window.accdSetCurrentRoom(res);
        }
      } catch (_) {}
      return res;
    };
    api._roomIdPick = true;
  }

  // Persist AI / messages use currentRoomId as-is (public)
  console.log("[ACCD] frontline room_id only");
})();

// =============================================================================


// =============================================================================
// ACCD-B3-HITL-ARTIFACTS — collapsible bubbles, HITL card, image/file/zip stage
// =============================================================================
(function () {
  function _esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function makeCollapsible(msgEl, previewText) {
    if (!msgEl || msgEl.dataset.collapseWired) return;
    msgEl.dataset.collapseWired = "1";
    msgEl.classList.add("collapsible-msg");
    var body = msgEl.querySelector(".msg-body");
    if (!body) {
      body = document.createElement("div");
      body.className = "msg-body";
      while (msgEl.firstChild) body.appendChild(msgEl.firstChild);
      msgEl.appendChild(body);
    }
    var prev = document.createElement("div");
    prev.className = "msg-collapse-preview";
    prev.textContent = (previewText || body.textContent || "").trim().slice(0, 120) || "Message";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "msg-collapse-toggle";
    btn.setAttribute("aria-expanded", "true");
    btn.innerHTML = '<i class="fa-solid fa-chevron-down"></i> <span>Collapse</span>';
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var collapsed = msgEl.classList.toggle("msg-collapsed");
      btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      btn.innerHTML = collapsed
        ? '<i class="fa-solid fa-chevron-right"></i> <span>Expand</span>'
        : '<i class="fa-solid fa-chevron-down"></i> <span>Collapse</span>';
    });
    msgEl.insertBefore(btn, body);
    msgEl.insertBefore(prev, body);
  }
  window.accdMakeCollapsible = makeCollapsible;

  window.accdCollapseAllRoomMessages = function (collapsed) {
    var box = document.getElementById("chatBox");
    if (!box) return;
    box.querySelectorAll(".message").forEach(function (el) {
      makeCollapsible(el, el.textContent);
      if (collapsed) {
        el.classList.add("msg-collapsed");
        var b = el.querySelector(".msg-collapse-toggle");
        if (b) {
          b.setAttribute("aria-expanded", "false");
          b.innerHTML = '<i class="fa-solid fa-chevron-right"></i> <span>Expand</span>';
        }
      }
    });
  };

  window.accdRenderHitlCard = function (opts) {
    opts = opts || {};
    var card = document.createElement("div");
    card.className = "hitl-card message ai";
    card.dataset.hitl = "1";
    var steps = Array.isArray(opts.steps) ? opts.steps : [];
    var stepsHtml = steps.map(function (s, i) {
      var id = _esc(s.id || ("s" + i));
      var lab = _esc(s.label || s.id || ("Step " + (i + 1)));
      var ck = s.checked === false ? "" : " checked";
      return '<li><label><input type="checkbox" data-hitl-step="' + id + '"' + ck + "/> " + lab + "</label></li>";
    }).join("");
    card.innerHTML =
      "<h4>" + _esc(opts.title || "Confirm before execute") + "</h4>" +
      '<ul class="hitl-steps">' + stepsHtml + "</ul>" +
      '<div class="hitl-artifact-host" data-hitl-artifacts></div>' +
      '<div class="hitl-actions">' +
      '<button type="button" class="hitl-approve">Approve &amp; Run</button>' +
      '<button type="button" class="hitl-deny">Deny</button>' +
      "</div>";
    var approve = card.querySelector(".hitl-approve");
    var deny = card.querySelector(".hitl-deny");
    if (approve) {
      approve.addEventListener("click", function () {
        var selected = [];
        card.querySelectorAll("input[data-hitl-step]").forEach(function (inp) {
          if (inp.checked) selected.push(inp.getAttribute("data-hitl-step"));
        });
        card.classList.add("hitl-done");
        if (typeof opts.onApprove === "function") opts.onApprove(selected, card);
      });
    }
    if (deny) {
      deny.addEventListener("click", function () {
        card.classList.add("hitl-done");
        if (typeof opts.onDeny === "function") opts.onDeny(card);
      });
    }
    makeCollapsible(card, opts.title || "HITL");
    var box = document.getElementById("chatBox");
    if (box) {
      box.appendChild(card);
      box.scrollTop = box.scrollHeight;
    }
    return card;
  };

  window.accdRenderArtifactStage = function (opts) {
    opts = opts || {};
    var kind = (opts.kind || "file").toLowerCase();
    var url = opts.url || opts.href || "";
    var name = opts.name || opts.filename || "artifact";
    var stage = document.createElement("div");
    stage.className = "artifact-stage";
    stage.dataset.kind = kind;
    var label = document.createElement("div");
    label.className = "artifact-label";
    label.textContent = (opts.label || kind.toUpperCase()) + " · preview";
    stage.appendChild(label);
    if (kind === "image" && url) {
      var img = document.createElement("img");
      img.className = "artifact-image";
      img.src = url;
      img.alt = name;
      img.loading = "lazy";
      img.addEventListener("click", function () { window.open(url, "_blank"); });
      stage.appendChild(img);
    } else {
      var row = document.createElement("div");
      row.className = "artifact-file-row";
      var meta = document.createElement("div");
      meta.className = "artifact-meta";
      meta.textContent = name + (opts.size ? " · " + opts.size : "");
      row.appendChild(meta);
      if (url) {
        var a = document.createElement("a");
        a.className = "artifact-dl";
        a.href = url;
        a.download = name;
        a.textContent = "Download";
        a.rel = "noopener";
        row.appendChild(a);
      }
      stage.appendChild(row);
      if (opts.previewHtml) {
        var frame = document.createElement("div");
        frame.className = "artifact-preview-frame";
        frame.style.overflow = "auto";
        frame.style.padding = "0.5rem";
        frame.innerHTML = opts.previewHtml;
        stage.appendChild(frame);
      } else if (opts.previewText) {
        var pre = document.createElement("pre");
        pre.className = "artifact-preview-frame";
        pre.style.overflow = "auto";
        pre.style.padding = "0.5rem";
        pre.style.fontSize = "0.8rem";
        pre.textContent = String(opts.previewText).slice(0, 4000);
        stage.appendChild(pre);
      } else if (kind === "zip" && Array.isArray(opts.entries)) {
        var pre2 = document.createElement("pre");
        pre2.className = "artifact-preview-frame";
        pre2.style.overflow = "auto";
        pre2.style.padding = "0.5rem";
        pre2.style.fontSize = "0.8rem";
        pre2.textContent = opts.entries.slice(0, 40).join("\n");
        stage.appendChild(pre2);
      }
    }
    var host = opts.host || (opts.hitlCard && opts.hitlCard.querySelector("[data-hitl-artifacts]")) || null;
    if (host) {
      host.appendChild(stage);
    } else {
      var box = document.getElementById("chatBox");
      if (box) {
        var wrap = document.createElement("div");
        wrap.className = "message ai";
        wrap.appendChild(stage);
        makeCollapsible(wrap, name);
        box.appendChild(wrap);
        box.scrollTop = box.scrollHeight;
      }
    }
    return stage;
  };

  var box = document.getElementById("chatBox");
  if (box && typeof MutationObserver !== "undefined") {
    new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType === 1 && n.classList && n.classList.contains("message")) {
            makeCollapsible(n, n.textContent);
          }
        });
      });
    }).observe(box, { childList: true });
  }
})();

// ACCD-STREAM-R2-CLIENT
(function () {
  if (typeof window.streamGenerate === "function") {
    console.log("[ACCD-STREAM-R2-CLIENT] streamGenerate present");
    return;
  }
  window.streamGenerate = async function (prompt, onToken, onDone, onErr, opts) {
    opts = opts || {};
    var acc = "";
    try {
      var headers = { "Content-Type": "application/json" };
      if (typeof authToken !== "undefined" && authToken) headers.Authorization = "Bearer " + authToken;
      var res = await fetch((typeof API_BASE === "string" ? API_BASE : "") + "/generate/stream", {
        method: "POST",
        headers: headers,
        body: JSON.stringify({
          prompt: String(prompt || ""),
          max_len: 256,
          temperature: 0.8,
          workspace_id: opts.workspace_id || opts.room_id || null,
          room_id: opts.room_id || null,
          org_id: opts.org_id || null,
          ref_message_id: opts.ref_message_id || null
        })
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      var reader = res.body.getReader();
      var dec = new TextDecoder();
      var buf = "";
      while (true) {
        var ch = await reader.read();
        if (ch.done) break;
        buf += dec.decode(ch.value, { stream: true });
        var parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (var i = 0; i < parts.length; i++) {
          var line = parts[i].trim();
          if (line.indexOf("data:") !== 0) continue;
          var ev;
          try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
          if (ev.event === "token") {
            if (ev.stream_text) acc = String(ev.stream_text);
            else if (ev.text) acc += String(ev.text);
            if (typeof onToken === "function") onToken(ev);
          } else if (ev.event === "status" && opts.onStatus) {
            opts.onStatus(ev);
          } else if (ev.event === "complete" || ev.event === "done") {
            acc = String(ev.stream_text || ev.text || acc || "");
            if (typeof onDone === "function") await onDone(acc);
          } else if (ev.event === "error" && typeof onErr === "function") {
            onErr(ev.error || "stream error");
          }
        }
      }
      if (!acc && typeof onDone === "function") await onDone(acc);
    } catch (e) {
      if (typeof onErr === "function") onErr(e);
      else throw e;
    }
    return acc;
  };
  console.log("[ACCD-STREAM-R2-CLIENT] streamGenerate installed");
})();
// ACCD-DEDUPE-STREAM-FINAL
console.log('[ACCD-DEDUPE-STREAM-FINAL]');

// ACCD-STREAM-HTML-BRIDGE
// Structured AI body: bullets, numbers, markers. Never use em dash characters.
(function () {
  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  // Strip em dash / en dash to plain hyphen or comma spacing
  function deDash(s) {
    return String(s || "")
      .replace(/\u2014/g, " - ")
      .replace(/\u2013/g, "-")
      .replace(/\u2015/g, " - ");
  }
  window.accdFormatStreamHtml = function (raw) {
    raw = deDash(raw || "");
    var lines = raw.split(/\r?\n/);
    var html = [];
    var inUl = false, inOl = false;
    function closeLists() {
      if (inUl) { html.push("</ul>"); inUl = false; }
      if (inOl) { html.push("</ol>"); inOl = false; }
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var mNum = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
      var mBull = line.match(/^\s*([•\-\*\u2022])\s+(.*)$/);
      if (mNum) {
        if (inUl) { html.push("</ul>"); inUl = false; }
        if (!inOl) { html.push('<ol class="accd-stream-ol">'); inOl = true; }
        html.push("<li>" + esc(mNum[2]) + "</li>");
        continue;
      }
      if (mBull) {
        if (inOl) { html.push("</ol>"); inOl = false; }
        if (!inUl) { html.push('<ul class="accd-stream-ul">'); inUl = true; }
        html.push("<li>" + esc(mBull[2]) + "</li>");
        continue;
      }
      closeLists();
      if (!String(line).trim()) {
        html.push('<div class="accd-stream-gap"></div>');
      } else {
        html.push('<p class="accd-stream-p">' + esc(line) + "</p>");
      }
    }
    closeLists();
    return html.join("");
  };

  window.accdRenderStreamBody = function (el, text) {
    if (!el) return;
    var t = deDash(text || "");
    if (/^\s*</.test(t) && /<\/[a-z]/i.test(t)) {
      el.innerHTML = t;
      return;
    }
    el.innerHTML = window.accdFormatStreamHtml(t);
  };

  // Hook ONE-STREAM token/done body paint if present
  var _on = window.accdStreamAiReply;
  if (typeof _on === "function" && !_on._htmlBridge) {
    /* body paint stays in ONE-STREAM; callers use accdRenderStreamBody */
  }

  // HITL: image | table | schedule | assignment
  window.accdRenderHitlRich = function (opts) {
    opts = opts || {};
    var host = opts.host || document.getElementById("chatBox");
    if (!host || typeof window.accdRenderHitlCard !== "function") {
      console.warn("HITL card missing");
      return null;
    }
    var kind = String(opts.kind || "generic");
    var steps = opts.steps || [];
    var title = deDash(opts.title || ("Confirm " + kind));
    var card = window.accdRenderHitlCard({
      title: title,
      steps: steps,
      onApprove: opts.onApprove,
      onDeny: opts.onDeny,
    });
    if (!card) return null;
    var art = card.querySelector("[data-hitl-artifacts]") || card;
    if (kind === "image" && opts.url) {
      if (window.accdRenderArtifactStage) {
        window.accdRenderArtifactStage({ type: "image", url: opts.url, name: opts.name || "image" });
      } else {
        var img = document.createElement("img");
        img.className = "artifact-image";
        img.src = opts.url;
        img.alt = opts.name || "image";
        art.appendChild(img);
      }
    }
    if (kind === "table" && opts.rows) {
      var table = document.createElement("table");
      table.className = "accd-hitl-table";
      (opts.rows || []).forEach(function (row, ri) {
        var tr = document.createElement("tr");
        (row || []).forEach(function (cell) {
          var td = document.createElement(ri === 0 ? "th" : "td");
          td.textContent = deDash(String(cell));
          tr.appendChild(td);
        });
        table.appendChild(tr);
      });
      art.appendChild(table);
    }
    if (kind === "schedule" && opts.when) {
      var sch = document.createElement("div");
      sch.className = "accd-hitl-schedule";
      sch.innerHTML = "<strong>When:</strong> " + esc(deDash(opts.when)) +
        (opts.what ? "<br><strong>What:</strong> " + esc(deDash(opts.what)) : "");
      art.appendChild(sch);
    }
    if (kind === "assignment" && (opts.assignee || opts.task)) {
      var asg = document.createElement("div");
      asg.className = "accd-hitl-assign";
      asg.innerHTML = "<strong>Task:</strong> " + esc(deDash(opts.task || "")) +
        (opts.assignee ? "<br><strong>Assignee:</strong> " + esc(deDash(opts.assignee)) : "");
      art.appendChild(asg);
    }
    if (host && card.parentNode !== host) host.appendChild(card);
    return card;
  };
  console.log("[ACCD-STREAM-HTML-BRIDGE] format + HITL rich");
})();

// ACCD-HITL-DISPATCH — Approve runs real registry tools
(function () {
  window.accdHitlExecute = async function (plan) {
    plan = plan || {};
    var calls = Array.isArray(plan.calls) ? plan.calls : [];
    if (!calls.length && plan.name) {
      calls = [{ name: plan.name, args: plan.args || {} }];
    }
    var room = plan.room_id || plan.workspace_id ||
      (typeof currentRoomId !== "undefined" ? currentRoomId : null);
    var org = plan.org_id || (typeof activeOrgId !== "undefined" ? activeOrgId : null);
    var results = [];
    for (var i = 0; i < calls.length; i++) {
      var c = calls[i] || {};
      var body = {
        name: c.name,
        args: c.args || {},
        workspace_id: room,
        room_id: room,
        org_id: org,
        selected_steps: plan.selected_steps || [],
      };
      var res;
      if (typeof api === "function") {
        res = await api("/tools/execute", "POST", body);
      } else {
        var headers = { "Content-Type": "application/json" };
        if (typeof authToken !== "undefined" && authToken) {
          headers.Authorization = "Bearer " + authToken;
        }
        var r = await fetch((typeof API_BASE === "string" ? API_BASE : "") + "/tools/execute", {
          method: "POST", headers: headers, body: JSON.stringify(body),
        });
        if (!r.ok) throw new Error("HTTP " + r.status);
        res = await r.json();
      }
      results.push(res);
      if (res && res.ok && window.accdRenderArtifactStage) {
        var data = res.result || {};
        var path = data.path || data.file || data.zip_path || data.url;
        if (path || data.previewHtml || c.name === "doc.pdf.create" || c.name === "archive.zip.create") {
          window.accdRenderArtifactStage({
            kind: (c.name || "").indexOf("zip") >= 0 ? "zip" : (c.name || "").indexOf("pdf") >= 0 ? "file" : "file",
            name: path || c.name,
            url: data.url || path || "",
            previewText: typeof data === "string" ? data : JSON.stringify(data).slice(0, 2000),
          });
        }
      }
    }
    return results;
  };

  // Default onApprove when card carries data-hitl-plan JSON
  var _card = window.accdRenderHitlCard;
  if (typeof _card === "function" && !_card._dispatch) {
    window.accdRenderHitlCard = function (opts) {
      opts = opts || {};
      if (!opts.onApprove) {
        opts.onApprove = async function (selected, card) {
          var plan = opts.plan || (card && card._hitlPlan) || null;
          if (!plan) {
            console.warn("[HITL] no plan on approve");
            return;
          }
          plan.selected_steps = selected;
          try {
            var out = await window.accdHitlExecute(plan);
            console.log("[HITL] dispatch", out);
            if (card) {
              var note = document.createElement("div");
              note.style.fontSize = "0.8rem";
              note.style.opacity = "0.85";
              note.textContent = "Ran " + (out && out.length ? out.length : 0) + " tool(s)";
              card.appendChild(note);
            }
          } catch (e) {
            alert("Tool failed: " + (e && e.message ? e.message : e));
          }
        };
      }
      var card = _card.call(this, opts);
      if (card && opts.plan) card._hitlPlan = opts.plan;
      return card;
    };
    window.accdRenderHitlCard._dispatch = true;
  }
  console.log("[ACCD-HITL-DISPATCH] Approve -> /tools/execute");
})();

// ACCD-HITL-FRAME — parse #hitl# from stream/tool frames
(function () {
  function handleHitlFrame(raw) {
    var s = String(raw || "");
    if (s.indexOf("#hitl#") !== 0) return false;
    try {
      var data = JSON.parse(s.slice(6));
      if (typeof window.accdRenderHitlCard === "function") {
        window.accdRenderHitlCard({
          title: data.title || "Approve tool",
          steps: data.steps || [],
          plan: data.plan || null,
        });
      }
      return true;
    } catch (e) {
      console.warn("hitl frame", e);
      return false;
    }
  }
  window.accdHandleHitlFrame = handleHitlFrame;
  var _rf = window.renderFrames;
  if (typeof _rf === "function" && !_rf._hitl) {
    window.renderFrames = function (container, frames) {
      if (Array.isArray(frames)) {
        frames.forEach(function (f) {
          if (String(f).indexOf("#hitl#") === 0) handleHitlFrame(f);
        });
      }
      return _rf.apply(this, arguments);
    };
    window.renderFrames._hitl = true;
  }
  console.log("[ACCD-HITL-FRAME] wired");
})();

// ACCD-THEME-1: body class from account / org admin
function accdApplyAccountTheme(me) {
  try {
    var b = document.body;
    if (!b) return;
    b.classList.remove("accd-acct-regular", "accd-acct-personal", "accd-acct-org", "accd-acct-org-admin");
    me = me || {};
    var user = me.user || me || {};
    var acct = String(user.account_type || me.account_type || "regular").toLowerCase();
    var isAdmin = !!(me.is_admin || window.isAdmin);
    var hasOrg = !!(me.has_org || window.hasOrg);
    var role = String(me.primary_role || window.currentUserRole || "").toLowerCase();
    var orgAdmin = isAdmin || role === "ceo" || role === "c_suite" || role === "hr" || role === "dept_head";
    if (hasOrg && orgAdmin) {
      b.classList.add("accd-acct-org-admin");
    } else if (hasOrg) {
      b.classList.add("accd-acct-org");
    } else if (acct === "admin") {
      b.classList.add("accd-acct-org-admin");
    } else {
      b.classList.add("accd-acct-regular");
    }
  } catch (e) {
    console.warn("[ACCD-THEME-1]", e);
  }
}
window.accdApplyAccountTheme = accdApplyAccountTheme;
// ACCD-CHROME-2-CALL: voice/video only in room header — not in input/composer
(function () {
  function moveCallsToHeader() {
    try {
      var ia = document.getElementById("inputArea");
      var header = document.querySelector(".room-header, #roomHeader, .workspace-header, header.app-header");
      ["btnVoiceCall", "btnVideoCall"].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        if (ia && ia.contains(el)) {
          if (header) header.appendChild(el);
          else el.style.display = "none";
        }
      });
      if (ia) {
        ia.querySelectorAll("[data-action=voice-call],[data-action=video-call],.btn-voice-call,.btn-video-call").forEach(function (n) {
          if (header) header.appendChild(n);
          else n.style.display = "none";
        });
      }
    } catch (e) { console.warn("[ACCD-CHROME-2-CALL]", e); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", moveCallsToHeader);
  else moveCallsToHeader();
  setTimeout(moveCallsToHeader, 400);
  setTimeout(moveCallsToHeader, 1200);
})();

// ACCD-GREETING-FOOTER superseded by ACCD-HOME-AUTHORITY-V1

// ACCD-TRAIN-HOME: any train/setup exit -> main home
(function(){
  window.accdExitTrainToHome=function(){
    try{document.body.classList.remove("codespace-active");}catch(e){}
    try{if(typeof showHomeState==="function")showHomeState();}catch(e){}
    try{if(typeof goHomeStrict==="function")goHomeStrict();}catch(e){}
    document.body.classList.add("home-active");
    document.body.classList.remove("workspace-active");
  };
})();
// ACCD-KNOWN-ID-PERSIST-AND-SLIDE-REPLY
(function () {
  if (window.__accdKnownIdPersist) return;
  window.__accdKnownIdPersist = true;

  function knownRoomId(rawId) {
    var id = String(rawId || window.currentRoomId || (typeof currentRoomId !== "undefined" ? currentRoomId : "") || "").trim();
    if (!id) return "";
    if (typeof roomList !== "undefined" && Array.isArray(roomList)) {
      var match = roomList.find(function (r) {
        return r && (String(r.room_id) === id || String(r.id) === id);
      });
      if (match && match.room_id) return String(match.room_id);
      if (match && match.id) return String(match.id);
    }
    return id;
  }

  function isOwnBubble(m) {
    if (!m) return false;
    var role = String(m.role || "").toLowerCase();
    if (role === "ai" || role === "assistant") return false;
    var u = window.currentUser || (typeof currentUser !== "undefined" ? currentUser : null);
    if (!u) return false;
    if (m.phone && u.phone && String(m.phone).trim() === String(u.phone).trim()) return true;
    if (m.user_id != null && u.phone && String(m.user_id).trim() === String(u.phone).trim()) return true;
    if (m.user_id != null && u.id != null && String(m.user_id) === String(u.id)) return true;
    return false;
  }

  // Persist streamed AI responses under canonical known room_id
  var _prevPersist = window.accdPersistStreamAi;
  window.accdPersistStreamAi = async function (text, serverPersist, options) {
    options = options || {};
    var rid = knownRoomId(options.room_id || options.workspace_id);
    var cleanText = String(text || "").trim();
    if (!rid || !cleanText || cleanText.indexOf("[stream error]") === 0) return null;
    try {
      var res = await api("/rooms/" + encodeURIComponent(rid) + "/messages/ai", "POST", {
        content: cleanText.slice(0, 50000),
        ref_message_id: options.ref_message_id || null,
      });
      if (res && (res.id || res.ai_msg_id) && typeof _renderedIds !== "undefined") {
        _renderedIds.add(res.id || res.ai_msg_id);
      }
      return res;
    } catch (e) {
      if (typeof _prevPersist === "function") {
        return _prevPersist.call(this, text, serverPersist, Object.assign({}, options, { room_id: rid, workspace_id: rid }));
      }
      return null;
    }
  };

  // Distinguish Self (user) vs Teammate (other) vs AI (ai) + Slide-Reply Recipient Badge
  var _prevRender = window.renderMessageItem;
  window.renderMessageItem = function (m, opts) {
    opts = opts || {};
    if (!m) return;
    var roleNorm = String(m.role || "user").toLowerCase();
    var isAi = (roleNorm === "ai" || roleNorm === "assistant");
    var mine = !isAi && (opts.mine === true || isOwnBubble(m));
    var normalized = Object.assign({}, m, {
      role: isAi ? "ai" : "user",
      replies_to: m.replies_to || m.ref_message_id || null,
    });

    if (typeof _prevRender === "function") {
      _prevRender.call(this, normalized, { mine: mine });
    }

    var chatBox = document.getElementById("chatBox");
    var el = chatBox && chatBox.lastElementChild;
    if (!el || !el.classList.contains("message")) return;

    el.classList.remove("user", "other", "ai");
    el.classList.add(isAi ? "ai" : (mine ? "user" : "other"));

    var refId = normalized.replies_to;
    if (refId && !el.querySelector(".thread-ref")) {
      var targetEl = chatBox.querySelector('.message[data-message-id="' + String(refId).replace(/"/g, "") + '"]');
      var recipient = normalized.replies_to_author ||
        (targetEl && (targetEl.querySelector(".msg-author") || {}).textContent) ||
        "message";
      var preview = normalized.replies_to_preview ||
        (targetEl && (targetEl.querySelector(".frame-prose, .msg-body, .accd-stream-body") || {}).textContent) ||
        "";
      var ref = document.createElement("div");
      ref.className = "thread-ref";
      ref.innerHTML =
        '<i class="fa-solid fa-reply"></i> ' +
        '<span>To <strong>@' + escapeHtml(String(recipient).replace(/^@/, "")) + '</strong>' +
        (preview ? '<span class="thread-preview">' + escapeHtml(String(preview).slice(0, 80)) + '</span>' : '') +
        '</span>';
      el.insertBefore(ref, el.firstChild);
    }
  };

  // Touch Slide-Right gesture on any message bubble to mark recipient
  var sx = 0, sy = 0, activeBubble = null;
  document.addEventListener("touchstart", function (ev) {
    var b = ev.target && ev.target.closest && ev.target.closest("#chatBox .message");
    if (!b || !ev.touches || !ev.touches[0]) return;
    sx = ev.touches[0].clientX;
    sy = ev.touches[0].clientY;
    activeBubble = b;
  }, { passive: true });

  document.addEventListener("touchmove", function (ev) {
    if (!activeBubble || !ev.touches || !ev.touches[0]) return;
    var dx = ev.touches[0].clientX - sx;
    var dy = Math.abs(ev.touches[0].clientY - sy);
    if (dx > 12 && dy < 30) {
      activeBubble.style.transition = "none";
      activeBubble.style.transform = "translateX(" + Math.min(52, dx * 0.65) + "px)";
    }
  }, { passive: true });

  document.addEventListener("touchend", function (ev) {
    if (!activeBubble) return;
    var b = activeBubble;
    activeBubble = null;
    var ex = (ev.changedTouches && ev.changedTouches[0]) ? ev.changedTouches[0].clientX : sx;
    b.style.transition = "transform 0.16s ease";
    b.style.transform = "";
    if (ex - sx > 48 && b.dataset.messageId && typeof setReplyTo === "function") {
      var author = (b.querySelector(".msg-author") || {}).textContent ||
        (b.classList.contains("ai") ? "Accodite" : "Teammate");
      var preview = (b.querySelector(".frame-prose, .msg-body, .accd-stream-body") || {}).textContent || "";
      setReplyTo({
        id: b.dataset.messageId,
        author: String(author).trim(),
        preview: String(preview).trim().slice(0, 100),
      });
      var inp = document.getElementById("promptInput");
      if (inp) inp.focus();
    }
  }, { passive: true });
})();
// ACCD-LANDING-CAROUSEL
(function () {
  if (window.__accdLandingCarousel) return;
  window.__accdLandingCarousel = true;

  var idx = 0;
  var total = 4;
  var timer = null;

  function showSlide(n) {
    idx = ((n % total) + total) % total;
    document.querySelectorAll("#authLanding .acd-slide").forEach(function (el) {
      el.classList.toggle("active", Number(el.dataset.slide) === idx);
    });
    document.querySelectorAll("#authLanding .acd-ctab").forEach(function (el) {
      el.classList.toggle("active", Number(el.dataset.slide) === idx);
    });
    document.querySelectorAll("#authLanding .acd-dot").forEach(function (el) {
      el.classList.toggle("active", Number(el.dataset.slide) === idx);
    });
  }

  function resetAuto() {
    if (timer) clearInterval(timer);
    timer = setInterval(function () {
      var auth = document.getElementById("authScreen");
      if (auth && auth.classList.contains("active")) showSlide(idx + 1);
    }, 5500);
  }

  function unlockLandingScroll() {
    if (document.body.classList.contains("logged-in")) return;
    document.documentElement.style.removeProperty("height");
    document.documentElement.style.removeProperty("overflow");
    document.body.style.removeProperty("height");
    document.body.style.removeProperty("overflow");
    var app = document.querySelector(".app");
    if (app) {
      app.style.removeProperty("height");
      app.style.removeProperty("overflow");
    }
  }

  function bootCarousel() {
    document.querySelectorAll("#authLanding .acd-ctab, #authLanding .acd-dot").forEach(function (btn) {
      if (btn.dataset.cbound === "1") return;
      btn.dataset.cbound = "1";
      btn.addEventListener("click", function () {
        showSlide(Number(btn.dataset.slide || 0));
        resetAuto();
      });
    });

    var track = document.getElementById("acdCarouselTrack");
    if (track && track.dataset.sbound !== "1") {
      track.dataset.sbound = "1";
      var startX = 0;
      track.addEventListener("touchstart", function (e) {
        if (e.touches && e.touches[0]) startX = e.touches[0].clientX;
      }, { passive: true });
      track.addEventListener("touchend", function (e) {
        if (!e.changedTouches || !e.changedTouches[0]) return;
        var dx = e.changedTouches[0].clientX - startX;
        if (Math.abs(dx) > 40) {
          showSlide(dx < 0 ? idx + 1 : idx - 1);
          resetAuto();
        }
      }, { passive: true });
    }

    unlockLandingScroll();
    resetAuto();
  }

  var _prevForceLayout = window.forceLayout;
  window.forceLayout = function () {
    if (!document.body.classList.contains("logged-in")) {
      unlockLandingScroll();
      return;
    }
    if (typeof _prevForceLayout === "function") return _prevForceLayout.apply(this, arguments);
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootCarousel);
  else bootCarousel();
  setTimeout(bootCarousel, 250);
})();
// ACCD-LANDING-LIVELY — pitch + float parallax on scroll
(function () {
  if (window.__accdLandingLively) return;
  window.__accdLandingLively = true;

  function onAuthOnly(fn) {
    return function () {
      if (document.body.classList.contains("logged-in")) return;
      fn();
    };
  }

  function parallaxFloats() {
    var y = window.scrollY || document.documentElement.scrollTop || 0;
    document.querySelectorAll(".acd-float-box").forEach(function (el, i) {
      var speed = 0.04 + (i % 3) * 0.025;
      var dir = (i % 2 === 0) ? 1 : -1;
      el.style.transform = "translate3d(0," + (y * speed * dir) + "px,0)";
    });
    document.querySelectorAll("#authLanding .acd-showcase, #authLanding .acd-pillar-card").forEach(function (el) {
      var r = el.getBoundingClientRect();
      var mid = window.innerHeight * 0.55;
      var near = r.top < mid && r.bottom > mid * 0.35;
      el.classList.toggle("is-near", near);
    });
  }

  var ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      onAuthOnly(parallaxFloats)();
      ticking = false;
    });
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  document.addEventListener("DOMContentLoaded", onScroll);
  setTimeout(onScroll, 200);
  setTimeout(onScroll, 800);
})();


// ACCD-HOME-GREETING-DEC10
function accdRenderHomeGreeting() {
  try {
    var host = document.getElementById("accdBottomGreeting");
    if (!host) {
      host = document.createElement("div");
      host.id = "accdBottomGreeting";
      host.className = "accd-bottom-greeting";
      var hub = document.getElementById("homeHub") || document.getElementById("homeView") || document.body;
      if (hub && hub.parentNode) hub.parentNode.insertBefore(host, hub.nextSibling);
      else document.body.appendChild(host);
    }
    var name = (window.currentUser && (currentUser.full_name || currentUser.name || currentUser.phone)) || "there";
    var h = new Date().getHours();
    var sal = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    host.textContent = sal + ", " + name + ". Accodite is ready — open a room or place knowledge on the grid.";
    host.style.display = "block";
  } catch (e) { console.warn("[greeting]", e); }
}
document.addEventListener("DOMContentLoaded", function () {
  try { accdRenderHomeGreeting(); } catch (e) {}
});




// ACCD-AI-PERSIST-DEC10
async function accdPersistAiMessage(roomId, content, refId) {
  content = String(content || "").trim();
  if (!roomId || !content) return null;
  try {
    var headers = { "Content-Type": "application/json" };
    if (typeof token === "function") headers.Authorization = "Bearer " + token();
    else if (window.authToken) headers.Authorization = "Bearer " + window.authToken;
    var res = await fetch("/rooms/" + encodeURIComponent(roomId) + "/messages/ai", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ content: content, text: content, ref_message_id: refId || null }),
    });
    if (!res.ok) throw new Error("persist " + res.status);
    return await res.json();
  } catch (e) {
    console.warn("[ACCD-AI-PERSIST]", e);
    return null;
  }
}
window.accdPersistAiMessage = accdPersistAiMessage;

// ACCD-PWA-INSTALL-AND-SW
(function () {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
  var deferredPrompt = null;
  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
  }
  function isOnLanding() {
    var auth = document.getElementById("authScreen");
    return !document.body.classList.contains("logged-in") && (!auth || auth.classList.contains("active"));
  }
  function showInstallBanner(msg) {
    var banner = document.getElementById("pwaInstallBanner");
    var hint = document.getElementById("pwaInstallHint");
    if (!banner || isStandalone() || !isOnLanding()) return;
    if (msg && hint) hint.textContent = msg;
    banner.style.setProperty("display", "flex", "important");
    banner.style.setProperty("visibility", "visible", "important");
    banner.style.setProperty("opacity", "1", "important");
  }
  async function triggerInstall() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch (e) {}
      deferredPrompt = null;
      var b = document.getElementById("pwaInstallBanner");
      if (b) b.style.setProperty("display", "none", "important");
      return;
    }
    var isIos = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
    showInstallBanner(isIos ? "Tap Share then Add to Home Screen to install" : "Open browser menu then Install App / Add to Home Screen");
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (!sessionStorage.getItem("acd_pwa_dismissed")) showInstallBanner("Install for instant full-screen access");
  });
  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    var b = document.getElementById("pwaInstallBanner");
    if (b) b.style.setProperty("display", "none", "important");
  });
  function bootPwaUi() {
    var b1 = document.getElementById("btnLandingInstall");
    var b2 = document.getElementById("btnPwaInstallNow");
    var b3 = document.getElementById("btnPwaInstallClose");
    if (b1 && !b1.dataset.pwaBound) { b1.dataset.pwaBound = "1"; b1.addEventListener("click", triggerInstall); }
    if (b2 && !b2.dataset.pwaBound) { b2.dataset.pwaBound = "1"; b2.addEventListener("click", triggerInstall); }
    if (b3 && !b3.dataset.pwaBound) {
      b3.dataset.pwaBound = "1";
      b3.addEventListener("click", function () {
        sessionStorage.setItem("acd_pwa_dismissed", "1");
        var b = document.getElementById("pwaInstallBanner");
        if (b) b.style.setProperty("display", "none", "important");
      });
    }
    if (!sessionStorage.getItem("acd_pwa_dismissed")) {
      setTimeout(function () { showInstallBanner(); }, 900);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootPwaUi);
  else bootPwaUi();
})();

// ACCD-HOME-GREETING-AND-ORG-SIGNUP-CRED
(function () {
  function syncHomeDashboardAndGreeting() {
    var u = window.currentUser || (typeof currentUser !== "undefined" ? currentUser : null) || {};
    var orgs = Array.isArray(u.orgs) ? u.orgs : [];
    var isOrgUser = !!(window.hasOrg || (typeof hasOrg !== "undefined" && hasOrg) || orgs.length > 0 || String(u.account_type || "").toLowerCase() === "org");
    var tile = document.getElementById("homebtnOrgDashboard");
    if (tile) tile.style.display = isOrgUser ? "flex" : "none";
    var host = document.getElementById("accdBottomGreeting");
    var inWs = document.body.classList.contains("workspace-active");
    if (host && inWs) { host.style.setProperty("display", "none", "important"); }
    if (host && !inWs) {
      host.style.removeProperty("display");
      var name = escapeHtml(u.full_name || u.phone || "Builder");
      var h = new Date().getHours();
      var sal = h < 12 ? "Good morning" : (h < 17 ? "Good afternoon" : "Good evening");
      var scopeNote = isOrgUser ? "Organization workspace active. Open Dashboard to copy worker credentials or jump into a room." : "Personal workspace ready. Open a room, DBase, or Codespace to start building.";
      host.innerHTML = "<i class=\"fa-solid fa-sparkles\" style=\"color:#fde047;font-size:1.15rem;flex:0 0 auto;\"></i><div><div>" + sal + ", <span class=\"greet-name\">" + name + "</span>.</div><div style=\"font-size:0.8rem;color:#cbd5e1;font-weight:500;margin-top:2px;\">" + scopeNote + "</div></div>";
    }
  }
  var _origSignupOrg = window.signupOrgCreate;
  if (typeof _origSignupOrg === "function" && !_origSignupOrg._credShow) {
    window.signupOrgCreate = async function () {
      var phone = document.getElementById("orgPhone").value.trim();
      var password = document.getElementById("orgPassword").value;
      var org_name = document.getElementById("orgName").value.trim();
      var org_email = (document.getElementById("orgEmail") || {}).value || "";
      var country = (document.getElementById("orgCountry") || {}).value || "Nigeria";
      var org_type = (document.getElementById("orgType") || {}).value || "software";
      var goals = (document.getElementById("orgGoals") || {}).value || "";
      var ai_temperament = (document.getElementById("orgTemperament") || {}).value || "sanguine";
      if (!phone || !password || !org_name) { alert("Phone, password, and organization name are required."); return; }
      try {
        var data = await api("/auth/org/create", "POST", { phone: phone, password: password, org_name: org_name, org_email: org_email || null, country: country, org_type: org_type, goals: goals, ai_temperament: ai_temperament });
        var cred = data.worker_credential || (data.organization && data.organization.worker_credential) || "";
        if (cred) {
          try { await navigator.clipboard.writeText(cred); } catch (e) {}
          alert("Organization created! Your worker credential (copied to clipboard):\n\n" + cred + "\n\nYou can also copy or rotate it anytime in Dashboard -> Credential.");
        }
        handleAuthSuccess(data);
      } catch (e) {
        alert("Org creation failed: " + e.message);
      }
    };
    window.signupOrgCreate._credShow = true;
    try { signupOrgCreate = window.signupOrgCreate; } catch (e) {}
  }
  setInterval(syncHomeDashboardAndGreeting, 1000);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", syncHomeDashboardAndGreeting);
  else syncHomeDashboardAndGreeting();
})();

// ACCD-AI-BUBBLE-STREAM-AND-PERSIST-FIX
(function () {
  window.accdStreamAiReply = async function (promptText, opts) {
    opts = opts || {};
    var chatBox = document.getElementById("chatBox");
    if (!chatBox) return "";
    var div = document.createElement("div");
    div.className = "message ai";
    div.dataset.role = "ai";
    div.style.display = "block";
    div.style.visibility = "visible";
    div.style.opacity = "1";
    var head = document.createElement("div");
    head.className = "msg-head";
    head.innerHTML = "<span class=\"msg-avatar ai-avatar\" style=\"width:28px;height:28px;\"><i class=\"fa-solid fa-brain\"></i></span><span class=\"msg-author ai-author\">Accodite</span>";
    var tray = document.createElement("div");
    tray.className = "status-tray";
    tray.innerHTML = "<div class=\"status-pill pending\"><span class=\"status-icon\">🧠</span><span class=\"status-text\">thinking...</span></div>";
    var body = document.createElement("div");
    body.className = "frame-prose ai-body";
    div.appendChild(head);
    div.appendChild(tray);
    div.appendChild(body);
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;

    var room = opts.room_id || opts.workspace_id || window.currentRoomId || (typeof currentRoomId !== "undefined" ? currentRoomId : null);
    var slide = opts.slideTarget || (typeof _replyTo !== "undefined" ? _replyTo : null);
    var acc = "";
    var saved = false;

    async function finalizeAndPersist(rawText) {
      if (saved) return;
      saved = true;
      var finalTxt = String(rawText || acc || "").trim();
      if (!finalTxt) finalTxt = "[Accodite] Request received. No tokens were emitted for this turn.";
      tray.innerHTML = "";
      tray.style.display = "none";
      if (typeof window.accdRenderStreamBody === "function") window.accdRenderStreamBody(body, finalTxt);
      else body.textContent = finalTxt;
      chatBox.scrollTop = chatBox.scrollHeight;
      if (room && finalTxt.indexOf("[stream error]") !== 0) {
        try {
          var res = await api("/rooms/" + encodeURIComponent(room) + "/messages/ai", "POST", {
            content: finalTxt.slice(0, 50000),
            text: finalTxt.slice(0, 50000),
            ref_message_id: (slide && slide.id) ? slide.id : null
          });
          if (res && (res.id || res.ai_msg_id)) {
            div.dataset.messageId = res.id || res.ai_msg_id;
            if (typeof _renderedIds !== "undefined") _renderedIds.add(res.id || res.ai_msg_id);
          }
        } catch (err) {
          console.warn("[ACCD] persist AI bubble failed:", err);
        }
      }
    }

    if (typeof streamGenerate !== "function") {
      await finalizeAndPersist("");
      return acc;
    }

    try {
      await streamGenerate(
        promptText,
        function (tok, latestText, ev) {
          if (latestText != null && String(latestText).length >= acc.length) acc = String(latestText);
          else if (typeof tok === "string") acc += tok;
          else if (tok && typeof tok === "object") acc = String(tok.stream_text || (acc + (tok.text || "")));
          tray.style.display = "none";
          body.textContent = acc;
          chatBox.scrollTop = chatBox.scrollHeight;
        },
        async function (fullText) {
          await finalizeAndPersist(fullText || acc);
        },
        async function (errMsg) {
          await finalizeAndPersist("[stream error] " + String(errMsg || "failed"));
        },
        {
          onStatus: function (ev) {
            if (!ev) return;
            tray.style.display = "flex";
            tray.innerHTML = "<div class=\"status-pill pending\"><span class=\"status-text\">" + escapeHtml(String(ev.stage || ev.event || "working")) + "</span></div>";
          },
          org_id: typeof activeOrgId !== "undefined" ? activeOrgId : null,
          workspace_id: room,
          room_id: room,
          ref_message_id: (slide && slide.id) ? slide.id : null
        }
      );
      if (!saved) await finalizeAndPersist(acc);
    } catch (e) {
      await finalizeAndPersist("[stream error] " + String((e && e.message) || e));
    }
    return acc;
  };
})();

// ACCD-BUBBLE-HIGHLIGHT-ACTIONS
(function () {
  var pop = null;
  var activeText = "";
  var activeMsgEl = null;
  function hasOtherOpenPopover() {
    var existing = document.querySelectorAll(".selection-popover, .code-selection-menu, [data-selection-popup]");
    for (var i = 0; i < existing.length; i++) {
      if (existing[i].id !== "acdSelPopover" && existing[i].offsetParent !== null) return true;
    }
    return false;
  }
  function ensurePopover() {
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = "acdSelPopover";
    pop.className = "acd-sel-popover";
    pop.innerHTML =
      "<button type=\"button\" data-act=\"analyze\">Analyze</button>" +
      "<button type=\"button\" data-act=\"explore\">Explore</button>" +
      "<button type=\"button\" data-act=\"expand\">Expand</button>" +
      "<button type=\"button\" data-act=\"save_to_pstm\">Save to PSTM</button>" +
      "<button type=\"button\" data-act=\"edit\">Edit</button>";
    document.body.appendChild(pop);
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); });
    pop.addEventListener("click", async function (e) {
      var btn = e.target && e.target.closest && e.target.closest("button[data-act]");
      if (!btn || !activeText) return;
      var act = btn.getAttribute("data-act");
      var snippet = activeText.slice(0, 3000);
      var msgEl = activeMsgEl;
      var msgId = msgEl && msgEl.dataset ? msgEl.dataset.messageId : null;
      var roomId = window.currentRoomId || (typeof currentRoomId !== "undefined" ? currentRoomId : null);
      hidePopover();
      try { window.getSelection().removeAllRanges(); } catch (_e) {}
      if (act === "edit") {
        var editBtn = msgEl && msgEl.querySelector("[data-action=\"edit\"], .msg-edit-btn, [title*=\"Edit\"]");
        if (editBtn) { editBtn.click(); return; }
        var edited = window.prompt("Edit selected text:", snippet);
        if (edited === null) return;
        var resEdit = await api("/api/bubble/selection-action", "POST", { action: "edit", selected_text: snippet, edited_text: edited, room_id: roomId, message_id: msgId });
        if (resEdit && resEdit.persisted && msgEl) {
          var bodyEl = msgEl.querySelector(".ai-body, .msg-body, .frame-prose");
          if (bodyEl) bodyEl.textContent = resEdit.edited_text;
        } else {
          var inp = document.getElementById("promptInput");
          if (inp) { inp.value = edited; inp.focus(); }
        }
        return;
      }
      try {
        var res = await api("/api/bubble/selection-action", "POST", { action: act, selected_text: snippet, room_id: roomId, message_id: msgId });
        if (act === "save_to_pstm") {
          var toast = document.createElement("div");
          toast.style.cssText = "position:fixed;bottom:76px;left:50%;transform:translateX(-50%);z-index:16500;padding:8px 14px;border-radius:999px;background:rgba(15,23,42,0.95);border:1px solid #38bdf8;color:#e2e8f0;font-size:12px;font-weight:700;";
          toast.textContent = "Saved to private PSTM (" + ((res && res.object_name) || "note") + ") - AI will crawl automatically";
          document.body.appendChild(toast);
          setTimeout(function () { toast.remove(); }, 2800);
          return;
        }
        if (res && res.result && typeof appendMessage === "function") {
          appendMessage("ai", res.result);
        }
      } catch (err) {
        if (typeof appendMessage === "function") appendMessage("ai", "Selection action failed: " + (err.message || err));
      }
    });
    return pop;
  }
  function hidePopover() {
    if (pop) pop.style.display = "none";
    activeText = "";
    activeMsgEl = null;
  }
  function checkSelection() {
    if (hasOtherOpenPopover()) { hidePopover(); return; }
    var sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hidePopover(); return; }
    var txt = String(sel.toString() || "").trim();
    if (txt.length < 2) { hidePopover(); return; }
    var range = sel.getRangeAt(0);
    var node = range.commonAncestorContainer;
    var el = node && node.nodeType === 1 ? node : (node && node.parentElement);
    var msgEl = el && el.closest && el.closest("#chatBox .message");
    if (!msgEl) { hidePopover(); return; }
    var rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { hidePopover(); return; }
    var p = ensurePopover();
    activeText = txt;
    activeMsgEl = msgEl;
    p.style.display = "flex";
    p.style.top = Math.max(10, rect.top - 48) + "px";
    p.style.left = Math.max(10, Math.min(window.innerWidth - 320, rect.left)) + "px";
  }
  document.addEventListener("mouseup", function () { setTimeout(checkSelection, 25); });
  document.addEventListener("touchend", function () { setTimeout(checkSelection, 85); });
  document.addEventListener("selectionchange", function () { setTimeout(checkSelection, 65); });
})();

// ACCD-HYBRID-COPILOT-PILLS-UI
(function () {
  function speakText(txt, btn) {
    if (!("speechSynthesis" in window)) { alert("Voice synthesis not supported in this browser."); return; }
    if (window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel();
      if (btn) btn.innerHTML = "<i class=\"fa-solid fa-volume-high\"></i><span>Read</span>";
      return;
    }
    var u = new SpeechSynthesisUtterance(String(txt || "").slice(0, 2500));
    u.rate = 1.02;
    u.onend = function () { if (btn) btn.innerHTML = "<i class=\"fa-solid fa-volume-high\"></i><span>Read</span>"; };
    if (btn) btn.innerHTML = "<i class=\"fa-solid fa-stop\"></i><span>Stop</span>";
    window.speechSynthesis.speak(u);
  }
  function decorateAiBubbles() {
    document.querySelectorAll("#chatBox .message.ai").forEach(function (msg) {
      if (msg.dataset.copilotPills) return;
      msg.dataset.copilotPills = "1";
      var bodyEl = msg.querySelector(".ai-body, .frame-prose, .msg-body");
      var text = bodyEl ? bodyEl.innerText : msg.innerText;
      var strip = document.createElement("div");
      strip.className = "acd-pill-strip";
      strip.innerHTML =
        "<button type=\"button\" class=\"acd-mini-pill\" data-cp=\"diff\"><i class=\"fa-solid fa-code-compare\"></i><span>Diff</span></button>" +
        "<button type=\"button\" class=\"acd-mini-pill\" data-cp=\"teach\"><i class=\"fa-solid fa-graduation-cap\"></i><span>Co-Teacher</span></button>" +
        "<button type=\"button\" class=\"acd-mini-pill\" data-cp=\"read\"><i class=\"fa-solid fa-volume-high\"></i><span>Read</span></button>" +
        "<button type=\"button\" class=\"acd-mini-pill\" data-cp=\"suggest\"><i class=\"fa-solid fa-lightbulb\"></i><span>Suggest</span></button>";
      var drawer = document.createElement("div");
      drawer.className = "acd-pill-drawer";
      drawer.style.display = "none";
      msg.appendChild(strip);
      msg.appendChild(drawer);
      strip.addEventListener("click", async function (e) {
        var b = e.target && e.target.closest && e.target.closest("button[data-cp]");
        if (!b) return;
        var kind = b.getAttribute("data-cp");
        if (kind === "read") { speakText(text, b); return; }
        if (drawer.style.display === "block" && drawer.dataset.activeKind === kind) {
          drawer.style.display = "none";
          return;
        }
        drawer.dataset.activeKind = kind;
        drawer.style.display = "block";
        if (kind === "diff") {
          drawer.textContent = "Computing Myers inline diff explanation...";
          try {
            var d = await api("/api/copilot/myers-diff", "POST", { before: "", after: text, filename: "ai_output" });
            drawer.innerHTML = "<strong>Myers Diff Summary (+" + (d.added_lines || 0) + " lines)</strong><br>" + escapeHtml(d.co_teacher_note || "");
          } catch (err) { drawer.textContent = "Diff ready: " + text.slice(0, 180); }
        } else if (kind === "teach") {
          drawer.innerHTML = "<strong>Co-Teacher Micro-Lesson:</strong><br>Break this step down into inputs, role permissions, and verification checks before committing changes.";
        } else if (kind === "suggest") {
          drawer.innerHTML = "<strong>Next Suggested Action:</strong><br>1. Save verified output to DBase or private PSTM.<br>2. Tag @AI with #debug or #plan to run the next step.";
        }
      });
    });
  }
  function mountHomeCopilotBar() {
    var greet = document.getElementById("accdBottomGreeting");
    if (!greet || document.getElementById("acdHomeCopilotBar")) return;
    var bar = document.createElement("div");
    bar.id = "acdHomeCopilotBar";
    bar.className = "acd-home-copilot-bar";
    bar.innerHTML =
      "<button type=\"button\" class=\"acd-mini-pill\" id=\"pillHomeBrainstorm\"><i class=\"fa-solid fa-brain\"></i><span>Brainstorm</span></button>" +
      "<button type=\"button\" class=\"acd-mini-pill\" id=\"pillHomeNews\"><i class=\"fa-solid fa-newspaper\"></i><span>Career News</span></button>" +
      "<button type=\"button\" class=\"acd-mini-pill\" id=\"pillHomeMetrics\"><i class=\"fa-solid fa-chart-line\"></i><span>Velocity</span></button>" +
      "<button type=\"button\" class=\"acd-mini-pill\" id=\"pillHomeSuggest\"><i class=\"fa-solid fa-lightbulb\"></i><span>Suggestions</span></button>";
    var drawer = document.createElement("div");
    drawer.id = "acdHomeCopilotDrawer";
    drawer.className = "acd-pill-drawer";
    drawer.style.maxWidth = "680px";
    drawer.style.margin = "0 auto 14px";
    drawer.style.display = "none";
    greet.insertAdjacentElement("afterend", drawer);
    greet.insertAdjacentElement("afterend", bar);
    bar.addEventListener("click", async function (e) {
      var b = e.target && e.target.closest && e.target.closest("button");
      if (!b) return;
      if (b.id === "pillHomeBrainstorm") {
        if (typeof window.sendMessage === "function") window.sendMessage("Start a personal brainstorming session", true);
        return;
      }
      drawer.style.display = "block";
      var oid = typeof activeOrgId !== "undefined" && activeOrgId ? ("?org_id=" + encodeURIComponent(activeOrgId)) : "";
      if (b.id === "pillHomeNews") {
        drawer.textContent = "Loading career-tailored briefing...";
        try {
          var n = await api("/api/copilot/career-news" + oid, "GET");
          drawer.innerHTML = "<strong>Career Briefing (" + escapeHtml(n.role || "builder") + " · " + escapeHtml(n.department || "ops") + ")</strong><br>" +
            (n.items || []).map(function (it) { return "• <strong>" + escapeHtml(it.title) + "</strong>: " + escapeHtml(it.summary); }).join("<br>");
        } catch (err) { drawer.textContent = "Unable to load news right now."; }
      } else {
        drawer.textContent = "Loading velocity & improvement metrics...";
        try {
          var m = await api("/api/copilot/improvement-metrics" + oid, "GET");
          drawer.innerHTML = "<strong>Velocity Score: " + (m.velocity_score || 70) + "/100</strong> (Rooms: " + (m.rooms_joined || 0) + " · AI Runs: " + (m.ai_assisted_runs || 0) + ")<br>" +
            (m.suggestions || []).map(function (s) { return "• " + escapeHtml(s); }).join("<br>");
        } catch (err) { drawer.textContent = "Unable to load metrics right now."; }
      }
    });
  }
  setInterval(function () { decorateAiBubbles(); mountHomeCopilotBar(); }, 900);
})();

// ACCD-SECTIONED-BUBBLE-PARTITIONS
(function () {
  function partitionBubbleText(bodyEl, rawText) {
    if (!bodyEl || bodyEl.dataset.partitioned === "1") return;
    var txt = String(rawText || bodyEl.textContent || "").trim();
    if (!txt) return;
    bodyEl.dataset.partitioned = "1";
    var blocks = txt.split(/\n(?=##+\s|(?:Plan|Diagnosis|Audit|Handover|Summary|Steps|Follow-up|Next):)/i);
    if (blocks.length <= 1 && txt.indexOf("```") === -1) return;
    bodyEl.innerHTML = "";
    blocks.forEach(function (blk) {
      var part = String(blk || "").trim();
      if (!part) return;
      var box = document.createElement("div");
      var isFu = /^follow-up:/i.test(part);
      box.className = "acd-sec-box" + (isFu ? " is-followup" : "");
      var lines = part.split("\n");
      var first = lines[0].trim();
      var titleMatch = first.match(/^(?:##+\s*(.+)|([A-Za-z][A-Za-z0-9 _-]{1,28}):\s*(.*))$/);
      if (titleMatch && (lines.length > 1 || isFu)) {
        var hdr = document.createElement("div");
        hdr.className = "acd-sec-title";
        hdr.textContent = (titleMatch[1] || titleMatch[2] || "").trim();
        box.appendChild(hdr);
        var rest = titleMatch[3] ? [titleMatch[3]].concat(lines.slice(1)).join("\n") : lines.slice(1).join("\n");
        var cnt = document.createElement("div");
        cnt.style.whiteSpace = "pre-wrap";
        cnt.textContent = rest.trim();
        box.appendChild(cnt);
      } else {
        box.style.whiteSpace = "pre-wrap";
        box.textContent = part;
      }
      bodyEl.appendChild(box);
    });
  }
  window.accdRenderStreamBody = function (bodyEl, finalTxt) {
    if (!bodyEl) return;
    delete bodyEl.dataset.partitioned;
    bodyEl.textContent = String(finalTxt || "");
    partitionBubbleText(bodyEl, finalTxt);
  };
  setInterval(function () {
    document.querySelectorAll("#chatBox .message.ai .ai-body, #chatBox .message.ai .frame-prose").forEach(function (el) {
      if (!el.dataset.partitioned && el.textContent && el.textContent.trim().length > 40) {
        partitionBubbleText(el, el.textContent);
      }
    });
  }, 800);
})();

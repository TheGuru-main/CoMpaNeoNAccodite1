/* ACCD-M5.2 path cell → Monaco; terminal cwd inside active repo only */
/**
 * Accodite Codespace P4
 * - Terminal: tap surface → ghost input (mobile keyboard)
 * - ▶ Run = editor file · ▶ Term = terminal line or re-run file
 * - create path/repo silent · open path swaps Monaco instantly
 * - repos listed as folders in Explorer
 */
(function () {
  "use strict";

  var monacoEditor = null;
  var logLines = [];
  var cmdBuf = "";
  var scope = "user";
  var repo = null;
  var cwd = "";
  var currentFile = "";
  var sidebarOpen = true;
  var termCollapsed = false;
  var termFocused = false;
  var lastRunPath = "";
  var termCtrlOn = false;
  var termAltOn = false;

  // ACCD-T1-TERM-STATUS — terminal status/sector/eof only (GSP start_row untouched)
  var currentSector = "CODING";
  try { currentSector = sessionStorage.getItem("acd_term_sector") || "CODING"; } catch (e) {}
  var eofMode = false;
  var eofLines = [];
  var eofTargetPath = "";


  var _repoUids = {};
  try { _repoUids = JSON.parse(sessionStorage.getItem("acd_repo_uids") || "{}"); } catch (e) {}

  function $(id) { return document.getElementById(id); }

  function saveRepoUid(name, uid) {
    if (!name || !uid) return;
    _repoUids[name] = uid;
    try { sessionStorage.setItem("acd_repo_uids", JSON.stringify(_repoUids)); } catch (e) {}
  }
  function getRepoUid(name) { return _repoUids[name] || ""; }

  function authHeaders() {
    var h = { "Content-Type": "application/json" };
    var token = (typeof authToken !== "undefined" && authToken) ||
                localStorage.getItem("coMpaNeoN_token") ||
                localStorage.getItem("access_token") ||
                localStorage.getItem("token") || "";
    if (token) h["Authorization"] = "Bearer " + token;
    var ph = "";
    try {
      if (typeof accdOwnerPhone === "function") ph = accdOwnerPhone() || "";
    } catch (e) {}
    if (!ph) {
      try {
        var u = window.ACCD_USER || window.currentUser || {};
        ph = (u.phone || u.phone_uid || localStorage.getItem("accd_phone") || "") + "";
      } catch (e2) {}
    }
    ph = String(ph || "").trim();
    if (ph) h["X-Accd-Phone"] = ph;
    return h;
  }

  function errText(e) {
    if (!e) return "unknown error";
    if (typeof e === "string") return e;
    if (e.message) return e.message;
    try { return JSON.stringify(e); } catch (x) { return String(e); }
  }

  
  function accdOwnerPhone() {
    try {
      var u = (window.ACCD_USER || window.currentUser || {});
      var ph = u.phone || u.phone_uid || localStorage.getItem("accd_phone") || "";
      return String(ph || "").trim();
    } catch (e) { return ""; }
  }

async function api(path, method, body) {
    var opt = { method: method || "GET", headers: authHeaders() };
    if (body != null) opt.body = JSON.stringify(body);
    var res = await fetch(path, opt);
    var text = await res.text();
    var data;
    try { data = JSON.parse(text); } catch (e) {
      throw new Error("HTTP " + res.status + " " + text.slice(0, 200));
    }
    if (!res.ok) {
      var d = data.detail || data.error || data.message || data;
      throw new Error(typeof d === "string" ? d : JSON.stringify(d));
    }
    return data;
  }

  function detectLang(path) {
    var n = (path || "").toLowerCase();
    if (n.endsWith(".py")) return "python";
    if (n.endsWith(".js") || n.endsWith(".jsx")) return "javascript";
    if (n.endsWith(".ts") || n.endsWith(".tsx")) return "typescript";
    if (n.endsWith(".html")) return "html";
    if (n.endsWith(".css")) return "css";
    if (n.endsWith(".md")) return "markdown";
    if (n.endsWith(".sh")) return "shell";
    if (n.endsWith(".json")) return "json";
    return "plaintext";
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function paintTerm() {
    var out = $("codeOutput");
    if (!out) return;
    var nearBottom = (out.scrollHeight - out.scrollTop - out.clientHeight) < 56;
    var caret = termFocused ? "█" : "▌";
    out.innerHTML =
      '<span class="term-log">' + escapeHtml(logLines.join("")) + "</span>" +
      '<span class="term-line"><span style="color:#22d3ee">$ </span>' +
      escapeHtml(cmdBuf) + '<span class="term-caret" style="color:#22d3ee">' + caret + '</span></span>';
    if (nearBottom) out.scrollTop = out.scrollHeight;
  }

  function writeLog(s) {
    logLines.push(s);
    if (logLines.length > 2000) logLines = logLines.slice(-1500);
    paintTerm();
  }

  function focusTerm() {
    termFocused = true;
    // ACCD-FOCUS-PAINT
    paintTerm();
    var ghost = $("termGhostInput");
    if (ghost) {
      try { ghost.focus({ preventScroll: true }); } catch (e) { try { ghost.focus(); } catch (e2) {} }
      setTimeout(function () {
        try { ghost.focus(); } catch (e) {}
      }, 50);
    }
    var out = $("codeOutput");
    if (out) out.classList.add("term-focused");
    paintTerm();
  }

  function blurTerm() {
    termFocused = false;
    var out = $("codeOutput");
    if (out) out.classList.remove("term-focused");
    paintTerm();
  }

  function ensureGhostInput() {
    var cons = $("codeConsole");
    if (!cons || $("termGhostInput")) return;
    var inp = document.createElement("input");
    inp.id = "termGhostInput";
    inp.type = "text";
    inp.autocomplete = "off";
    inp.autocapitalize = "off";
    inp.spellcheck = false;
    inp.setAttribute("inputmode", "text");
    inp.setAttribute("enterkeyhint", "go");
    inp.style.cssText = "position:absolute;left:0;right:0;bottom:0;height:36px;opacity:0.02;border:0;padding:0;margin:0;z-index:5;width:100%;background:transparent;color:transparent;caret-color:transparent;font-size:16px;";
    cons.style.position = "relative";
    cons.appendChild(inp);

    inp.addEventListener("focus", function () { termFocused = true; paintTerm(); });
    inp.addEventListener("blur", function () {
      setTimeout(function () {
        if (document.activeElement !== inp) blurTerm();
      }, 80);
    });
    inp.addEventListener("input", function () { cmdBuf = inp.value; paintTerm(); });
    inp.addEventListener("keydown", function (e) {
      // T1 hotkeys — do not alter repo_uid / start_row
      if (e.ctrlKey && e.shiftKey && (e.key === "S" || e.key === "s")) {
        e.preventDefault(); printStatus(); return;
      }
      if (e.ctrlKey && e.shiftKey && (e.key === "H" || e.key === "h")) {
        e.preventDefault(); printHelp(); return;
      }
      if (e.ctrlKey && e.altKey && (e.key === "T" || e.key === "t")) {
        e.preventDefault(); toggleSector(); return;
      }
      if (e.ctrlKey && e.shiftKey && (e.key === "C" || e.key === "c")) {
        e.preventDefault(); beginEofStream(""); return;
      }
      if (window.__termCtrl && e.key.length === 1 && !e.metaKey) {
        e.preventDefault();
        var ch = e.key.toLowerCase();
        writeLog("^" + ch + "\n");
        // common: Ctrl+C cancel eof/stream, Ctrl+L clear
        if (ch === "c") {
          if (eofMode) { eofMode = false; eofLines = []; eofTargetPath = ""; writeLog("[eof] cancelled\n"); }
          window.__termCtrl = false; termCtrlOn = false;
          cmdBuf = ""; inp.value = ""; paintTerm(); return;
        }
        if (ch === "l") {
          logLines = []; window.__termCtrl = false; termCtrlOn = false;
          cmdBuf = ""; inp.value = ""; paintTerm(); return;
        }
        window.__termCtrl = false; termCtrlOn = false;
        paintTerm();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        var line = cmdBuf;
        cmdBuf = "";
        inp.value = "";
        paintTerm();
        onCommand(line);
      } else if (e.key === "Escape") {
        if (eofMode) {
          eofMode = false; eofLines = []; eofTargetPath = "";
          writeLog("[eof] cancelled\n");
        }
        cmdBuf = "";
        inp.value = "";
        paintTerm();
      }
    });
  }

  function setSidebar(open) {
    sidebarOpen = open;
    var sb = $("codeSidebar");
    if (!sb) return;
    if (open) {
      sb.style.display = "block";
      sb.style.width = "180px";
      sb.style.flex = "0 0 180px";
    } else {
      sb.style.display = "none";
      sb.style.width = "0";
      sb.style.flex = "0 0 0";
    }
    layoutEditor();
  }

  function setTermCollapsed(c) {
    termCollapsed = c;
    var cons = $("codeConsole");
    var btn = $("btnToggleTerm");
    var out = $("codeOutput");
    var bar = $("termActionBar");
    if (!cons) return;
    if (c) {
      cons.style.flex = "0 0 32px";
      cons.style.minHeight = "32px";
      if (out) out.style.display = "none";
      if (bar) bar.style.display = "none";
      if (btn) btn.textContent = "Terminal ▸";
    } else {
      cons.style.flex = "0 0 30%";
      cons.style.minHeight = "120px";
      if (out) out.style.display = "block";
      if (bar) bar.style.display = "flex";
      if (btn) btn.textContent = "Terminal ▾";
    }
    layoutEditor();
  }

  function layoutEditor() {
    if (monacoEditor) setTimeout(function () {
      try { monacoEditor.layout(); } catch (e) {}
    }, 120);
  }


  /* ACCD-RepoTreeProvider — VS Code TreeDataProvider-shaped, web-only.
   * Not a stub: drives Explorer via /sandbox/fs/list + openFile.
   * getChildren / getTreeItem / executeCommand mirror VS Code concepts.
   */
  var RepoTreeProvider = {
    _cache: null,
    _cacheRepo: "",

    invalidate: function () {
      this._cache = null;
      this._cacheRepo = "";
    },

    /** Root or folder children (lazy). element null = repo root. */
    listChildren: async function (elementPath) {
      if (!repo) return [];
      var path = elementPath || "";
      var data = await api(
        "/sandbox/fs/list?scope=" + encodeURIComponent(scope) +
        "&repo=" + encodeURIComponent(repo) +
        "&path=" + encodeURIComponent(path)
      );
      var out = [];
      (data.entries || []).forEach(function (e) {
        if (e.name === ".git" || (e.path && e.path.split("/")[0] === ".git")) return;
        out.push({
          name: e.name,
          path: e.path || e.name,
          type: e.type === "dir" ? "dir" : "file",
          start_row: e.start_row,
          start_col: e.start_col,
          path_uid: e.path_uid,
          segments: e.segments,
          sep_markers: e.sep_markers,
        });
      });
      out.sort(function (a, b) {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        return String(a.name).localeCompare(String(b.name));
      });
      return out;
    },

    /** Full tree entries (same as old walk) for buildTree compatibility. */
    listAll: async function () {
      if (!repo) return [];
      if (this._cache && this._cacheRepo === repo) return this._cache;
      var all = [];
      var self = this;
      async function walk(path) {
        var kids = await self.listChildren(path);
        for (var i = 0; i < kids.length; i++) {
          all.push(kids[i]);
          if (kids[i].type === "dir") await walk(kids[i].path);
        }
      }
      await walk("");
      this._cache = all;
      this._cacheRepo = repo;
      return all;
    },

    /** UI representation of one node (TreeItem). */
    getTreeItem: function (element) {
      var isDir = element.type === "dir";
      var label = (isDir ? "📁 " : "📄 ") + element.name;
      if (!isDir && element.start_row != null) label += " · r" + element.start_row;
      return {
        label: label,
        path: element.path,
        type: isDir ? "dir" : "file",
        collapsible: isDir,
        contextValue: isDir ? "dir" : "file",
        start_row: element.start_row,
        start_col: element.start_col,
        path_uid: element.path_uid,
        segments: element.segments,
        command: isDir
          ? null
          : {
              id: "accodite.openPath",
              title: "Open",
              arguments: [element.path, {
                fromTree: true,
                place: {
                  start_row: element.start_row,
                  start_col: element.start_col,
                  path_uid: element.path_uid,
                  segments: element.segments,
                },
              }],
            },
      };
    },

    executeCommand: async function (cmd) {
      if (!cmd || !cmd.id) return;
      if (cmd.id === "accodite.openPath") {
        var path = cmd.arguments && cmd.arguments[0];
        var opts = (cmd.arguments && cmd.arguments[1]) || {};
        await openFile(path, opts);
      }
    },

    reveal: function (path) {
      var box = $("codeFileTree");
      if (!box || !path) return;
      var el = box.querySelector('[data-path="' + path.replace(/"/g, "") + '"]');
      if (el) {
        el.scrollIntoView({ block: "nearest" });
        el.style.color = "#22d3ee";
      }
    },
  };

  function buildTree(entries) {
    var root = {};
    (entries || []).forEach(function (e) {
      var parts = (e.path || "").split("/").filter(Boolean);
      var node = root;
      parts.forEach(function (part, i) {
        var last = i === parts.length - 1;
        if (!node[part]) {
          node[part] = {
            __meta: {
              name: part,
              path: parts.slice(0, i + 1).join("/"),
              type: last ? e.type : "dir",
              children: {},
              start_row: last ? e.start_row : null,
              start_col: last ? e.start_col : null,
              path_uid: last ? e.path_uid : null,
              segments: last ? e.segments : null,
            },
          };
        }
        if (last) {
          if (e.start_row != null) node[part].__meta.start_row = e.start_row;
          if (e.start_col != null) node[part].__meta.start_col = e.start_col;
          if (e.path_uid) node[part].__meta.path_uid = e.path_uid;
          if (e.segments) node[part].__meta.segments = e.segments;
          node[part].__meta.type = e.type || "file";
        } else {
          node[part].__meta.type = "dir";
          node = node[part].__meta.children;
        }
      });
    });
    return root;
  }

  function renderNode(container, nodeMap, depth) {
    // Capture active repo at paint time so clicks cannot open another repo's buffer
    var repoAtPaint = repo;
    Object.keys(nodeMap).sort().forEach(function (key) {
      var meta = nodeMap[key].__meta;
      var row = document.createElement("div");
      row.style.cssText = "padding:3px 0 3px " + (depth * 10) + "px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
      row.setAttribute("data-repo", repoAtPaint || "");
      row.setAttribute("data-path", meta.path || "");
      if (meta.type === "dir") {
        row.textContent = "📁 " + meta.name;
        row.onclick = function (ev) {
          ev.stopPropagation();
          if (repo !== repoAtPaint) {
            writeLog("tree stale — switched repo; refresh Explorer\n");
            return;
          }
          var kid = row.nextSibling;
          if (kid && kid.dataset && kid.dataset.folder === meta.path) {
            kid.style.display = kid.style.display === "none" ? "block" : "none";
          }
        };
        container.appendChild(row);
        var wrap = document.createElement("div");
        wrap.dataset.folder = meta.path;
        wrap.setAttribute("data-repo", repoAtPaint || "");
        container.appendChild(wrap);
        renderNode(wrap, meta.children, depth + 1);
      } else {
        var placeBit = meta.start_row != null ? (" · r" + meta.start_row) : "";
        row.textContent = "📄 " + meta.name + placeBit;
        if (meta.path_uid) row.setAttribute("data-path-uid", meta.path_uid);
        if (meta.start_row != null) row.setAttribute("data-start-row", String(meta.start_row));
        if (meta.path === currentFile && repo === repoAtPaint) {
          row.style.color = "#22d3ee";
          row.style.fontWeight = "600";
        }
        row.onclick = function (ev) {
          ev.stopPropagation();
          if (repo !== repoAtPaint) {
            writeLog("ignored file from repo '" + repoAtPaint + "' (active is '" + repo + "')\n");
            return;
          }
          var item = RepoTreeProvider.getTreeItem({
            name: meta.name, path: meta.path, type: meta.type || "file",
            start_row: meta.start_row, start_col: meta.start_col,
            path_uid: meta.path_uid, segments: meta.segments
          });
          if (item.command) RepoTreeProvider.executeCommand(item.command);
          else openFile(meta.path, { fromTree: true, place: { start_row: meta.start_row, start_col: meta.start_col, path_uid: meta.path_uid, segments: meta.segments } });
        };
        container.appendChild(row);
      }
    });
  }


  // ACCD-REPO-PATH-SCOPE
  // All FS paths are relative to active repo. Relative segments append to cwd.
  function requireRepo() {
    if (!repo) {
      writeLog("no active repo — create/open one in Explorer (each repo has its own tree)\n");
      return false;
    }
    return true;
  }

  function normalizeRel(path) {
    path = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
    var parts = [];
    path.split("/").forEach(function (seg) {
      if (!seg || seg === ".") return;
      if (seg === "..") {
        if (parts.length) parts.pop();
        return;
      }
      parts.push(seg);
    });
    return parts.join("/");
  }

  /** Resolve user path against active repo + cwd. Never crosses repos. */
  function resolvePath(userPath) {
    userPath = String(userPath || "").trim();
    if (!userPath || userPath === ".") return cwd || "";
    // strip mistaken leading repo name: /Accodite2/backend → backend
    if (repo) {
      var reRepo = new RegExp("^/*" + repo.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&") + "/*");
      userPath = userPath.replace(reRepo, "");
    }
    // absolute-within-repo only (no host fs)
    if (userPath.startsWith("/") || userPath.indexOf("\~/") === 0 || userPath.charAt(0) === "\~") {
      return normalizeRel(userPath.replace(/^\~/, "").replace(/^\/+/, ""));
    }
    var base = cwd || "";
    return normalizeRel(base ? base + "/" + userPath : userPath);
  }

  function setCwd(rel) {
    cwd = normalizeRel(rel || "");
  }


  /** Hard-isolate active repo: clear editor, cwd, file; never keep foreign buffer. */
  async function switchRepo(name) {
    name = String(name || "").trim();
    if (!name) return;
    if (repo === name && currentFile) {
      await loadTree();
    try { forceCodespaceChrome(); /*after*/ } catch (e) {}
      return;
    }
    // optional autosave only if same-repo path already set
    if (monacoEditor && repo && currentFile) {
      try {
        await api("/sandbox/fs/write", "POST", {
          scope: scope, repo: repo, path: currentFile,
          content: monacoEditor.getValue()
        });
      } catch (e) {}
    }
    repo = name;
    RepoTreeProvider.invalidate();
    cwd = "";
    currentFile = "";
    var sel = $("codeRepoSelect");
    if (sel) sel.value = repo;
    if (monacoEditor) {
      try { monacoEditor.setValue(""); } catch (e) {}
    }
    var tab = $("codeTabLabel") || $("codeActivePath") || $("codeFileTab");
    if (tab) tab.textContent = repo + " · (no file)";
    writeLog("repo: " + repo + " (isolated tree)\n");
    await loadTree();
    await openFirstInActiveRepo();
  }

  async function openFirstInActiveRepo() {
    if (!repo) return;
    // Prefer common entrypoints only inside THIS repo; never another repo name.
    var candidates = [
      "README.md", "main.py", "backend/main.py", "app.py",
      "index.html", "public/index.html", "src/main.py", "src/index.js"
    ];
    for (var i = 0; i < candidates.length; i++) {
      try {
        await openFile(candidates[i], { silent: true });
        return;
      } catch (e) {}
    }
    // else leave empty editor — do not open a path from a previous repo
  }

  async function loadTree() {
    var box = $("codeFileTree");
    if (!box) return;
    box.innerHTML = "";

    var repoWrap = document.createElement("div");
    var title = document.createElement("div");
    title.style.cssText = "opacity:0.55;margin-bottom:4px;font-size:11px;";
    title.textContent = "REPOS";
    repoWrap.appendChild(title);

    try {
      var data = await api("/sandbox/repos?scope=" + encodeURIComponent(scope));
      var repos = data.repos || [];
      if (!repos.length) {
        var empty = document.createElement("div");
        empty.style.opacity = "0.5";
        empty.textContent = "No repos — + Repo";
        repoWrap.appendChild(empty);
      }
      repos.forEach(function (r) {
        var row = document.createElement("div");
        row.style.cssText = "padding:4px 0;cursor:pointer;";
        var active = r.name === repo;
        row.innerHTML = (active ? "📂 " : "📁 ") +
          "<span style='" + (active ? "color:#22d3ee;font-weight:600" : "") + "'>" +
          escapeHtml(r.name) + "</span>" +
          (r.start_row != null ? " <span style='opacity:0.45;font-size:10px'>r" + r.start_row + "</span>" : "");
        row.onclick = async function () {
          await switchRepo(r.name);
        };
        repoWrap.appendChild(row);
      });
    } catch (e) {}
    box.appendChild(repoWrap);
    if (!repo) return;

    var filesTitle = document.createElement("div");
    filesTitle.style.cssText = "opacity:0.55;margin:8px 0 4px;font-size:11px;";
    filesTitle.textContent = "FILES · " + repo;
    box.appendChild(filesTitle);

    try {
      RepoTreeProvider.invalidate();
      var all = await RepoTreeProvider.listAll();
      var treeRoot = document.createElement("div");
      treeRoot.setAttribute("data-active-repo", repo || "");
      box.appendChild(treeRoot);
      renderNode(treeRoot, buildTree(all), 0);
      if (currentFile) RepoTreeProvider.reveal(currentFile);
    } catch (err) {
      writeLog("tree: " + errText(err) + "\n");
    }
  }

  function updateVscodeStatus() {
    var bar = $("vscodeStatusBar");
    if (!bar) {
      var mon = $("monacoContainer");
      if (!mon || !mon.parentNode) return;
      bar = document.createElement("div");
      bar.id = "vscodeStatusBar";
      bar.style.cssText = "flex:0 0 22px;display:flex;align-items:center;gap:12px;padding:0 10px;background:#007acc;color:#ffffff;font-size:11px;font-family:ui-monospace,Menlo,monospace;user-select:none;";
      mon.parentNode.appendChild(bar);
    }
    var pos = monacoEditor ? monacoEditor.getPosition() : null;
    var ln = pos ? pos.lineNumber : 1;
    var col = pos ? pos.column : 1;
    var lang = detectLang(currentFile || "main.py");
    var uid = repo ? getRepoUid(repo) : "";
    bar.innerHTML =
      "<span>" + escapeHtml(repo || "no-repo") + "</span>" +
      "<span>Ln " + ln + ", Col " + col + "</span>" +
      "<span>Spaces: 4</span>" +
      "<span>UTF-8</span>" +
      "<span>" + escapeHtml(lang) + "</span>" +
      (uid ? "<span style='margin-left:auto;opacity:0.9'>uid:" + escapeHtml(uid.slice(0, 14)) + "</span>" : "");
  }

  function initMonaco() {
    var el = $("monacoContainer");
    if (!el) return;
    if (monacoEditor) { layoutEditor(); updateVscodeStatus(); return; }
    if (typeof require === "undefined") {
      el.innerHTML = "<p style='color:#f87171;padding:1rem'>Monaco missing — hard refresh</p>";
      return;
    }
    require.config({ paths: { vs: "https://jsdelivr.net" } });
    require(["vs/editor/editor.main"], function () {
      monacoEditor = monaco.editor.create(el, {
        value: "",
        language: "python",
        theme: "vs-dark",
        automaticLayout: true,
        fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, Menlo, Consolas, monospace",
        fontLigatures: true,
        fontSize: 13.5,
        lineHeight: 20,
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: true,
        wordWrap: "on",
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        cursorBlinking: "smooth",
        cursorSmoothCaretAnimation: "on",
        renderLineHighlight: "all",
        renderWhitespace: "selection",
        bracketPairColorization: { enabled: true },
        guides: { bracketPairs: true, indentation: true },
        autoClosingBrackets: "always",
        autoClosingQuotes: "always",
        autoIndent: "full",
        formatOnPaste: true,
        suggestOnTriggerCharacters: true,
        quickSuggestions: { other: true, comments: false, strings: true },
        minimap: { enabled: window.innerWidth >= 768, scale: 1 },
        folding: true,
        glyphMargin: true,
        lineNumbersMinChars: 3,
      });
      monacoEditor.onDidChangeCursorPosition(updateVscodeStatus);
      monacoEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, function () { saveFile(); });
      updateVscodeStatus();
    });
  }

  async function openFile(path, opts) {
    opts = opts || {};
    if (!repo || !path) return;
    path = normalizeRel(String(path));
    // Never treat another repo folder name as a path under this repo
    if (!path) return;
    // Bind this open to the active repo only
    var boundRepo = repo;
    try {
      if (monacoEditor && currentFile && currentFile !== path) {
        try {
          await api("/sandbox/fs/write", "POST", {
            scope: scope, repo: repo, path: currentFile,
            content: monacoEditor.getValue(),
          });
        } catch (e) {}
      }
      var data = await api(
        "/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
        "&repo=" + encodeURIComponent(repo) +
        "&path=" + encodeURIComponent(path)
      );
      if (repo !== boundRepo) {
        writeLog("open aborted: repo switched during read\n");
        return;
      }
      currentFile = path;
      lastRunPath = path;
      try { RepoTreeProvider.reveal(path); } catch (e) {}
      if (monacoEditor) {
        monacoEditor.setValue(data.content || "");
        try {
          monaco.editor.setModelLanguage(monacoEditor.getModel(), detectLang(path));
        } catch (e) {}
        layoutEditor();
      }
            var tab = $("codeActivePath");
      if (tab) tab.textContent = repo + " / " + path;
      // M5.2: cwd stays inside repo at file parent (terminal cannot leave repo)
      var slash = path.lastIndexOf("/");
      setCwd(slash >= 0 ? path.slice(0, slash) : "");
      await loadTree();
      if (!opts.silent || opts.fromTree) {
        var pl = opts.place || {};
        var extra = "";
        if (pl.start_row != null) extra += " · r" + pl.start_row;
        if (pl.path_uid) extra += " · uid " + String(pl.path_uid).slice(0, 24);
        if (pl.segments && pl.segments.length) extra += " · " + pl.segments.join("");
        writeLog("opened " + path + extra + "\n");
        if (opts.fromTree) writeLog("path cell → Monaco · cwd /" + repo + (cwd ? "/" + cwd : "") + "\n");
      }

    } catch (err) {
      if (!opts.silent) writeLog("open: " + errText(err) + "\n");
    }
  }

  async function refreshRepos() {
    var sel = $("codeRepoSelect");
    if (!sel) return;
    var data = await api("/sandbox/repos?scope=" + encodeURIComponent(scope));
    var repos = data.repos || [];
    sel.innerHTML = "";
    if (!repos.length) {
      var o = document.createElement("option");
      o.value = "";
      o.textContent = "(no repo)";
      sel.appendChild(o);
      repo = null;
      return;
    }
    repos.forEach(function (r) {
      var o = document.createElement("option");
      o.value = r.name;
      o.textContent = r.name + (r.start_row != null ? " · r" + r.start_row : "");
      sel.appendChild(o);
    });
    if (!repo || !repos.find(function (r) { return r.name === repo; })) repo = repos[0].name;
    sel.value = repo;
  }

  var _creatingRepo = false;
  async function createRepo() {
    if (_creatingRepo) return;
    var name = prompt("Repo name (start with a letter):", "app");
    if (!name || !name.trim()) return;
    name = name.trim().replace(/\s+/g, "-");
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(name)) {
      writeLog("repo: name must start with a letter; only letters, digits, _ or -\n");
      return;
    }
    _creatingRepo = true;
    writeLog("creating repo " + name + " …\n");
    try {
      var created = await api("/sandbox/repos", "POST", { name: name, scope: scope || "user" });
      repo = name;
      cwd = "";
      var chainUid = (window.acdUidFromName && window.acdUidFromName(name)) || (created && created.repo_uid);
      if (chainUid) saveRepoUid(name, chainUid);
      if (created && created.existed) {
        writeLog("repo " + name + " already on disk · start_row=" + (created.start_row || "?") + "\n");
      } else {
        writeLog("repo " + name + " created · start_row=" + (created && created.start_row) + " · uid saved\n");
      }
      if (typeof window.acdOnRepoCreated === "function") {
        try { window.acdOnRepoCreated(created); } catch (e) {}
      }
      await refreshRepos();
      if (typeof switchRepo === "function") {
        try { await switchRepo(name); } catch (e) { await loadTree(); }
      } else {
        await loadTree();
        try { await openFirstInActiveRepo(); } catch (e) {}
      }
    } catch (e) {
      writeLog("repo create failed: " + errText(e) + "\n");
    } finally {
      _creatingRepo = false;
    }
  }

  async function saveFile() {
    if (!repo || !monacoEditor || !currentFile) return;
    try {
      await api("/sandbox/fs/write", "POST", {
        scope: scope, repo: repo, path: currentFile,
        content: monacoEditor.getValue(),
      });
    } catch (e) {
      writeLog("save: " + errText(e) + "\n");
    }
  }

  async function newFile() {
    if (!repo) { writeLog("select or create a repo first\n"); return; }
    var name = prompt("Path (e.g. backend/api.py):", "backend/app.py");
    if (!name || !name.trim()) return;
    var path = name.trim().replace(/^\/+/, "");
    var ext = path.includes(".") ? "." + path.split(".").pop() : ".py";
    var body = "";
    if (ext === ".py") body = 'print("ok")\n';
    else if (ext === ".js") body = 'console.log("ok");\n';
    else if (ext === ".html") body = "<!DOCTYPE html>\n<html><body></body></html>\n";
    else if (ext === ".css") body = "body { margin: 0; }\n";
    try {
      await api("/sandbox/fs/write", "POST", {
        scope: scope, repo: repo, path: path, content: body,
      });
      await openFile(path, { silent: true });
    } catch (e) {
      writeLog("file: " + errText(e) + "\n");
    }
  }

  async function newFolder() {
    if (!repo) return;
    var name = prompt("Folder path (e.g. backend/api):", "backend/api");
    if (!name || !name.trim()) return;
    var path = name.trim().replace(/^\/+/, "");
    try {
      await api("/sandbox/fs/mkdir", "POST", { scope: scope, repo: repo, path: path });
      await api("/sandbox/fs/write", "POST", {
        scope: scope, repo: repo, path: path + "/.keep", content: "",
      });
      await loadTree();
    } catch (e) {
      writeLog("mkdir: " + errText(e) + "\n");
    }
  }

  async function pushRepo() {
    if (!repo) return;
    await saveFile();
    var key = getRepoUid(repo) || prompt("repo_uid for " + repo + ":", "");
    if (!key) { writeLog("push needs repo_uid\n"); return; }
    saveRepoUid(repo, key);
    var msg = prompt("Push message:", "codespace snapshot") || "push";
    try {
      var data = await api("/sandbox/repos/" + encodeURIComponent(repo) + "/push", "POST", {
        scope: scope, repo: repo, repo_uid: key, message: msg,
      });
      writeLog("push ok · start_row=" + (data.start_row || "?") + "\n");
    } catch (e) {
      writeLog("push: " + errText(e) + "\n");
    }
  }

  async function runEditor() {
    if (!monacoEditor) { writeLog("editor not ready\n"); return; }
    if (!currentFile) { writeLog("open a file first\n"); return; }
    await saveFile();
    var source = monacoEditor.getValue();
    var lang = detectLang(currentFile);
    if (lang === "html" || lang === "css" || lang === "markdown" || lang === "json") {
      writeLog("cannot execute " + lang + "\n");
      return;
    }
    if (lang === "typescript") lang = "javascript";
    if (lang === "shell") lang = "bash";
    if (lang === "plaintext") lang = "python";
    writeLog("$ run " + currentFile + "\n");
    lastRunPath = currentFile;
    try {
      var data = await api("/sandbox/run", "POST", {
        source: source,
        filename: currentFile.split("/").pop(),
        lang: lang,
        context: scope,
        repo: repo,
      });
      if (data.stdout) writeLog(data.stdout.replace(/\n?$/, "\n"));
      if (data.stderr) writeLog(data.stderr.replace(/\n?$/, "\n"));
      if (data.error) writeLog("ERROR: " + data.error + "\n");
      writeLog("[exit " + data.exit_code + " · " + (data.backend || "?") + "]\n");
    } catch (e) {
      writeLog("run: " + errText(e) + "\n");
    }
  }

  async function runTerminal() {
    if (cmdBuf && cmdBuf.trim()) {
      var line = cmdBuf.trim();
      cmdBuf = "";
      var ghost = $("termGhostInput");
      if (ghost) ghost.value = "";
      paintTerm();
      await onCommand(line);
      return;
    }
    await runEditor();
  }


  function gspStartRowReadOnly() {
    // DISPLAY ONLY — does not recompute or rewrite repo_uid / start_row assignment.
    // Uses values already returned by backend / stored for this repo.
    var name = repo || "";
    var uid = getRepoUid(name) || "";
    return { repo: name, repo_uid: uid, note: "start_row from server on create; not recalculated here" };
  }

  function printStatus() {
    var g = gspStartRowReadOnly();
    writeLog("--- status ---\n");
    writeLog("sector   : " + currentSector + "\n");
    writeLog("scope    : " + scope + "\n");
    writeLog("repo     : " + (g.repo || "(none)") + "\n");
    writeLog("repo_uid : " + (g.repo_uid || "(none)") + "\n");
    writeLog("cwd      : /" + (repo || "") + (cwd ? "/" + cwd : "") + "\n");
    writeLog("file     : " + (currentFile || "(none)") + "\n");
    writeLog("note     : " + g.note + "\n");
  }

  function printHelp() {
    writeLog(
      "pwd ls cd cat run clear help mkdir touch clone status sector eof\n" +
      "clone <url> [RepoName]  shallow into GSP repo (default depth 1)\n" +
      "key <uid>  push|commit [msg]\n" +
      "git|pip|npm|curl via network exec\n" +
      "hotkeys (term focus): Ctrl+Shift+S status · Ctrl+Shift+H help\n" +
      "  Ctrl+Alt+T sector · Ctrl+Shift+C eof stream\n" +
      "eof: type 'eof [path]' then lines, then EOF alone to write\n"
    );
  }

  function toggleSector() {
    var sectors = ["CODING", "LAW", "HEALTH"];
    var i = sectors.indexOf(currentSector);
    if (i < 0) i = 0;
    currentSector = sectors[(i + 1) % sectors.length];
    try { sessionStorage.setItem("acd_term_sector", currentSector); } catch (e) {}
    writeLog("[sector] " + currentSector + "\n");
  }

  async function finishEofStream() {
    var body = eofLines.join("\n");
    var path = eofTargetPath || (cwd ? cwd + "/COMMIT.txt" : "COMMIT.txt");
    eofMode = false;
    eofLines = [];
    eofTargetPath = "";
    if (!repo) {
      writeLog("eof: open/create a repo first (GSP uid unchanged)\n");
      return;
    }
    try {
      await api("/sandbox/fs/write", "POST", {
        scope: scope,
        repo: repo,
        path: path,
        content: body
      });
      writeLog("[eof] wrote " + path + " (" + body.length + " bytes) sector=" + currentSector + "\n");
      if (typeof loadTree === "function") try { await loadTree(); } catch (e) {}
      try { await openFile(path, { silent: true }); } catch (e) {}
    } catch (e) {
      writeLog("eof: " + errText(e) + "\n");
    }
  }

  function beginEofStream(arg) {
    eofMode = true;
    eofLines = [];
    eofTargetPath = (arg || "").trim();
    writeLog("[eof] enter payload; line with only EOF ends stream\n");
    if (eofTargetPath) writeLog("[eof] target path: " + eofTargetPath + "\n");
  }

  async function onCommand(line) {
    line = (line || "").trim();
    if (!line) return;
    writeLog("$ " + line + "\n");
    var parts = line.split(/\s+/);
    var cmd = parts[0].toLowerCase();
    var arg = parts.slice(1).join(" ");

    if (typeof window.acdGspTermCommand === "function") {
      var handled = await window.acdGspTermCommand(cmd, parts, {
        repo: repo, scope: scope, api: api, writeLog: writeLog, errText: errText, arg: arg
      });
      if (handled) return;
    }

    // T1 commands (no GSP/repo_uid mutation)
    if (eofMode) {
      if (line === "EOF" || line === "eof") {
        await finishEofStream();
      } else {
        eofLines.push(line);
        writeLog("| " + line + "\n");
      }
      return;
    }
    if (cmd === "help") {
      printHelp();
      return;
    }
    if (cmd === "status") {
      printStatus();
      return;
    }
    if (cmd === "sector") {
      if (arg) {
        var up = arg.trim().toUpperCase();
        if (["CODING", "LAW", "HEALTH"].indexOf(up) >= 0) {
          currentSector = up;
          try { sessionStorage.setItem("acd_term_sector", currentSector); } catch (e) {}
          writeLog("[sector] " + currentSector + "\n");
        } else {
          writeLog("sector: use CODING | LAW | HEALTH\n");
        }
      } else {
        toggleSector();
      }
      return;
    }
    if (cmd === "eof" || cmd === "commitstream") {
      beginEofStream(arg);
      return;
    }
    if (cmd === "clear") { logLines = []; paintTerm(); return; }
    if (cmd === "pwd") {
      if (!repo) { writeLog("no active repo\n"); return; }
      writeLog("/" + repo + (cwd ? "/" + cwd : "") + "\n");
      return;
    }
    if (cmd === "ls") {
      if (!requireRepo()) return;
      try {
        var listPath = arg ? resolvePath(arg) : (cwd || "");
        var data = await api(
          "/sandbox/fs/list?scope=" + encodeURIComponent(scope) +
          "&repo=" + encodeURIComponent(repo) +
          "&path=" + encodeURIComponent(listPath)
        );
        var names = (data.entries || []).map(function (e) {
          var n = e.type === "dir" ? e.name + "/" : e.name;
          if (e.start_row != null) n += "[r" + e.start_row + "]";
          return n;
        });
        writeLog((names.join("  ") || "(empty)") + "\n");
        writeLog("[repo " + repo + " · cwd /" + (listPath || "") + "]\n");
      } catch (e) { writeLog("ls: " + errText(e) + "\n"); }
      return;
    }
    if (cmd === "cd") {
      if (!requireRepo()) return;
      if (!arg || arg === "/" || arg === "\~") {
        setCwd("");
        writeLog("/" + repo + "\n");
        return;
      }
      if (arg === "..") {
        var parts = (cwd || "").split("/").filter(Boolean);
        parts.pop();
        setCwd(parts.join("/"));
        writeLog("/" + repo + (cwd ? "/" + cwd : "") + "\n");
        return;
      }
      var target = resolvePath(arg);
      try {
        var st = await api(
          "/sandbox/fs/list?scope=" + encodeURIComponent(scope) +
          "&repo=" + encodeURIComponent(repo) +
          "&path=" + encodeURIComponent(target)
        );
        if (st.type === "file") {
          writeLog("not a directory: " + target + "\n");
          return;
        }
        setCwd(target);
        writeLog("/" + repo + (cwd ? "/" + cwd : "") + "\n");
      } catch (e) { writeLog(errText(e) + "\n"); }
      return;
    }
    
    
    if (cmd === "clone") {
      // clone <url> [as RepoName]  — depth 1 into active or named GSP repo
      if (!parts[1]) { writeLog("usage: clone <git-url> [RepoName]\\n"); return; }
      var url = parts[1];
      var asName = parts[2] || "";
      if (asName === "as" && parts[3]) asName = parts[3];
      if (asName) {
        try {
          // create repo if missing
          var list = await api("/sandbox/repos?scope=" + encodeURIComponent(scope));
          var names = (list.repos || []).map(function (r) { return r.name; });
          if (names.indexOf(asName) < 0) {
            var created = await api("/sandbox/repos", "POST", { name: asName, scope: scope });
            if (created.repo_uid) saveRepoUid(asName, created.repo_uid);
            writeLog("created GSP repo " + asName + (created.start_row != null ? " · r" + created.start_row : "") + "\\n");
          }
          await switchRepo(asName);
        } catch (e) {
          writeLog("clone/repo: " + errText(e) + "\\n");
          return;
        }
      }
      if (!requireRepo()) return;
      var depth = "1";
      for (var i = 1; i < parts.length; i++) {
        if (parts[i] === "--depth" && parts[i + 1]) depth = parts[i + 1];
      }
      var dest = ".";
      // clone into current repo working tree via temp then merge is complex;
      // use git remote fetch into active repo dir
      var gline = "git init 2>/dev/null; git remote remove origin 2>/dev/null; git remote add origin " + url +
        " && git fetch --depth " + depth + " origin main 2>/dev/null || git fetch --depth " + depth + " origin master; " +
        "git checkout -f -B main FETCH_HEAD 2>/dev/null || git checkout -f -B master FETCH_HEAD";
      writeLog("clone → repo " + repo + " (depth " + depth + ")\\n");
      try {
        if (typeof window.acdNetworkTermCommand === "function") {
          await window.acdNetworkTermCommand("git", gline.split(/\\s+/), {
            repo: repo, scope: scope, api: api, writeLog: writeLog, errText: errText,
            line: gline, refreshTree: loadTree
          });
        } else {
          writeLog("network terminal unavailable\\n");
        }
        await loadTree();
      } catch (e) { writeLog("clone: " + errText(e) + "\\n"); }
      return;
    }
    if (cmd === "gitimport" || cmd === "pullgh") {
      if (!requireRepo()) return;
      var url = arg || "https://github.com/TheGuru-main/CoMpaNeoNAccodite1.git";
      var line = "git init && git remote remove origin 2>/dev/null; git remote add origin " + url +
        " && git fetch --depth 1 origin main && git checkout -f -B main FETCH_HEAD";
      writeLog("$ gitimport force checkout over scaffold\n");
      try {
        var data = await api("/sandbox/exec", "POST", {
          command: line, scope: scope, repo: repo, network: true, timeout_s: 300
        });
        if (data.stdout) writeLog(data.stdout.replace(/\n?$/, "\n"));
        if (data.stderr) writeLog(data.stderr.replace(/\n?$/, "\n"));
        writeLog("[exit " + data.exit_code + "]\n");
        cwd = "";
        await loadTree();
      } catch (e) { writeLog(errText(e) + "\n"); }
      return;
    }
if (cmd === "cat" && arg) {
      var path = cwd ? cwd + "/" + arg : arg;
      try {
        var data = await api(
          "/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
          "&repo=" + encodeURIComponent(repo) +
          "&path=" + encodeURIComponent(path)
        );
        writeLog(data.content + (String(data.content).endsWith("\n") ? "" : "\n"));
      } catch (e) { writeLog(errText(e) + "\n"); }
      return;
    }
    if (cmd === "run") {
      if (arg) {
        var rp = cwd ? cwd + "/" + arg : arg;
        await openFile(rp, { silent: true });
      }
      await runEditor();
      return;
    }
    if (cmd === "key" || cmd === "uid") {
      if (!repo) { writeLog("no repo\n"); return; }
      if (arg) { saveRepoUid(repo, arg.trim()); writeLog("uid set\n"); return; }
      writeLog(getRepoUid(repo) ? "uid in session\n" : "no uid\n");
      return;
    }
    if (cmd === "push" || cmd === "commit") {
      if (!repo) { writeLog("no repo\n"); return; }
      var key = getRepoUid(repo);
      var msg = arg || (cmd + " from codespace");
      if (parts[1] && /^[a-f0-9]{16,}$/i.test(parts[1])) {
        key = parts[1]; saveRepoUid(repo, key);
        msg = parts.slice(2).join(" ").trim() || msg;
      }
      if (!key) {
        key = prompt("repo_uid:", "") || "";
        if (!key) { writeLog("needs repo_uid\n"); return; }
        saveRepoUid(repo, key);
      }
      try {
        var data = await api("/sandbox/repos/" + encodeURIComponent(repo) + "/" + cmd, "POST", {
          scope: scope, repo: repo, repo_uid: key, message: msg,
        });
        writeLog(cmd + " ok · start_row=" + (data.start_row || "?") + "\n");
      } catch (e) { writeLog(cmd + ": " + errText(e) + "\n"); }
      return;
    }
    if (cmd === "mkdir" && arg) {
      if (!requireRepo()) return;
      var mp = resolvePath(arg);
      try {
        await api("/sandbox/fs/mkdir", "POST", { scope: scope, repo: repo, path: mp });
        writeLog("mkdir " + mp + "\n");
        await api("/sandbox/fs/write", "POST", { scope: scope, repo: repo, path: mp + "/.keep", content: "" });
        await loadTree();
      } catch (e) { writeLog(errText(e) + "\n"); }
      return;
    }
    if (cmd === "touch" && arg) {
      if (!requireRepo()) return;
      var tp = resolvePath(arg);
      try {
        await api("/sandbox/fs/write", "POST", { scope: scope, repo: repo, path: tp, content: "" });
        await openFile(tp, { silent: true });
      } catch (e) { writeLog(errText(e) + "\n"); }
      return;
    }
    
    // ACCD-ACD-COMMANDS — internal build/inspect (git stays for GitHub remote only)
    if (cmd === "acd") {
      var sub = (parts[1] || "help").toLowerCase();
      var rest = parts.slice(2).join(" ").trim();
      if (sub === "help" || sub === "-h") {
        writeLog(
          "acd commands (internal):\n" +
          "  acd repo <name>     switch active repo by name\n" +
          "  acd pwd | acd ls | acd cd <path>\n" +
          "  acd rootcheck       .gsp.json, uid, start_row, cwd\n" +
          "  acd heartbeat       sandbox /health\n" +
          "  acd grep <pat> [path]\n" +
          "  acd sed <old> <new> <path>\n" +
          "  acd eof <path>      append next line (use: acd eof path | text…)\n" +
          "  acd status          repo · cwd · scope\n" +
          "git clone|pull|push  real GitHub remotes only\n"
        );
        return;
      }
      if (sub === "status") {
        writeLog("repo=" + (repo || "(none)") + " cwd=" + (cwd || "/") + " scope=" + scope + "\n");
        return;
      }
      if (sub === "repo") {
        if (!rest) { writeLog("usage: acd repo <name>\n"); return; }
        var rname = rest.split(/\s+/)[0];
        try {
          var lr = await api("/sandbox/repos?scope=" + encodeURIComponent(scope));
          var names = (lr.repos || []).map(function (x) { return x.name; });
          if (names.indexOf(rname) < 0) {
            writeLog("acd repo: not found '" + rname + "' — create in Explorer or: names=" + names.join(", ") + "\n");
            return;
          }
          await switchRepo(rname);
          writeLog("acd: active repo " + rname + "\n");
        } catch (e) { writeLog("acd repo: " + errText(e) + "\n"); }
        return;
      }
      if (sub === "pwd") {
        writeLog((repo ? ("/" + repo + (cwd ? "/" + cwd : "")) : "/") + "\n");
        return;
      }
      if (sub === "ls") {
        if (!requireRepo()) return;
        try {
          var data = await api(
            "/sandbox/fs/list?scope=" + encodeURIComponent(scope) +
            "&repo=" + encodeURIComponent(repo) +
            "&path=" + encodeURIComponent(cwd || "")
          );
          var names = (data.entries || []).filter(function (e) {
            return e.name !== ".git";
          }).map(function (e) {
            return e.type === "dir" ? e.name + "/" : e.name;
          });
          writeLog((names.join("  ") || "(empty)") + "\n");
        } catch (e) { writeLog(errText(e) + "\n"); }
        return;
      }
      if (sub === "cd") {
        if (!requireRepo()) return;
        var target = rest || "/";
        if (target === "/" || target === "~") { setCwd(""); writeLog("/" + repo + "\n"); return; }
        var np = resolvePath(target);
        try {
          var ld = await api(
            "/sandbox/fs/list?scope=" + encodeURIComponent(scope) +
            "&repo=" + encodeURIComponent(repo) +
            "&path=" + encodeURIComponent(np)
          );
          if (!ld || ld.error) { writeLog("acd cd: path not found " + np + "\n"); return; }
          setCwd(np);
          writeLog("/" + repo + (cwd ? "/" + cwd : "") + "\n");
        } catch (e) { writeLog("acd cd: " + errText(e) + "\n"); }
        return;
      }
      if (sub === "rootcheck") {
        if (!requireRepo()) return;
        try {
          var g = await api("/sandbox/repos/" + encodeURIComponent(repo) + "/rootcheck?scope=" + encodeURIComponent(scope) + "&cwd=" + encodeURIComponent(cwd || ""));
          writeLog(
            "rootcheck " + (g.ok ? "OK" : "FAIL") + "\n" +
            "  repo=" + repo + " on_disk=" + g.on_disk + "\n" +
            "  start_row=" + (g.start_row || "?") + " expected=" + (g.expected_start_row || "?") + "\n" +
            "  repo_uid=" + (g.repo_uid || "?") + "\n" +
            "  cwd=" + (g.cwd || "/") + " cwd_ok=" + g.cwd_ok + "\n" +
            "  files=" + (g.files || 0) + " manifest=" + g.manifest_listed + "\n" +
            (g.issues && g.issues.length ? ("  issues: " + g.issues.join("; ") + "\n") : "")
          );
        } catch (e) {
          writeLog("rootcheck FAIL: " + errText(e) + "\n");
        }
        return;
      }
      if (sub === "heartbeat" || sub === "health") {
        try {
          var h = await api("/sandbox/health");
          writeLog(
            "heartbeat ok=" + h.ok + " writable=" + h.writable +
            " root=" + h.root + (h.ephemeral_hint ? " ⚠ ephemeral /tmp" : "") + "\n"
          );
        } catch (e) { writeLog("heartbeat FAIL: " + errText(e) + "\n"); }
        return;
      }
      if (sub === "eof") {
        if (!requireRepo()) return;
        var epath = rest.split(/\s+/)[0];
        var etext = rest.slice(epath.length).trim();
        if (!epath) { writeLog("usage: acd eof <path> <text>\n"); return; }
        if (!etext) { writeLog("acd eof: provide text after path\n"); return; }
        try {
          var erel = resolvePath(epath);
          var prev = "";
          try {
            var rd = await api("/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
              "&repo=" + encodeURIComponent(repo) + "&path=" + encodeURIComponent(erel));
            prev = rd.content || "";
          } catch (e) {}
          if (prev && !prev.endsWith("\n")) prev += "\n";
          await api("/sandbox/fs/write", "POST", {
            scope: scope, repo: repo, path: erel, content: prev + etext + "\n"
          });
          writeLog("acd eof: appended → " + erel + "\n");
        } catch (e) { writeLog("acd eof: " + errText(e) + "\n"); }
        return;
      }
      if (sub === "sed") {
        if (!requireRepo()) return;
        var path = "";
        var oldS = "";
        var newS = "";
        if (parts.length >= 5 && parts[2].indexOf("s/") !== 0) {
          oldS = parts[2]; newS = parts[3]; path = parts.slice(4).join(" ");
        } else {
          var sarg = parts.slice(2).join(" ");
          var m = sarg.match(/^s\/([^/]+)\/([^/]*)\/\s*(\S+)/);
          if (m) { oldS = m[1]; newS = m[2]; path = m[3]; }
        }
        if (!path || oldS === "") {
          writeLog("usage: acd sed <old> <new> <path>  OR  acd sed s/old/new/ <path>\n");
          return;
        }
        try {
          var rel = resolvePath(path);
          var rd = await api("/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
            "&repo=" + encodeURIComponent(repo) + "&path=" + encodeURIComponent(rel));
          var content = String(rd.content || "");
          if (content.indexOf(oldS) < 0) {
            writeLog("acd sed: pattern not found in " + rel + "\n");
            return;
          }
          var hits = content.split(oldS).length - 1;
          var next = content.split(oldS).join(newS);
          await api("/sandbox/fs/write", "POST", {
            scope: scope, repo: repo, path: rel, content: next
          });
          writeLog("acd sed: replaced in " + rel + " (" + hits + " hits)\n");
        } catch (e) { writeLog("acd sed: " + errText(e) + "\n"); }
        return;
      }
      if (sub === "grep") {
        if (!requireRepo()) return;
        var gpat = parts[2] || "";
        var gpath = parts[3] || cwd || "";
        if (!gpat) { writeLog("usage: acd grep <pattern> [path]\n"); return; }
        try {
          var greq = await api("/sandbox/exec", "POST", {
            scope: scope, repo: repo,
            command: "grep -Rn --exclude-dir=.git " + JSON.stringify(gpat) + " " + (gpath || "."),
            network: false
          });
          writeLog((greq.stdout || greq.output || "(no matches)") + "\n");
        } catch (e) { writeLog("acd grep: " + errText(e) + " — try net shell if grep missing\n"); }
        return;
      }
      writeLog("acd: unknown '" + sub + "' — acd help\n");
      return;
    }

    if (typeof window.acdNetworkTermCommand === "function") {
      var _netHandled = await window.acdNetworkTermCommand(cmd, parts, {
        repo: repo, scope: scope, api: api, writeLog: writeLog, errText: errText,
        line: line, refreshTree: typeof loadTree === "function" ? loadTree : null
      });
      if (_netHandled) return;
    }
    writeLog("unknown: " + cmd + " (help)\n");
  }



  // ACCD-TOOLBAR-DELEGATE — fallback ONLY if button has no onclick (wireBtn is primary)
  function bindToolbarDelegate() {
    var panel = $("codePanel");
    if (!panel || panel.dataset.acdToolbarBound === "1") return;
    panel.dataset.acdToolbarBound = "1";
    panel.addEventListener("click", function (ev) {
      if (ev.defaultPrevented) return;
      var t = ev.target;
      if (!t || !t.closest) return;
      var btn = t.closest("button[id^='btn']");
      if (!btn || !panel.contains(btn)) return;
      // Primary path is wireBtn onclick + stopPropagation — do not double-fire
      if (typeof btn.onclick === "function" && btn.dataset.acdWired === "1") return;
      var id = btn.id || "";
      if (!id) return;
      ev.preventDefault();
      try {
        if (id === "btnCodeBack" || id === "btnCloseCode") return goHome();
        if (id === "btnRunCode") return runEditor();
        if (id === "btnTermRun") return runTerminal();
        if (id === "btnNewRepo") return createRepo();
        if (id === "btnNewFile") return newFile();
        if (id === "btnNewFolder") return newFolder();
        if (id === "btnSaveFile") return saveFile();
        if (id === "btnPushRepo") return pushRepo();
        if (id === "btnToggleSidebar") return setSidebar(!sidebarOpen);
        if (id === "btnCloseSidebar") return setSidebar(false);
        if (id === "btnToggleTerm") return setTermCollapsed(!termCollapsed);
      } catch (err) {
        console.warn("[codespace toolbar]", id, err);
        try { writeLog("btn " + id + ": " + errText(err) + "\n"); } catch (e) {}
      }
    });
  }

  function goHome() {
    document.body.classList.remove("codespace-active");
    var panel = $("codePanel");
    if (panel) panel.style.setProperty("display", "none", "important");
    if (typeof window.acdGoHomeStrict === "function") window.acdGoHomeStrict();
  }

  async function showPanel() {
    try { forceCodespaceChrome(); } catch (e) {}
    var panel = $("codePanel");
    if (!panel) {
      console.error("[codespace] #codePanel missing from DOM");
      return;
    }
    document.body.classList.add("codespace-active");
    document.body.classList.remove("home-active");
    // Reliable overlay — always clickable above docs (z 11000)
    panel.style.setProperty("display", "flex", "important");
    panel.style.setProperty("flex-direction", "column", "important");
    panel.style.setProperty("position", "fixed", "important");
    panel.style.setProperty("inset", "0", "important");
    panel.style.setProperty("width", "100%", "important");
    panel.style.setProperty("height", "100%", "important");
    panel.style.setProperty("max-height", "100dvh", "important");
    panel.style.setProperty("background", "#0b1120", "important");
    panel.style.setProperty("z-index", "12000", "important");
    panel.style.setProperty("visibility", "visible", "important");
    panel.style.setProperty("opacity", "1", "important");
    panel.style.setProperty("pointer-events", "auto", "important");
    panel.classList.add("active");
    // Ensure toolbar buttons are never covered / non-interactive
    panel.querySelectorAll("button").forEach(function (b) {
      b.style.setProperty("pointer-events", "auto", "important");
      b.style.cursor = "pointer";
    });

    var body = $("codeBody");
    if (body) {
      body.style.display = "flex";
      body.style.flex = "1 1 auto";
      body.style.minHeight = "0";
      body.style.visibility = "visible";
    }
    var cons = $("codeConsole");
    if (cons) {
      cons.style.display = "flex";
      cons.style.flexDirection = "column";
      cons.style.minHeight = "140px";
      cons.style.visibility = "visible";
    }
    var mon = $("monacoContainer");
    if (mon) {
      mon.style.minHeight = "160px";
      mon.style.flex = "1";
      mon.style.visibility = "visible";
    }

    // close docs overlay if open
    try {
      if (typeof window.acdCloseDocs === "function") window.acdCloseDocs();
      var docs = document.getElementById("gspDocsPanel");
      if (docs) { docs.style.display = "none"; docs.classList.remove("acd-open"); }
    } catch (e) {}

    // Single bind path — wireBtn primary; delegate fallback if no onclick
    bindToolbar();
    bindToolbarDelegate();
    try { document.dispatchEvent(new CustomEvent("acd-codespace-open")); } catch (e) {}
    ensureGhostInput();
    setSidebar(true);
    setTermCollapsed(false);
    try { initMonaco(); } catch (e) { console.warn("[codespace] monaco", e); }
    try {
      await refreshRepos();
      await loadTree();
      if (repo) {
        await openFirstInActiveRepo();
      }
    } catch (e) {
      writeLog("boot: " + errText(e) + "\n");
    }
    writeLog("Codespace ready · type help\n");
    paintTerm();
    setTimeout(function () {
      try { layoutEditor(); } catch (e) {}
      try { focusTerm(); } catch (e) {}
    }, 200);
  }

  function wireBtn(id, fn) {
    var el = $(id);
    if (!el) return;
    el.dataset.acdWired = "1";
    el.onclick = function (e) {
      e.preventDefault();
      e.stopPropagation();
      try {
        var r = fn();
        if (r && typeof r.then === "function") {
          r.catch(function (err) {
            console.warn("[codespace]", id, err);
            try { writeLog(id + ": " + errText(err) + "\n"); } catch (x) {}
          });
        }
      } catch (err) {
        console.warn("[codespace]", id, err);
        try { writeLog(id + ": " + errText(err) + "\n"); } catch (x) {}
      }
    };
  }


  function forceCodespaceChrome() {
    var panel = $("codePanel");
    if (!panel) return;
    panel.style.setProperty("pointer-events", "auto", "important");
    panel.style.setProperty("z-index", "12000", "important");
    var bar = panel.querySelector(":scope > div");
    if (bar) {
      bar.style.pointerEvents = "auto";
      bar.style.zIndex = "12001";
      bar.querySelectorAll("button,select").forEach(function (b) {
        b.style.pointerEvents = "auto";
        b.style.cursor = "pointer";
      });
    }
    try { bindToolbar(); } catch (e) {}
    try { bindToolbarDelegate(); } catch (e) {}
  }

  function bindToolbar() {
    wireBtn("btnCodeBack", goHome);
    wireBtn("btnCloseCode", goHome);
    wireBtn("btnRunCode", runEditor);
    wireBtn("btnTermRun", runTerminal);
    wireBtn("btnNewRepo", createRepo);
    wireBtn("btnNewFile", newFile);
    wireBtn("btnNewFolder", newFolder);
    wireBtn("btnSaveFile", saveFile);
    wireBtn("btnPushRepo", pushRepo);
    wireBtn("btnToggleSidebar", function () { setSidebar(!sidebarOpen); });
    wireBtn("btnCloseSidebar", function () { setSidebar(false); });
    wireBtn("btnToggleTerm", function () { setTermCollapsed(!termCollapsed); });
    // hub open is owned by app.js acdOpenCodespace — do not steal btnHomeCode here
  }
  window.acdBindCodespaceToolbar = bindToolbar;
  window.acdForceCodespaceChrome = forceCodespaceChrome;

  function bind() {
    var panel = $("codePanel");
    if (panel) panel.style.setProperty("display", "none", "important");
    bindToolbarDelegate();
    ensureGhostInput();
    bindToolbar();

    var sel = $("codeRepoSelect");
    if (sel) {
      sel.onchange = async function () {
        if (sel.value) await switchRepo(sel.value);
        else { repo = null; cwd = ""; currentFile = ""; await loadTree(); }
      };
    }

    var out = $("codeOutput");
    if (out) {
      out.addEventListener("click", function (e) {
        e.preventDefault();
        focusTerm();
      });
      out.addEventListener("touchend", function (e) {
        e.preventDefault();
        focusTerm();
      });
    }

    var mon = $("monacoContainer");
    if (mon) {
      mon.addEventListener("mousedown", function () { blurTerm(); });
      mon.addEventListener("touchstart", function () { blurTerm(); }, { passive: true });
    }

    writeLog("Codespace · tap terminal to type · help\n");
    paintTerm();
  }

  
  window.acdTermApi = {
    insert: function (s) {
      cmdBuf = (cmdBuf || "") + String(s || "");
      var g = $("termGhostInput"); if (g) g.value = cmdBuf;
      try { focusTerm(); } catch (e) {}
      paintTerm();
    },
    setLine: function (s) {
      cmdBuf = String(s || "");
      var g = $("termGhostInput"); if (g) g.value = cmdBuf;
      try { focusTerm(); } catch (e) {}
      paintTerm();
    },
    enter: function () {
      var line = cmdBuf || ""; cmdBuf = "";
      var g = $("termGhostInput"); if (g) g.value = "";
      paintTerm(); return onCommand(line);
    },
    home: function () {
      var g = $("termGhostInput"); if (!g) return;
      try { g.setSelectionRange(0, 0); } catch (e) {}
      focusTerm();
    },
    end: function () {
      var g = $("termGhostInput"); if (!g) return;
      var n = (g.value || "").length;
      try { g.setSelectionRange(n, n); } catch (e) {}
      focusTerm();
    },
    getMods: function () { return { ctrl: !!window.__termCtrl, alt: !!window.__termAlt }; },
    setCtrl: function (v) { window.__termCtrl = !!v; },
    setAlt: function (v) { window.__termAlt = !!v; }
  };

  
  window.openCodePanel = showPanel;
  window.acdGetActiveRepo = function () { return repo || null; };
  window.acdGetRepoUid = function (name) {
    name = name || repo;
    if (window.acdUidFromName) return window.acdUidFromName(name || "");
    return getRepoUid(name) || "";
  };

  window.closeCodePanel = goHome;
  window.hideCodeScreen = goHome;
  window.acdSaveRepoUid = saveRepoUid;
  window.acdGetRepoUid = getRepoUid;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();



// ACCD-TERM-KEYBAR
(function () {
  function A() { return window.acdTermApi; }
  function sync() {
    var m = A() && A().getMods ? A().getMods() : {};
    document.querySelectorAll("#termKeyBar [data-term-key=ctrl]").forEach(function (b) {
      b.classList.toggle("is-on", !!m.ctrl);
    });
    document.querySelectorAll("#termKeyBar [data-term-key=alt]").forEach(function (b) {
      b.classList.toggle("is-on", !!m.alt);
    });
  }
  function go(ev) {
    var btn = ev.target && ev.target.closest && ev.target.closest("#termKeyBar .term-key");
    if (!btn) return;
    ev.preventDefault();
    var api = A();
    if (!api) { console.warn("open Codespace first"); return; }
    var k = btn.getAttribute("data-term-key");
    var c = btn.getAttribute("data-term-cmd");
    if (c === "cd") { api.insert("cd "); return; }
    if (c) { api.setLine(c); api.enter(); return; }
    if (k === "ctrl") { api.setCtrl(!api.getMods().ctrl); sync(); return; }
    if (k === "alt") { api.setAlt(!api.getMods().alt); sync(); return; }
    if (k === "home") { api.home(); return; }
    if (k === "end") { api.end(); return; }
    if (k === "tilde") { api.insert("\~"); return; }
    if (k === "slash") { api.insert("/"); return; }
    if (k === "enter") { api.enter(); return; }
  }
  function bind() {
    var bar = document.getElementById("termKeyBar");
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = "1";
    bar.addEventListener("click", go);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();

// ACCD-NETWORK-TERM
// ACCD-T2-NET
(function () {
  var NET = /^(git|pip|pip3|npm|npx|yarn|curl|wget)\b/i;
  if (typeof window === "undefined") return;

  /** Collapse \r progress spam into last segment per line (git/curl style). */
  function collapseProgress(text) {
    if (!text) return "";
    return String(text).split("\n").map(function (line) {
      if (line.indexOf("\r") === -1) return line;
      var parts = line.split("\r");
      return parts[parts.length - 1];
    }).join("\n");
  }

  /** Default shallow clone unless user already passed depth/mirror/file. */
  function normalizeNetLine(line, cmd, parts) {
    line = (line || "").trim();
    if ((cmd || "").toLowerCase() === "clone") {
      line = "git clone " + (parts || []).slice(1).join(" ");
    }
    var low = line.toLowerCase();
    if (/^git\s+clone\b/.test(low)) {
      if (!/\s--depth(\s|=)/.test(low) &&
          !/\s--mirror\b/.test(low) &&
          !/\s--bundle\b/.test(low) &&
          !/\s--file\b/.test(low)) {
        line = line.replace(/^git\s+clone\b/i, "git clone --depth 1");
      }
    }
    return line;
  }

  window.acdNetworkTermCommand = async function (cmd, parts, ctx) {
    var raw = (ctx && ctx.line) || (parts || []).join(" ");
    if (!NET.test(raw) && (cmd || "").toLowerCase() !== "clone") return false;

    var line = normalizeNetLine(raw, cmd, parts);
    if (/^git\s+clone\b/i.test(line) && !(ctx && ctx.repo)) {
      writeLog("clone: create/open a codespace repo first (Explorer) so files persist\n");
      return true;
    }
    var writeLog = (ctx && ctx.writeLog) || function () {};
    var errText = (ctx && ctx.errText) || String;
    var api = ctx && ctx.api;
    if (!api) { writeLog("no api\n"); return true; }

    writeLog("$ " + line + "  [net]\n");
    var hb = setInterval(function () {
      writeLog("[net] still working…\n");
    }, 15000);

    try {
      var data = await api("/sandbox/exec", "POST", {
        command: line,
        scope: (ctx && ctx.scope) || "user",
        repo: (ctx && ctx.repo) || null,
        network: true,
        timeout_s: 300,
        use_proxy_env: true
      });
      if (data.stdout) writeLog(collapseProgress(data.stdout).replace(/\n?$/, "\n"));
      if (data.stderr) writeLog(collapseProgress(data.stderr).replace(/\n?$/, "\n"));
      if (data.error) writeLog("ERROR: " + data.error + "\n");
      if (data.timed_out) writeLog("[timed out]\n");
      writeLog("[exit " + (data.exit_code != null ? data.exit_code : "?") +
               (data.duration_s != null ? (" · " + data.duration_s + "s") : "") + "]\n");
      if (ctx && typeof ctx.refreshTree === "function") {
        try { await ctx.refreshTree(); } catch (e) {}
      }
    } catch (e) {
      writeLog("exec: " + errText(e) + "\n");
    } finally {
      clearInterval(hb);
    }
    return true;
  };
})();




// ACCD-CODESPACE-INTERACTION — terminal focus and panel interaction only.
(function () {
  function wireInteraction() {
    var panel = document.getElementById("codePanel");
    if (!panel) return;

    panel.style.pointerEvents = "auto";
    panel.style.zIndex = "9999";

    var out = document.getElementById("codeOutput");
    if (out && out.dataset.acdFocusBound !== "1") {
      out.dataset.acdFocusBound = "1";
      out.addEventListener("click", function () {
        var input = document.getElementById("termGhostInput");
        if (input) {
          try { input.focus({ preventScroll: true }); }
          catch (e) { try { input.focus(); } catch (e2) {} }
        }
      });
    }

    var bar = document.getElementById("termKeyBar");
    if (bar) bar.style.pointerEvents = "auto";
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wireInteraction);
  } else {
    wireInteraction();
  }

  document.addEventListener("acd-codespace-open", wireInteraction);
})();
// ============================================================================
// ACCD-TERMUX-ACODE-GITHUB-UPGRADE
// Termux (pkg, POSIX, history), Acode (edit, tree), GitHub (gh) — GSP uid untouched
// ============================================================================
(function () {
  if (window.__accdTermuxAcodeGhUpgrade) return;
  window.__accdTermuxAcodeGhUpgrade = true;

  var cmdHistory = [];
  var histIdx = -1;
  try {
    cmdHistory = JSON.parse(sessionStorage.getItem("acd_term_history") || "[]");
    histIdx = cmdHistory.length;
  } catch (_) {}

  function pushHistory(line) {
    line = String(line || "").trim();
    if (!line) return;
    if (cmdHistory[cmdHistory.length - 1] !== line) {
      cmdHistory.push(line);
      if (cmdHistory.length > 100) cmdHistory = cmdHistory.slice(-100);
      try { sessionStorage.setItem("acd_term_history", JSON.stringify(cmdHistory)); } catch (_) {}
    }
    histIdx = cmdHistory.length;
  }

  function wireHistoryKeys() {
    var inp = document.getElementById("termGhostInput");
    if (!inp || inp.dataset.histBound === "1") return;
    inp.dataset.histBound = "1";
    inp.addEventListener("keydown", function (e) {
      if (e.key === "ArrowUp") {
        if (!cmdHistory.length) return;
        e.preventDefault();
        histIdx = Math.max(0, histIdx - 1);
        if (window.acdTermApi && window.acdTermApi.setLine) {
          window.acdTermApi.setLine(cmdHistory[histIdx] || "");
        }
      } else if (e.key === "ArrowDown") {
        if (!cmdHistory.length) return;
        e.preventDefault();
        histIdx = Math.min(cmdHistory.length, histIdx + 1);
        var val = histIdx < cmdHistory.length ? cmdHistory[histIdx] : "";
        if (window.acdTermApi && window.acdTermApi.setLine) {
          window.acdTermApi.setLine(val);
        }
      }
    });
  }
  setTimeout(wireHistoryKeys, 300);
  document.addEventListener("acd-codespace-open", wireHistoryKeys);

  var _prevGspCmd = window.acdGspTermCommand;
  window.acdGspTermCommand = async function (cmd, parts, ctx) {
    var rawLine = (parts || []).join(" ").trim();
    if (rawLine === "!!") {
      if (!cmdHistory.length) {
        ctx.writeLog("history empty\n");
        return true;
      }
      rawLine = cmdHistory[cmdHistory.length - 1];
      parts = rawLine.split(/\s+/);
      cmd = (parts[0] || "").toLowerCase();
      ctx.arg = parts.slice(1).join(" ");
    } else if (rawLine) {
      pushHistory(rawLine);
    }

    var writeLog = ctx.writeLog || function () {};
    var errText = ctx.errText || String;
    var api = ctx.api;
    var repo = ctx.repo;
    var scope = ctx.scope || "user";
    var arg = (ctx.arg || "").trim();

    function normPath(p) {
      return String(p || "").trim().replace(/^\/+/, "");
    }

    if (cmd === "history") {
      if (!cmdHistory.length) { writeLog("(no history)\n"); return true; }
      cmdHistory.forEach(function (h, i) {
        writeLog("  " + (i + 1) + "  " + h + "\n");
      });
      return true;
    }

    if (cmd === "pkg") {
      var subPkg = (parts[1] || "").toLowerCase();
      var pkgs = parts.slice(2).join(" ").trim();
      if (subPkg === "update" || subPkg === "upgrade") {
        writeLog("[termux-pkg] sandbox environment synced\n");
        return true;
      }
      if ((subPkg === "install" || subPkg === "i") && pkgs) {
        if (!repo) { writeLog("pkg: open/create a repo first\n"); return true; }
        var isNode = /^(node|nodejs|typescript|vite|react|eslint|prettier)\b/i.test(pkgs);
        var execCmd = isNode ? ("npm install " + pkgs) : ("pip install " + pkgs);
        writeLog("[termux-pkg] -> " + execCmd + "\n");
        if (typeof window.acdNetworkTermCommand === "function") {
          return await window.acdNetworkTermCommand(isNode ? "npm" : "pip", execCmd.split(/\s+/), {
            repo: repo, scope: scope, api: api, writeLog: writeLog, errText: errText, line: execCmd
          });
        }
      }
      writeLog("usage: pkg install <package> | pkg update\n");
      return true;
    }

    if (cmd === "head" || cmd === "tail" || cmd === "wc") {
      if (!repo || !arg) { writeLog("usage: " + cmd + " <file>\n"); return true; }
      try {
        var rd = await api("/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
          "&repo=" + encodeURIComponent(repo) + "&path=" + encodeURIComponent(normPath(arg)));
        var lines = String(rd.content || "").split("\n");
        if (cmd === "head") writeLog(lines.slice(0, 20).join("\n") + "\n");
        else if (cmd === "tail") writeLog(lines.slice(-20).join("\n") + "\n");
        else {
          var words = String(rd.content || "").trim().split(/\s+/).filter(Boolean).length;
          writeLog("  " + lines.length + " lines  " + words + " words  " +
            String(rd.content || "").length + " bytes  " + arg + "\n");
        }
      } catch (e) { writeLog(cmd + ": " + errText(e) + "\n"); }
      return true;
    }

    if (cmd === "rm" || cmd === "mv" || cmd === "cp") {
      if (!repo) { writeLog(cmd + ": open/create a repo first\n"); return true; }
      var a1 = normPath(parts[1] || "");
      var a2 = normPath(parts[2] || "");
      if (!a1 || ((cmd === "mv" || cmd === "cp") && !a2)) {
        writeLog("usage: " + (cmd === "rm" ? "rm <path>" : cmd + " <src> <dst>") + "\n");
        return true;
      }
      try {
        if (cmd === "cp" || cmd === "mv") {
          var srcData = await api("/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
            "&repo=" + encodeURIComponent(repo) + "&path=" + encodeURIComponent(a1));
          await api("/sandbox/fs/write", "POST", {
            scope: scope, repo: repo, path: a2, content: srcData.content || ""
          });
          if (cmd === "mv") {
            await api("/sandbox/exec", "POST", {
              scope: scope, repo: repo, command: "rm -rf " + JSON.stringify(a1), network: false
            });
          }
          writeLog(cmd + ": " + a1 + " -> " + a2 + "\n");
        } else {
          await api("/sandbox/exec", "POST", {
            scope: scope, repo: repo, command: "rm -rf " + JSON.stringify(a1), network: false
          });
          writeLog("removed " + a1 + "\n");
        }
        var sel = document.getElementById("codeRepoSelect");
        if (sel) sel.dispatchEvent(new Event("change"));
      } catch (e) { writeLog(cmd + ": " + errText(e) + "\n"); }
      return true;
    }

    if (cmd === "edit" || cmd === "open" || cmd === "code") {
      if (!repo || !arg) { writeLog("usage: edit <filepath>\n"); return true; }
      var fpath = normPath(arg);
      try {
        try {
          await api("/sandbox/fs/read?scope=" + encodeURIComponent(scope) +
            "&repo=" + encodeURIComponent(repo) + "&path=" + encodeURIComponent(fpath));
        } catch (_) {
          await api("/sandbox/fs/write", "POST", {
            scope: scope, repo: repo, path: fpath, content: ""
          });
        }
        var treeItem = document.querySelector('#codeFileTree [data-path="' + fpath.replace(/"/g, "") + '"]');
        if (treeItem) treeItem.click();
        else writeLog("[acode] created & ready: " + fpath + " (refresh Explorer to select)\n");
      } catch (e) { writeLog("edit: " + errText(e) + "\n"); }
      return true;
    }

    if (cmd === "tree") {
      if (!repo) { writeLog("tree: no active repo\n"); return true; }
      try {
        var res = await api("/sandbox/exec", "POST", {
          scope: scope, repo: repo,
          command: "find . -maxdepth 3 -not -path '*/.git*' | sort",
          network: false
        });
        writeLog((res.stdout || "(empty)") + "\n");
      } catch (e) { writeLog("tree: " + errText(e) + "\n"); }
      return true;
    }

    if (cmd === "gh") {
      var ghSub = (parts[1] || "help").toLowerCase();
      var ghArg = parts.slice(2).join(" ").trim();

      if (ghSub === "help" || ghSub === "--help") {
        writeLog(
          "gh (GitHub + GSP hybrid):\n" +
          "  gh repo list              list GSP repos\n" +
          "  gh repo create <name>     create GSP repo\n" +
          "  gh status                 git status\n" +
          "  gh sync [message]         save + commit/push + GSP push\n" +
          "  gh clone <url> [name]     shallow clone into GSP\n"
        );
        return true;
      }

      if (ghSub === "repo") {
        var action = (parts[2] || "").toLowerCase();
        var rName = (parts[3] || "").trim();
        if (action === "list" || action === "ls") {
          var rl = await api("/sandbox/repos?scope=" + encodeURIComponent(scope));
          var items = rl.repos || [];
          if (!items.length) { writeLog("(no repos)\n"); return true; }
          items.forEach(function (r) {
            writeLog("  " + r.name + (r.start_row != null ? "  [r" + r.start_row + "]" : "") + "\n");
          });
          return true;
        }
        if (action === "create" && rName) {
          var cr = await api("/sandbox/repos", "POST", { name: rName, scope: scope });
          if (cr.repo_uid && window.acdSaveRepoUid) window.acdSaveRepoUid(rName, cr.repo_uid);
          writeLog("[gh] created repo " + rName + " · start_row=" + (cr.start_row || "?") + "\n");
          var sel2 = document.getElementById("codeRepoSelect");
          if (sel2) {
            var opt = document.createElement("option");
            opt.value = rName;
            opt.textContent = rName;
            sel2.appendChild(opt);
            sel2.value = rName;
            sel2.dispatchEvent(new Event("change"));
          }
          return true;
        }
      }

      if (ghSub === "status") {
        if (!repo) { writeLog("gh status: no active repo\n"); return true; }
        var gs = await api("/sandbox/exec", "POST", {
          scope: scope, repo: repo,
          command: "git status -s 2>/dev/null || echo '(uninitialized git)'",
          network: false
        });
        writeLog("[gh] repo: " + repo + "\n" + (gs.stdout || "") + "\n");
        return true;
      }

      if (ghSub === "sync") {
        if (!repo) { writeLog("gh sync: no active repo\n"); return true; }
        var syncMsg = ghArg || "gh sync snapshot";
        var saveBtn = document.getElementById("btnSaveFile");
        if (saveBtn) saveBtn.click();
        var gitSync = await api("/sandbox/exec", "POST", {
          scope: scope, repo: repo,
          command: "git add -A && git commit -m " + JSON.stringify(syncMsg) +
            " 2>/dev/null || true; git push 2>/dev/null || true",
          network: true, timeout_s: 120
        });
        if (gitSync.stdout) writeLog(gitSync.stdout.replace(/\n?$/, "\n"));
        if (typeof _prevGspCmd === "function") {
          return await _prevGspCmd("push", ["push", syncMsg], {
            repo: repo, scope: scope, api: api, writeLog: writeLog, errText: errText, arg: syncMsg
          });
        }
        return true;
      }

      if (ghSub === "clone" && ghArg) {
        var cloneParts = ["clone"].concat(parts.slice(2));
        if (window.acdTermApi && window.acdTermApi.setLine) {
          window.acdTermApi.setLine(cloneParts.join(" "));
          return await window.acdTermApi.enter();
        }
      }
    }

    if (typeof _prevGspCmd === "function") {
      return await _prevGspCmd(cmd, parts, ctx);
    }
    return false;
  };
})();

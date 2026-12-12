/* ACCD-GRID-FACE-1331x64 */
/**
 * Accodite Docs — SheetS | DBase | CollabSheet | Presentations
 * Home strip ≠ room strip. Codespace never inherits docs chrome.
 * DBase: collapsible path sidebar + full-bleed grid + name/desc + lookup.
 */
(function () {
  // ACCD-GRID-FACE-1331x64 — single face for DBase/SheetS/Collab/Pres
  var ACCD_GRID_C = 1331, ACCD_GRID_R = 64;

  "use strict";

  var KIND_THEME = {
    sheets: {
      bar: "linear-gradient(105deg, #6b7280 0%, #9ca3af 35%, #bae6fd 70%, #7dd3fc 100%)",
      accent: "#38bdf8",
      side: "linear-gradient(180deg, #374151 0%, #1f2937 55%, #0c4a6e 100%)",
      cell: "linear-gradient(180deg, #4b5563 0%, #64748b 100%)",
    },
    dbase: {
      bar: "linear-gradient(105deg, #4b5563 0%, #6b7280 30%, #e0f2fe 65%, #7dd3fc 100%)",
      accent: "#0ea5e9",
      side: "linear-gradient(180deg, #1f2937 0%, #334155 50%, #0369a1 100%)",
      cell: "linear-gradient(180deg, #475569 0%, #38bdf8 100%)",
    },
    collabsheet: {
      bar: "linear-gradient(105deg, #94a3b8 0%, #cbd5e1 40%, #bae6fd 75%, #38bdf8 100%)",
      accent: "#0284c7",
      side: "linear-gradient(180deg, #64748b 0%, #475569 45%, #0ea5e9 100%)",
      cell: "linear-gradient(180deg, #94a3b8 0%, #7dd3fc 100%)",
    },
    presentations: {
      bar: "linear-gradient(105deg, #64748b 0%, #94a3b8 40%, #e0f2fe 100%)",
      accent: "#38bdf8",
      side: "linear-gradient(180deg, #334155 0%, #1e293b 100%)",
      cell: "linear-gradient(180deg, #475569 0%, #94a3b8 100%)",
    },
  };

  var KINDS = {
    sheets: { label: "SheetS", icon: "fa-table-cells", api: "sheet", blurb: "1331×64 GSP sheet" },
    dbase: { label: "DBase", icon: "fa-database", api: "xlsx", blurb: "Singular 1331×64 face · place records + files · lookup" },
    collabsheet: { label: "CollabSheet", icon: "fa-people-arrows", api: "workspace", blurb: "Edit SheetS faces under room access — no new faces here" },
    presentations: { label: "Presentations", icon: "fa-display", api: "pptx", blurb: "Slide faces" },
  };

  var GRADIENTS = (function () {
    var pairs = [
      ["#0f172a", "#1e3a5f"], ["#1a0533", "#4c1d95"], ["#0c4a6e", "#06b6d4"], ["#14532d", "#22c55e"],
      ["#7c2d12", "#f97316"], ["#4a044e", "#e879f9"], ["#1e1b4b", "#6366f1"], ["#450a0a", "#ef4444"],
      ["#083344", "#14b8a6"], ["#422006", "#eab308"], ["#0f766e", "#99f6e4"], ["#3b0764", "#c084fc"],
      ["#111827", "#374151"], ["#1e3a8a", "#93c5fd"], ["#064e3b", "#6ee7b7"], ["#701a75", "#f0abfc"],
      ["#7f1d1d", "#fca5a5"], ["#713f12", "#fde68a"], ["#164e63", "#67e8f9"], ["#312e81", "#a5b4fc"],
    ];
    return pairs.map(function (p, i) {
      return { id: "g" + String(i).padStart(2, "0"), css: "linear-gradient(135deg," + p[0] + "," + p[1] + ")" };
    });
  })();

  var state = {
    kind: "dbase",
    parentType: "repo",
    parentId: "",
    parentRepo: "",
    docName: "",
    docUid: "",
    data: null,
    nRows: 64,
    nCols: 1331,
    gsp: { C: 1331, R: 64 },
    slideIndex: 0,
    selected: null,
    sideOpen: true,
    lookup: "",
    pendingMedia: null,
  };

  function token() {
    try {
      return localStorage.getItem("coMpaNeoN_token") || localStorage.getItem("token") || "";
    } catch (e) {
      return "";
    }
  }

  async function api(path, method, body) {
    var h = { "Content-Type": "application/json" };
    var tok = token();
    if (tok) h.Authorization = "Bearer " + tok;
    var opt = { method: method || "GET", headers: h };
    if (body != null && method && method !== "GET") opt.body = JSON.stringify(body);
    var res = await fetch(path, opt);
    var text = await res.text();
    var data;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
    if (!res.ok) throw new Error((data && (data.detail || data.error || data.message)) || text || ("HTTP " + res.status));
    return data;
  }

  async function apiUpload(path, formData) {
    var h = {};
    var tok = token();
    if (tok) h.Authorization = "Bearer " + tok;
    // do NOT set Content-Type — browser sets multipart boundary
    var res = await fetch(path, { method: "POST", headers: h, body: formData });
    var text = await res.text();
    var data;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
    if (!res.ok) throw new Error((data && (data.detail || data.error || data.message)) || text || ("HTTP " + res.status));
    return data;
  }

  function apiKind(k) {
    return (KINDS[k] || KINDS.sheets).api;
  }

  function resolveParent() {
    var roomId = window.currentRoomId || null;
    var inRoom = !!roomId && document.body.classList.contains("workspace-active") && !document.body.classList.contains("codespace-active");
    var u = window.currentUser || {};
    var orgs = Array.isArray(u.orgs) ? u.orgs : [];
    var orgId = (typeof activeOrgId !== "undefined" && activeOrgId) || (orgs[0] && (orgs[0].org_id || orgs[0].id)) || "";
    if (inRoom) return { parentType: "room", parentId: String(roomId), parentRepo: "", orgId: orgId ? String(orgId) : "" };
    if (orgId) return { parentType: "org", parentId: String(orgId), parentRepo: "", orgId: String(orgId) };
    var repo = "";
    try { if (window.acdTermApi && window.acdTermApi.getRepo) repo = window.acdTermApi.getRepo() || ""; } catch (e) {}
    if (repo) return { parentType: "repo", parentId: repo, parentRepo: repo, orgId: "" };
    return { parentType: "repo", parentId: "HomeDocs", parentRepo: "HomeDocs", orgId: "" };
  }

  function ensureCss() {
    if (document.getElementById("acdDocsCss")) return;
    var s = document.createElement("style");
    s.id = "acdDocsCss";
    s.textContent =
      "body.home-active #homeDocsStrip{display:flex!important}" +
      "body:not(.home-active) #homeDocsStrip{display:none!important}" +
      "body.workspace-active:not(.codespace-active) #roomDocsStrip{display:flex!important}" +
      "body:not(.workspace-active) #roomDocsStrip,body.codespace-active #roomDocsStrip{display:none!important}" +
      "body.codespace-active #gspDocsPanel{display:none!important}" +
      "#homeDocsStrip,#roomDocsStrip{flex-wrap:wrap;gap:6px;align-items:center}" +
      "#homebtnSheetS,.homebtnSheetS,button#homebtnSheetS{background:linear-gradient(105deg,#6b7280 0%,#bae6fd 100%)!important;border:none;color:#0f172a}" +
      "#homebtnDBase,button#homebtnDBase{background:linear-gradient(105deg,#4b5563 0%,#7dd3fc 100%)!important;border:none;color:#0f172a}" +
      "#homebtnCollabSheet,button#homebtnCollabSheet{background:linear-gradient(105deg,#94a3b8 0%,#38bdf8 100%)!important;border:none;color:#0f172a}" +
      "#gspDocsPanel{font-family:Inter,system-ui,sans-serif!important;display:none;position:fixed;inset:0;z-index:11000;background:#020617;color:#e2e8f0;flex-direction:column;overflow:hidden}" +
      "#gspDocsPanel.acd-open{display:flex!important}" +
      ".acd-bs-row{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:6px;align-items:center;padding:6px 10px;border-bottom:1px solid #1e293b;background:#0f172a;flex:0 0 auto}" +
      ".acd-c-12{grid-column:span 12}.acd-c-6{grid-column:span 6}" +
      "@media(min-width:640px){.acd-sm-5{grid-column:span 5}.acd-sm-4{grid-column:span 4}.acd-sm-3{grid-column:span 3}}" +
      "@media(min-width:960px){.acd-md-6{grid-column:span 6}.acd-md-3{grid-column:span 3}}" +
      ".acd-top-bar{display:flex;align-items:center;gap:6px;padding:6px 10px;background:#0f172a;border-bottom:1px solid #1e293b;min-height:44px;flex:0 0 auto}" +
      ".acd-kind-strip{display:flex;gap:4px;padding:5px 10px;background:#0b1220;border-bottom:1px solid #1e293b;overflow-x:auto;scrollbar-width:none;flex:0 0 auto}" +
      ".acd-kind-strip::-webkit-scrollbar{display:none}" +
      ".acd-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;border-radius:8px;padding:5px 9px;min-height:32px;font-size:12px;font-weight:600;white-space:nowrap;cursor:pointer;line-height:1.1}" +
      ".acd-btn:hover{border-color:#22d3ee}" +
      ".acd-btn.primary{background:#0e7490;border-color:#06b6d4;color:#f8fafc}" +
      ".acd-btn.active{border-color:#e0f2fe;box-shadow:0 0 0 1px var(--acd-accent,#38bdf8)}" +
      ".acd-inp{width:100%;box-sizing:border-box;padding:6px 9px;min-height:32px;border-radius:8px;border:1px solid #334155;background:#0b1220;color:#fff;font-size:12.5px}" +
      ".acd-inp:focus{outline:none;border-color:#38bdf8}" +
      ".acd-drawer{display:none;flex-wrap:wrap;gap:6px;padding:6px 10px;background:#090e1a;border-bottom:1px solid #1e293b;align-items:center;flex:0 0 auto}" +
      ".acd-drawer.open{display:flex}" +
      ".acd-body{display:flex;flex:1 1 auto;min-height:0;position:relative;overflow:hidden}" +
      ".acd-side{position:absolute;left:0;top:0;bottom:0;z-index:30;width:250px;max-width:82vw;background:#0b1220;border-right:1px solid #1e293b;overflow-y:auto;box-shadow:8px 0 24px #0008;transform:translateX(0);transition:transform .18s ease}" +
      ".acd-side.collapsed{transform:translateX(-105%);pointer-events:none;box-shadow:none}" +
      ".acd-side-inner{padding:10px}" +
      ".acd-main{flex:1 1 auto;width:100%;min-width:0;display:flex;flex-direction:column;min-height:0;overflow:hidden;background:#020617}" +
      ".acd-mid-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;border-bottom:1px solid #1e293b;background:#0b1220;flex:0 0 auto}" +
      ".acd-lookup-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 10px;border-bottom:1px solid #1e293b;background:#070d19;flex:0 0 auto}" +
      ".acd-grid-wrap{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 8px;-webkit-overflow-scrolling:touch}" +
      ".acd-sheet-table{border-collapse:collapse;width:max-content;min-width:100%;font-size:12px}" +
      ".acd-sheet-table th{background:#1e293b;color:#94a3b8;padding:4px 7px;border:1px solid #334155;position:sticky;top:0;z-index:2;font-size:11px;font-weight:600}" +
      ".acd-sheet-table tbody th{position:sticky;left:0;z-index:1;background:#162032;min-width:34px;text-align:center}" +
      ".acd-sheet-table td{min-width:78px;max-width:160px;height:30px;border:1px solid #293548;padding:4px 6px;color:#f8fafc;cursor:pointer;background:var(--acd-cell-grad,#1e293b);vertical-align:middle;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".acd-sheet-table td:hover{background:#273549}" +
      ".acd-sheet-table td.on{outline:2px solid #22d3ee;outline-offset:-2px}" +
      ".acd-sheet-table td.hit{background:#14532d99}" +
      ".acd-sheet-table td.placed{outline:1.5px solid #38bdf8;outline-offset:-2px}" +
      ".acd-meta{font-size:10px;color:#93c5fd;display:block;line-height:1.15}" +
      ".acd-doc-item{display:block;width:100%;text-align:left;margin:0 0 6px;padding:8px 10px;border-radius:10px;border:1px solid #1e293b;background:#111827;color:#e2e8f0;cursor:pointer;font-size:12px}" +
      ".acd-doc-item:hover,.acd-doc-item.on{border-color:#22d3ee}" +
      ".acd-face{min-height:280px;border-radius:14px;padding:20px;color:#fff;margin:10px}" +
      ".acd-side-backdrop{display:none;position:absolute;inset:0;z-index:25;background:#0006}.acd-side-backdrop.on{display:block}" +
      ".acd-empty{text-align:center;padding:36px 16px;color:#94a3b8}";
    document.head.appendChild(s);
  }

  function ensurePanel() {
    ensureCss();
    var p = document.getElementById("gspDocsPanel");
    if (p) return p;
    p = document.createElement("div");
    p.id = "gspDocsPanel";
    p.innerHTML =
      '<div class="acd-top-bar">' +
      '<button type="button" class="acd-btn" id="gspDocBack" title="Back">←</button>' +
      '<button type="button" class="acd-btn" id="gspSideToggle" title="Paths">☰</button>' +
      '<strong id="gspDocTitle" style="font-size:14px">DBase</strong>' +
      '<span id="gspDocScope" style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>' +
      '<span style="flex:1"></span>' +
      '<span id="gspSheetSwitch" style="display:flex;gap:4px;align-items:center;overflow-x:auto"></span>' +
      '<button type="button" class="acd-btn" id="gspToggleInsert" aria-expanded="false">+ Insert</button>' +
      '</div>' +
      '<div class="acd-kind-strip" id="gspKindBar"></div>' +
      '<div class="acd-drawer" id="gspMediaBar">' +
      '<button type="button" class="acd-btn" id="gspPickImage">Image</button>' +
      '<button type="button" class="acd-btn" id="gspPickVoice">Voice</button>' +
      '<button type="button" class="acd-btn" id="gspPickDoc">Doc</button>' +
      '<button type="button" class="acd-btn" id="gspPickVideo">Video</button>' +
      '<button type="button" class="acd-btn primary" id="gspImportOffice">Excel / CSV</button>' +
      '<button type="button" class="acd-btn" id="gspImportUrl">URL</button>' +
      '<input type="file" id="gspFileInput" style="display:none" />' +
      '<span id="gspMediaChip" style="color:#7dd3fc;font-size:11px;width:100%"></span>' +
      '</div>' +
      '<div class="acd-bs-row" id="gspEntryBar">' +
      '<div class="acd-c-6 acd-sm-4 acd-md-3"><input class="acd-inp" id="gspDocNameInput" placeholder="Object name (A-Z...)" maxlength="64" /></div>' +
      '<div class="acd-c-6 acd-sm-5 acd-md-6"><input class="acd-inp" id="gspDocDescInput" placeholder="Description / notes" maxlength="240" /></div>' +
      '<div class="acd-c-12 acd-sm-3 acd-md-3" style="display:flex;gap:6px">' +
      '<button type="button" class="acd-btn primary" id="gspDocCreate" style="flex:1">Place</button>' +
      '<button type="button" class="acd-btn" id="gspNewSheet" title="New SheetS face">+ Sheet</button>' +
      '</div></div>' +
      '<div class="acd-body">' +
      '<div class="acd-side-backdrop" id="gspSideBackdrop"></div>' +
      '<aside class="acd-side collapsed" id="gspSide"><div class="acd-side-inner" id="gspDocList"></div></aside>' +
      '<main class="acd-main" id="gspDocStage"></main>' +
      '</div>';
    document.body.appendChild(p);
    var _ti = document.getElementById("gspToggleInsert");
    if (_ti) _ti.onclick = function () {
      var dr = document.getElementById("gspMediaBar");
      if (!dr) return;
      var on = dr.classList.toggle("open");
      _ti.setAttribute("aria-expanded", on ? "true" : "false");
    };

    document.getElementById("gspDocBack").onclick = function () {
      closeDocs();
    };
    document.getElementById("gspSideToggle").onclick = function () {
      state.sideOpen = !state.sideOpen;
      var side = document.getElementById("gspSide");
      var bd = document.getElementById("gspSideBackdrop");
      if (side) side.classList.toggle("collapsed", !state.sideOpen);
      if (bd) bd.classList.toggle("on", !!state.sideOpen);
    };
    var _bd = document.getElementById("gspSideBackdrop");
    if (_bd && !_bd.dataset.bound) {
      _bd.dataset.bound = "1";
      _bd.onclick = function () {
        state.sideOpen = false;
        var side = document.getElementById("gspSide");
        if (side) side.classList.add("collapsed");
        _bd.classList.remove("on");
      };
    }
    document.getElementById("gspDocCreate").onclick = function () {
      createDoc();
    };

    try { accdBindNewSheetButton(); } catch (e) { console.warn("new sheet bind", e); }


    function setPendingMedia(file, mediaType) {
      if (!file) return;
      // Keep real File for multipart upload — not only bytecode/b64
      state.pendingMedia = {
        media_type: mediaType,
        filename: file.name || "file",
        mime: file.type || "",
        size: file.size || 0,
        payload_b64: "",
        payload_ref: "",
        _file: file,
        preview_url: "",
      };
      var chip = document.getElementById("gspMediaChip");
      if (chip) {
        chip.textContent = mediaType + ": " + (file.name || "") + " (" + Math.round((file.size || 0) / 1024) + " KB) — Place to store file + GSP cell";
      }
      // Optional small preview for images only
      if (mediaType === "image" && file.size < 400000) {
        var reader = new FileReader();
        reader.onload = function () {
          var dataUrl = String(reader.result || "");
          if (state.pendingMedia) {
            state.pendingMedia.preview_url = dataUrl;
            state.pendingMedia.payload_b64 = dataUrl.indexOf(",") >= 0 ? dataUrl.split(",")[1] : "";
          }
        };
        reader.readAsDataURL(file);
      }
    }
    var fin = document.getElementById("gspFileInput");
    function pick(accept, mediaType) {
      if (!fin) return;
      fin.accept = accept;
      fin.onchange = function () {
        var f = fin.files && fin.files[0];
        setPendingMedia(f, mediaType);
        fin.value = "";
      };
      fin.click();
    }
    var bi = document.getElementById("gspPickImage");
    if (bi) bi.onclick = function () { pick("image/*", "image"); };
    var bv = document.getElementById("gspPickVoice");
    if (bv) bv.onclick = function () { pick("audio/*", "voice"); };
    var bd = document.getElementById("gspPickDoc");
    if (bd) bd.onclick = function () { pick(".pdf,.doc,.docx,.txt,.md,application/pdf,text/*", "doc"); };
    var bvid = document.getElementById("gspPickVideo");
    if (bvid) bvid.onclick = function () { pick("video/*", "video"); };

    var bo = document.getElementById("gspImportOffice");
    if (bo) bo.onclick = function () {
      if (!fin) return;
      fin.accept = ".xlsx,.xlsm,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";
      fin.onchange = function () {
        var f = fin.files && fin.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = async function () {
          var dataUrl = String(reader.result || "");
          var b64 = dataUrl.indexOf(",") >= 0 ? dataUrl.split(",")[1] : "";
          var name = (document.getElementById("gspDocNameInput").value || "").trim();
          if (!name) {
            name = (f.name || "Import").replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]/g, "");
            if (!/^[A-Za-z]/.test(name)) name = "S" + name;
            var ni = document.getElementById("gspDocNameInput");
            if (ni) ni.value = name.slice(0, 62);
          }
          var desc = (document.getElementById("gspDocDescInput") && document.getElementById("gspDocDescInput").value) || "";
          try {
            var res = await api("/sandbox/docs/import_office", "POST", {
              doc_name: name,
              description: desc,
              filename: f.name,
              payload_b64: b64,
              kind: state.kind === "dbase" ? "dbase" : "sheets",
              parent_type: state.parentType === "room" ? "room" : (state.parentType === "org" ? "org" : "repo"),
        org_id: state.orgId || null,
              parent_id: state.parentId,
              parent_repo: state.parentRepo || state.parentId,
            });
            alert("Imported " + ((res.parsed && res.parsed.format) || "") + " · cells " + ((res.parsed && res.parsed.cell_count) || 0));
            state.docName = name;
            await refreshList();
            renderStage();
          } catch (e) {
            alert("Import failed: " + (e.message || e));
          }
        };
        reader.readAsDataURL(f);
        fin.value = "";
      };
      fin.click();
    };
    var bu = document.getElementById("gspImportUrl");
    if (bu) bu.onclick = async function () {
      var url = prompt("Spreadsheet URL (http/https .xlsx or .csv)");
      if (!url) return;
      var name = (document.getElementById("gspDocNameInput").value || "").trim() || "ImportedSheet";
      var ni = document.getElementById("gspDocNameInput");
      if (ni && !ni.value) ni.value = name;
      var desc = (document.getElementById("gspDocDescInput") && document.getElementById("gspDocDescInput").value) || "";
      try {
        var res = await api("/sandbox/docs/import_office", "POST", {
          doc_name: name,
          description: desc,
          url: url,
          filename: url.split("/").pop() || "download.csv",
          kind: state.kind === "dbase" ? "dbase" : "sheets",
          parent_type: state.parentType === "room" ? "room" : "repo",
          parent_id: state.parentId,
          parent_repo: state.parentRepo || state.parentId,
        });
        alert("Imported from URL · cells " + ((res.parsed && res.parsed.cell_count) || 0));
        await refreshList();
      } catch (e) {
        alert("URL import failed: " + (e.message || e));
      }
    };



    var bar = document.getElementById("gspKindBar");
    Object.keys(KINDS).forEach(function (k) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "acd-btn";
      b.dataset.kind = k;
      b.innerHTML = '<i class="fa-solid ' + KINDS[k].icon + '"></i> ' + KINDS[k].label;
      b.onclick = function () {
        openKind(k);
      };
      bar.appendChild(b);
    });
    return p;
  }

  function closeDocs() {
    var p = document.getElementById("gspDocsPanel");
    if (p) {
      p.classList.remove("acd-open");
      p.style.display = "none";
    }
  }


  function applyKindTheme(kind) {
    var th = KIND_THEME[kind] || KIND_THEME.dbase;
    var panel = document.getElementById("gspDocsPanel");
    if (!panel) return;
    panel.setAttribute("data-kind", kind);
    var top = panel.querySelector(".acd-top");
    var bar = document.getElementById("gspKindBar");
    var side = document.getElementById("gspSide");
    if (top) top.style.background = th.bar;
    if (bar) bar.style.background = th.bar;
    if (side) side.style.background = th.side;
    panel.style.setProperty("--acd-accent", th.accent);
    panel.style.setProperty("--acd-cell-grad", th.cell);
    document.querySelectorAll("#gspKindBar .acd-btn").forEach(function (b) {
      var on = b.dataset.kind === kind;
      b.classList.toggle("active", on);
      if (on) {
        b.style.background = th.accent;
        b.style.borderColor = "#e0f2fe";
        b.style.color = "#0f172a";
      } else {
        b.style.background = "rgba(15,23,42,0.45)";
        b.style.borderColor = "rgba(226,232,240,0.35)";
        b.style.color = "#f8fafc";
      }
    });
  }

  
  function accdApplySectorAuthority() {
    // ACCD-ABC-AUTHORITY-UI
    var ns = document.getElementById("gspNewSheet");
    if (ns) {
      var show = state.kind === "sheets";
      ns.style.display = show ? "" : "none";
      ns.title = show ? "New SheetS face (1331×64)" : "Sheet faces only in SheetS";
    }
  }

  
  function accdNewSheetAuthorityClick() {
    // ACCD-ABC-AUTHORITY: SheetS only creates faces
    if (state.kind === "dbase") {
      alert("DBase is singular — one 1331×64 face. Use Place for records. Extra faces live in SheetS.");
      return;
    }
    if (state.kind === "collabsheet") {
      alert("CollabSheet opens sheets from SheetS. Create the sheet in SheetS first.");
      return;
    }
    if (state.kind !== "sheets") {
      alert("New sheet faces only in SheetS");
      return;
    }
    var name = prompt("Unique sheet name (letter start)");
    if (!name) return;
    name = String(name).trim();
    if (!/^[A-Za-z]/.test(name)) { alert("Sheet name must start with a letter"); return; }
    state.data = state.data || { sheets: {}, active_sheet: "Sheet1" };
    state.data.sheets = state.data.sheets || {};
    if (state.data.sheets[name]) { alert("Sheet already exists"); return; }
    state.nRows = 64;
    state.nCols = 1331;
    state.data.sheets[name] = { cells: {}, n_rows: 64, n_cols: 1331, face: "gsp" };
    state.data.active_sheet = name;
    state.sheetName = name;
    try { paintSheetTabs(); } catch (e) {}
    try { renderSheet(); } catch (e) {}
  }
  function accdBindNewSheetButton() {
    var ns = document.getElementById("gspNewSheet");
    if (!ns) return;
    ns.onclick = accdNewSheetAuthorityClick;
    ns.style.display = state.kind === "sheets" ? "" : "none";
    ns.title = state.kind === "sheets" ? "New SheetS face (1331×64)" : "Sheet faces only in SheetS";
  }

  function openKind(kind) {
    if (document.body.classList.contains("codespace-active")) {
      // never under codespace
      document.body.classList.remove("codespace-active");
      var cp = document.getElementById("codePanel");
      if (cp) cp.style.setProperty("display", "none", "important");
    }
    if (kind === "sheet" || kind === "xlsx" || kind === "workspace" || kind === "pptx" || kind === "excel") {
      kind = { sheet: "sheets", xlsx: "dbase", excel: "dbase", workspace: "collabsheet", pptx: "presentations" }[kind] || kind;
    }
    if (!KINDS[kind]) kind = "dbase";
    state.kind = kind;
    var par = resolveParent();
    state.parentType = par.parentType;
    state.parentId = par.parentId;
    state.parentRepo = par.parentRepo || par.parentId;
    state.orgId = par.orgId || "";
    if (kind === "sheets" || kind === "collabsheet") {
      state.nRows = 64;
      state.nCols = 1331;
    } else if (kind === "dbase") {
      state.nRows = state.gsp.R || 64;
      state.nCols = 1331;
    }
    var panel = ensurePanel();
    panel.classList.add("acd-open");
    panel.style.display = "flex";
    document.getElementById("gspDocTitle").textContent = KINDS[kind].label;
    applyKindTheme(kind);
    try { accdApplySectorAuthority(); } catch (e) {}
    document.getElementById("gspDocScope").textContent =
      (state.parentType === "room" ? "Room" : "Home") + " · " + String(state.parentId).slice(0, 24);
    document.querySelectorAll("#gspKindBar .acd-btn").forEach(function (b) {
      b.classList.toggle("active", b.dataset.kind === kind);
    });
    var side = document.getElementById("gspSide");
    if (side) side.classList.toggle("collapsed", !state.sideOpen);
    state.docName = "";
    state.data = null;
    state.selected = null;
    paintEmpty();
    refreshList();
  }

  function paintEmpty() {
    // Always show a working grid shell — never a dead welcome-only stage
    try {
      if (!state.data) {
        state.data = {
          cells: {},
          sheets: { Sheet1: { cells: {} } },
          active_sheet: "Sheet1",
          n_rows: state.nRows || 64,
          n_cols: state.nCols || 1331,
          slides: state.kind === "presentations" ? [{ id: "s0", title: "", body: "", gradient: "g00" }] : undefined,
        };
      }
      renderSheet();
    } catch (e) {
      console.warn("paintEmpty grid", e);
      var stage = document.getElementById("gspDocStage");
      if (!stage) return;
      var k = KINDS[state.kind] || { label: "Grid", icon: "fa-table", blurb: "" };
      stage.innerHTML =
        '<div class="acd-empty"><h2 style="color:#e2e8f0">' + k.label +
        "</h2><p>" + (k.blurb || "") + "</p><p>Grid ready — enter an object name to place.</p></div>";
    }
  }

  function readNameDesc() {
    var topName = document.getElementById("gspDocNameInput");
    var topDesc = document.getElementById("gspDocDescInput");
    var objName = document.getElementById("objName");
    var objDesc = document.getElementById("objDesc");
    var name = ((objName && objName.value) || (topName && topName.value) || "").trim();
    var desc = ((objDesc && objDesc.value) || (topDesc && topDesc.value) || "").trim();
    return { name: name, desc: desc };
  }

  async function uploadPendingMedia(objectName, description) {
    var pm = state.pendingMedia;
    if (!pm || !pm._file) {
      // only b64 pending
      return pm || null;
    }
    var fd = new FormData();
    fd.append("ns", ({ dbase: "dbase", sheets: "sheets", collabsheet: "collabsheet", presentations: "presentations" }[state.kind] || "dbase"));
    fd.append("object_name", objectName);
    fd.append("description", description || "");
    if (state.parentType === "room" && state.parentId) fd.append("workspace_id", state.parentId);
    if (typeof activeOrgId !== "undefined" && activeOrgId) fd.append("org_id", activeOrgId);
    fd.append("file", pm._file, pm.filename || "upload.bin");
    try {
      var up = await apiUpload("/grid/ns/upload", fd);
      pm.payload_ref = (up && (up.payload_ref || (up.result && up.result.payload_ref))) || pm.payload_ref || "";
      pm.payload_b64 = ""; // stored as real blob on server
      pm.uploaded = true;
      var chip = document.getElementById("gspMediaChip");
      if (chip) chip.textContent = (pm.media_type || "file") + " stored · " + (pm.filename || "") + (pm.payload_ref ? " · ref ok" : "");
      return pm;
    } catch (e) {
      console.warn("upload media", e);
      // fallback small b64 if present
      return pm;
    }
  }


  async function serverLookup(name) {
    name = String(name || "").trim();
    if (!name) return null;
    var kindApi = (KINDS[state.kind] || {}).api || "xlsx";
    var q =
      "/sandbox/docs/lookup?name=" + encodeURIComponent(name) +
      "&kind=" + encodeURIComponent(kindApi) +
      "&parent_type=" + encodeURIComponent(state.parentType || "repo") +
      "&parent_id=" + encodeURIComponent(state.parentId || state.parentRepo || "HomeDocs") +
      "&parent_repo=" + encodeURIComponent(state.parentRepo || "HomeDocs");
    if (state.orgId) q += "&org_id=" + encodeURIComponent(state.orgId);
    try {
      return await api(q);
    } catch (e) {
      console.warn("lookup", e);
      return null;
    }
  }

  async /* ACCD-ABC-PLACE: name+desc+pendingMedia → upload + grid place */
  async function createDoc() {
    var nd = readNameDesc();
    var name = nd.name;
    var desc = nd.desc;
    if (!name) {
      alert("Enter an object name (must start with a letter).");
      return;
    }
    if (!/^[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF]/.test(name[0])) {
      alert("Name must start with a letter. GSP start_row/col are computed from this name.");
      return;
    }
    // keep ascii-safe for sandbox resource names when possible
    var safeName = name;
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(name)) {
      // allow unicode for display but API may require latin — strip for path
      safeName = name.replace(/[^\w\-]/g, "_");
      if (!/^[A-Za-z]/.test(safeName)) safeName = "Obj_" + safeName;
      safeName = safeName.slice(0, 63);
    }
    var par = resolveParent();
    state.parentType = par.parentType;
    state.parentId = par.parentId;
    state.parentRepo = par.parentRepo || par.parentId;
    if (typeof currentRoomId !== "undefined" && currentRoomId) {
      state.parentType = "room";
      state.parentId = currentRoomId;
    }
    try {
      var res = await api("/sandbox/docs", "POST", {
        scope: "user",
        parent_type: state.parentType === "room" ? "room" : "repo",
        parent_repo: state.parentRepo || state.parentId || "HomeDocs",
        parent_id: state.parentId || "HomeDocs",
        doc_name: safeName,
        kind: apiKind(state.kind),
        n_rows: state.kind === "dbase" ? (state.nRows || 64) : 64,
        n_cols: state.nCols || 1331,
        description: desc,
        sheet_name: (state.data && state.data.active_sheet) || state.sheetName || "Sheet1",
      });
      state.docName = safeName;
      state.docUid = res.doc_uid || res.uid || "";
      var placeMeta = res.placement || res.gsp || res || {};
      state.placement = {
        start_row: placeMeta.start_row || res.start_row || null,
        start_col: placeMeta.start_col != null ? placeMeta.start_col : (placeMeta.c != null ? placeMeta.c : res.start_col),
        target_cell: placeMeta.target_cell || res.target_cell || null,
        doc_uid: state.docUid,
        owner_uid: res.owner_uid || placeMeta.owner_uid || null,
        L: placeMeta.L || res.L,
        S: placeMeta.S || res.S,
        c: placeMeta.c != null ? placeMeta.c : placeMeta.start_col,
        C: placeMeta.C || res.C,
        lang: placeMeta.lang || res.lang,
      };
      var sr = state.placement.start_row || 1;
      var sc = state.placement.start_col != null ? state.placement.start_col : 0;
      var cellKey = sr + ":" + sc;
      var seed = {
        value: name,
        meta: desc || ("placed " + cellKey),
        row: sr,
        col: sc,
        placed: true,
        doc_uid: state.docUid,
        payload_ref: "",
        media_type: "",
        filename: "",
      };

      // Upload real media file if pending
      if (state.pendingMedia) {
        var media = await uploadPendingMedia(safeName, desc);
        if (media) {
          seed.payload_ref = media.payload_ref || "";
          seed.media_type = media.media_type || "";
          seed.filename = media.filename || "";
          seed.mime = media.mime || "";
          if (media.payload_b64 && !seed.payload_ref) seed.preview_b64 = media.payload_b64.slice(0, 64);
        }
      }

      if (state.kind === "presentations") {
        state.data = { slides: [{ id: "s0", title: name, body: desc || "", gradient: "g00" }] };
      } else if (state.kind === "dbase") {
        state.data = {
          sheets: { Sheet1: { cells: {} } },
          active_sheet: "Sheet1",
          object_name: name,
          object_desc: desc,
          cells: {},
          n_rows: state.nRows || 64,
          n_cols: state.nCols || 1331,
        };
        state.data.sheets.Sheet1.cells[cellKey] = seed;
        state.data.cells[cellKey] = seed;
      } else {
        state.data = {
          cells: {},
          object_name: name,
          object_desc: desc,
          n_rows: 64,
          n_cols: 1331,
        };
        state.data.cells[cellKey] = seed;
      }

      // MemoryGrid ns stamp (best-effort)
      try {
        var nsMap = { dbase: "dbase", sheets: "sheets", collabsheet: "collabsheet", presentations: "presentations" };
        if (typeof window.accdPlaceNs === "function") {
          await window.accdPlaceNs(nsMap[state.kind] || "dbase", safeName, desc, desc || name, {
            media_type: (state.pendingMedia && state.pendingMedia.media_type) || "",
            filename: (state.pendingMedia && state.pendingMedia.filename) || "",
            mime: (state.pendingMedia && state.pendingMedia.mime) || "",
            payload_ref: seed.payload_ref || "",
            payload_b64: (!seed.payload_ref && state.pendingMedia && state.pendingMedia.payload_b64) || "",
          });
        }
      } catch (e2) {
        console.warn("ns place", e2);
      }

      // Persist cell + snapshot
      try {
        await writeCell(sr, sc, seed.value, seed.meta);
      } catch (e3) {
        console.warn("writeCell after place", e3);
      }
      await snapshotSave();

      // Sync top inputs
      var ti = document.getElementById("gspDocNameInput");
      if (ti) ti.value = name;
      var td = document.getElementById("gspDocDescInput");
      if (td) td.value = desc;

      state.pendingMedia = null;
      renderSheet();
      refreshList();
      alert(
        "Saved meta / placed " +
          name +
          " at " +
          (state.placement.target_cell || cellKey) +
          " · row " +
          sr +
          " col " +
          sc +
          (state.placement.lang ? " · lang " + state.placement.lang : "")
      );
    } catch (e) {
      console.error("Place failed", e);
      alert("Place failed: " + (e.message || e));
    }
  }

  async function refreshList() {
    var list = document.getElementById("gspDocList");
    if (!list) return;
    list.innerHTML = '<div style="color:#94a3b8;font-size:12px;margin-bottom:8px">Paths / objects</div>';
    try {
      var q =
        "/sandbox/docs?parent_repo=" +
        encodeURIComponent(state.parentRepo || state.parentId || "") +
        "&parent_type=" +
        encodeURIComponent(state.parentType === "room" ? "room" : "repo") +
        "&parent_id=" +
        encodeURIComponent(state.parentId || "") +
        "&scope=user";
      var data = await api(q);
      var docs = data.docs || [];
      var want = apiKind(state.kind);
      var n = 0;
      docs.forEach(function (d) {
        var k = d.kind || "";
        if (state.kind !== "collabsheet" && k && k !== want) return;
        n++;
        var b = document.createElement("button");
        b.type = "button";
        b.className = "acd-doc-item" + ((d.doc_name || d.name) === state.docName ? " on" : "");
        b.innerHTML =
          "<strong>" +
          escapeHtml(d.doc_name || d.name || "?") +
          '</strong><span class="acd-meta">' +
          escapeHtml(k || state.kind) +
          "</span>";
        b.onclick = function () {
          openDoc(d.doc_name || d.name);
        };
        list.appendChild(b);
      });
      if (!n) {
        list.innerHTML += '<div style="color:#64748b;font-size:12px">No objects yet</div>';
      }
    } catch (e) {
      list.innerHTML += '<div style="color:#f87171;font-size:12px">' + escapeHtml(e.message) + "</div>";
    }
  }

  async function openDoc(name) {
    state.docName = name;
    try {
      var data = await api(
        "/sandbox/docs/get?parent_repo=" +
          encodeURIComponent(state.parentRepo || state.parentId) +
          "&parent_id=" +
          encodeURIComponent(state.parentId) +
          "&parent_type=" +
          encodeURIComponent(state.parentType === "room" ? "room" : "repo") +
          "&doc_name=" +
          encodeURIComponent(name) +
          "&scope=user"
      );
      state.data = (data && data.data) || { cells: {} };
      state.docUid = (data.meta && data.meta.doc_uid) || state.docUid;
    } catch (e) {
      state.data = state.data || { cells: {} };
    }
    if (state.kind === "presentations" && !(state.data && state.data.slides)) {
      state.data = { slides: [{ id: "s0", title: name, body: "", gradient: "g00" }] };
    }
    renderStage();
    refreshList();
  }

  function activeCells() {
    state.data = state.data || { cells: {} };
    if (state.kind === "dbase") {
      state.data.sheets = state.data.sheets || { Sheet1: { cells: state.data.cells || {} } };
      var sn = state.data.active_sheet || "Sheet1";
      state.data.sheets[sn] = state.data.sheets[sn] || { cells: {} };
      return state.data.sheets[sn].cells;
    }
    state.data.cells = state.data.cells || {};
    return state.data.cells;
  }

  function renderStage() {
    if (state.kind === "presentations") return renderPresentation();
    if (state.kind === "collabsheet" && !state.docName) return renderCollabHub();
    return renderSheet();
  }

  function renderCollabHub() {
    var stage = document.getElementById("gspDocStage");
    stage.innerHTML =
      '<div style="padding:20px">' +
      "<h3>CollabSheet</h3><p style='color:#94a3b8'>Open a linked surface for this room/home scope.</p>" +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">' +
      '<button type="button" class="acd-btn primary" id="hubDBase">DBase</button>' +
      '<button type="button" class="acd-btn" id="hubSheetS">SheetS</button>' +
      '<button type="button" class="acd-btn" id="hubPres">Presentations</button></div></div>';
    document.getElementById("hubDBase").onclick = function () {
      openKind("dbase");
    };
    document.getElementById("hubSheetS").onclick = function () {
      openKind("sheets");
    };
    document.getElementById("hubPres").onclick = function () {
      openKind("presentations");
    };
  }

  function cellText(v) {
    if (v == null) return "";
    if (typeof v === "object") return String(v.value || v.text || "");
    return String(v);
  }

  function cellMeta(v) {
    if (v && typeof v === "object") return v.meta || v.label || "";
    return "";
  }


  function bindCfgApply() {
    var btn = document.getElementById("cfgApply");
    if (!btn) return;
    btn.onclick = function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      var rowsEl = document.getElementById("cfgRows");
      var colsEl = document.getElementById("cfgCols");
      var nr = rowsEl ? parseInt(rowsEl.value, 10) : state.nRows;
      var nc = colsEl ? parseInt(colsEl.value, 10) : state.nCols;
      if (!(nr >= 1 && nr <= 128)) { alert("Rows must be 1–128"); return; }
      if (!(nc >= 1 && nc <= 54)) { alert("Cols must be 1–54"); return; }
      if (state.kind === "sheets" || state.kind === "collabsheet") {
        nr = 64; nc = 54;
        alert("SheetS / CollabSheet stay on GSP 54×64");
      }
      state.nRows = nr;
      state.nCols = nc;
      try { saveGridConfig(state.kind); } catch (e) {}
      if (!state.data) state.data = { cells: {}, sheets: { Sheet1: { cells: {} } }, active_sheet: "Sheet1" };
      state.data.n_rows = nr;
      state.data.n_cols = nc;
      renderSheet();
    };
  }

  function showCellInspect(r, c, cell) {
    var el = document.getElementById("gspCellInspect");
    if (!el) return;
    cell = cell || {};
    var parts = [];
    parts.push("r" + r + " c" + c);
    if (cell.object_name || cell.name) parts.push("name=" + (cell.object_name || cell.name));
    if (cell.doc_uid) parts.push("uid=" + cell.doc_uid);
    if (cell.start_row != null) parts.push("start_row=" + cell.start_row);
    if (cell.start_col != null) parts.push("start_col=" + cell.start_col);
    if (cell.gsp_S != null) parts.push("S=" + cell.gsp_S);
    if (cell.description) parts.push(cell.description);
    el.textContent = parts.join(" · ") || "Empty cell";
    var ob = document.getElementById("gspOpenFileBtn");
    if (!ob && el && el.parentNode) {
      ob = document.createElement("button");
      ob.id = "gspOpenFileBtn";
      ob.type = "button";
      ob.className = "acd-btn primary";
      ob.textContent = "Open file";
      ob.style.marginRight = "6px";
      el.parentNode.appendChild(ob);
    }
    if (ob) {
      var ref = cell.payload_ref || cell.url || "";
      var dname = cell.object_name || cell.name || state.docName || "";
      ob.style.display = (ref || dname) ? "" : "none";
      ob.onclick = function () {
        if (ref && (ref.startsWith("/") || ref.startsWith("http"))) {
          window.open(ref, "_blank");
        } else if (dname) {
          openDoc(dname);
        }
      };
    }
    var eb = document.getElementById("gspEditCell");
    if (eb) {
      var canEdit = state.kind === "collabsheet" || state.kind === "sheets";
      eb.style.display = canEdit ? "" : "none";
      eb.onclick = function () {
        if (!canEdit) return;
        var cur = (cell.text || cell.value || cell.description || "") + "";
        var next = prompt("Edit cell text (CollabSheet / SheetS)", cur);
        if (next == null) return;
        cell.text = next;
        cell.value = next;
        try { writeCell(r, c, next, cell.meta || cell.description || ""); } catch (e) {}
        renderSheet();
      };
    }
  }


  function paintSheetTabs() {
    var host = document.getElementById("gspSheetSwitch");
    if (!host) return;
    var sheets = (state.data && state.data.sheets) || { Sheet1: { cells: {} } };
    var active = (state.data && state.data.active_sheet) || "Sheet1";
    host.innerHTML = "";
    Object.keys(sheets).forEach(function (nm) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "acd-btn" + (nm === active ? " primary" : "");
      b.textContent = nm;
      b.onclick = function () {
        state.data.active_sheet = nm;
        state.sheetName = nm;
        paintSheetTabs();
        renderSheet();
      };
      host.appendChild(b);
    });
  }

  function renderSheet() {
    var stage = document.getElementById("gspDocStage");
    var rows = Math.max(1, Math.min(state.nRows || 64, state.kind === "dbase" ? 128 : 64));
    var cols = Math.max(1, Math.min(state.nCols || (state.kind === "dbase" ? 26 : 54), state.kind === "dbase" ? 54 : 54));
    var cells = activeCells();
    state.data = state.data || {};
    var objName = state.data.object_name || state.docName || "";
    var objDesc = state.data.object_desc || "";

    var place = state.placement || {};
    var html = "";
    if (state.kind === "dbase") {
      html +=
        '<div class="acd-entry" style="align-items:center">' +
        '<div><label>Grid rows</label><input class="acd-inp" id="cfgRows" type="number" min="8" max="128" value="' +
        rows +
        '" style="width:72px" /></div>' +
        '<div><label>Grid cols</label><input class="acd-inp" id="cfgCols" type="number" min="8" max="54" value="' +
        cols +
        '" style="width:72px" /></div>' +
        '<button type="button" class="acd-btn primary" id="cfgApply">Apply grid size</button>' +
        '<span style="color:#94a3b8;font-size:12px">DBase size is configurable · SheetS stays 54×64</span></div>';
    }
    html +=
      '<div class="acd-mid-bar" id="gspInspectBar">' +
      '<div><label>Cell inspect</label><div id="gspCellInspect" style="font-size:12px;color:#94a3b8">Tap a placed cell</div></div>' +
      '<button type="button" class="acd-btn" id="gspEditCell" style="display:none">Edit cell</button>' +
      '</div>';

    if (state.kind === "dbase" && state.data.sheets) {
      html += '<div style="padding:8px 12px;display:flex;gap:6px;flex-wrap:wrap">';
      Object.keys(state.data.sheets).forEach(function (sn) {
        var on = sn === (state.data.active_sheet || "Sheet1");
        html +=
          '<button type="button" class="acd-btn' +
          (on ? " active" : "") +
          '" data-sheet="' +
          escapeHtml(sn) +
          '">' +
          escapeHtml(sn) +
          "</button>";
      });
      html += '<button type="button" class="acd-btn" id="addSheet">+ Sheet</button></div>';
    }

    html +=
      '<div class="acd-lookup">' +
      '<input class="acd-inp" id="gridLookup" placeholder="Lookup object / cell / GSP term..." style="flex:1" value="' + escapeHtml(state.lookup || "") + '" />' +
      '<button type="button" class="acd-btn primary" id="gridLookupGo">Lookup</button>' +
      '<span id="lookupHits" style="font-size:12px;color:#7dd3fc"></span>' +
      '</div>';
    html += '<div class="acd-grid-wrap"><table class="acd-sheet-table"><thead><tr><th></th>';
    for (var c = 0; c < cols; c++) html += "<th>" + c + "</th>";
    html += "</tr></thead><tbody>";
    var q = (state.lookup || "").toLowerCase().trim();
    var hits = 0;
    for (var r = 1; r <= rows; r++) {
      html += "<tr><th>" + r + "</th>";
      for (var c2 = 0; c2 < cols; c2++) {
        var key = r + ":" + c2;
        var raw = cells[key];
        var val = cellText(raw);
        var meta = cellMeta(raw);
        var hit = q && (val.toLowerCase().indexOf(q) >= 0 || String(meta).toLowerCase().indexOf(q) >= 0);
        if (hit) hits++;
        html +=
          '<td data-r="' +
          r +
          '" data-c="' +
          c2 +
          '" class="' +
          (hit ? "hit" : "") +
          '">' +
          escapeHtml(val.slice(0, 40)) +
          (meta ? '<span class="acd-meta">' + escapeHtml(String(meta).slice(0, 28)) + "</span>" : "") +
          "</td>";
      }
      html += "</tr>";
    }
    html += "</tbody></table></div>";
    stage.innerHTML = html;
    var lh = document.getElementById("lookupHits");
    if (lh) lh.textContent = q ? hits + " hits" : "";

    var _os = document.getElementById("objSave"); if (_os) _os.onclick = async function () {
      var nd = readNameDesc();
      if (!state.data) state.data = { cells: {}, sheets: { Sheet1: { cells: {} } }, active_sheet: "Sheet1" };
      state.data.object_name = nd.name;
      state.data.object_desc = nd.desc;
      var topN = document.getElementById("gspDocNameInput");
      var topD = document.getElementById("gspDocDescInput");
      if (topN) topN.value = nd.name;
      if (topD) topD.value = nd.desc;
      if (!state.docName || !state.placement || !state.placement.start_row) {
        // No placement yet — Place computes GSP start_row/col
        await createDoc();
        return;
      }
      var sr = state.placement.start_row;
      var sc = state.placement.start_col != null ? state.placement.start_col : 0;
      try {
        await writeCell(sr, sc, nd.name || state.docName, nd.desc || "");
        await snapshotSave();
        alert("Meta saved at r" + sr + ":c" + sc);
      } catch (e) {
        alert("Save meta failed: " + (e.message || e));
      }
      renderSheet();
    };
    document.getElementById("gridLookupGo").onclick = async function () {
      state.lookup = document.getElementById("gridLookup").value || "";
      renderSheet();
      try {
        await refreshList();
        var q = (state.lookup || "").toLowerCase();
        if (q) {
          var list = document.getElementById("gspDocList");
          if (list) {
            list.querySelectorAll(".acd-doc-item").forEach(async function (el) {
              var show = (el.textContent || "").toLowerCase().indexOf(q) >= 0;
              el.style.display = show ? "" : "none";
            });
          }
        }
        if (state.lookup) {
          var res = await serverLookup(state.lookup);
          var lh = document.getElementById("lookupHits");
          if (res && res.place) {
            state.placement = {
              start_row: res.place.start_row,
              start_col: res.place.start_col,
              doc_uid: res.place.doc_uid,
              S: res.place.S,
              L: res.place.L,
            };
            if (lh) {
              lh.textContent =
                (res.ok ? "hit" : "place-only") +
                " r" + res.place.start_row +
                ":c" + res.place.start_col +
                " uid=" + (res.place.doc_uid || "").slice(0, 24);
            }
            // highlight target cell after re-render
            state.lookupFocus = {
              r: res.place.start_row,
              c: res.place.start_col != null ? res.place.start_col : 0,
            };
            renderSheet();
            try {
              var td = document.querySelector(
                '#gspDocStage td[data-r="' + state.lookupFocus.r + '"][data-c="' + state.lookupFocus.c + '"]'
              );
              if (td) {
                td.classList.add("on", "hit");
                td.scrollIntoView({ block: "nearest", inline: "nearest" });
              }
            } catch (_e) {}
          } else if (lh) {
            lh.textContent = "no match";
          }
        }
      } catch (e) {
        console.warn("lookup go", e);
      }
    };
    document.getElementById("gridLookup").onkeydown = function (ev) {
      if (ev.key === "Enter") {
        state.lookup = this.value || "";
        renderSheet();
      }
    };

    stage.querySelectorAll("td[data-r]").forEach(function (td) {
      td.onclick = function () {
        stage.querySelectorAll("td.on").forEach(function (x) {
          x.classList.remove("on");
        });
        var r = +td.getAttribute("data-r");
        var c = +td.getAttribute("data-c");
        state.selected = { r: r, c: c };
        var cur = cells[r + ":" + c];
        td.classList.add("on");
        try { showCellInspect(r, c, cur); } catch (_i) {}
        var val = cellText(cur);
        var meta = cellMeta(cur) || "";
        var next = prompt("Cell " + r + ":" + c + " — value", val);
        if (next == null) return;
        var nextMeta = prompt("Meta / label (optional)", meta);
        if (nextMeta == null) nextMeta = meta;
        writeCell(r, c, next, nextMeta);
      };
    });

    stage.querySelectorAll("[data-sheet]").forEach(function (b) {
      b.onclick = function () {
        state.data.active_sheet = b.getAttribute("data-sheet");
        renderSheet();
        snapshotSave();
      };
    });
    var add = document.getElementById("addSheet");
    if (add) {
      add.onclick = function () {
        var n = "Sheet" + (Object.keys(state.data.sheets).length + 1);
        state.data.sheets[n] = { cells: {} };
        state.data.active_sheet = n;
        renderSheet();
        snapshotSave();
      };
    }
  }

  async function writeCell(row, col, value, meta) {
    if (!state.docName) return;
    var cells = activeCells();
    cells[row + ":" + col] = {
      value: value,
      meta: meta || "",
      row: row,
      col: col,
      placed: true,
    };
    renderSheet();
    try {
      await api("/sandbox/docs/cell", "POST", {
        scope: "user",
        parent_type: state.parentType === "room" ? "room" : "repo",
        parent_repo: state.parentRepo || state.parentId,
        parent_id: state.parentId,
        doc_name: state.docName,
        doc_uid: state.docUid,
        row: row,
        col: col,
        value: value,
        meta: meta || "",
        place: true,
      });
    } catch (e) {
      snapshotSave();
    }
  }

    try { bindCfgApply(); } catch (e) {}
  function renderPresentation() {
    var stage = document.getElementById("gspDocStage");
    var slides = (state.data && state.data.slides) || [{ id: "s0", title: state.docName || "Slide", body: "", gradient: "g00" }];
    state.data = state.data || {};
    state.data.slides = slides;
    if (state.slideIndex >= slides.length) state.slideIndex = 0;
    var s = slides[state.slideIndex];
    var g = GRADIENTS.find(function (x) {
      return x.id === s.gradient;
    }) || GRADIENTS[0];
    stage.innerHTML =
      '<div style="padding:12px;display:flex;gap:8px;align-items:center">' +
      '<button type="button" class="acd-btn" id="prevFace">←</button><strong>Face ' +
      (state.slideIndex + 1) +
      "/" +
      slides.length +
      '</strong><button type="button" class="acd-btn" id="nextFace">→</button>' +
      '<button type="button" class="acd-btn primary" id="addFace">+ Face</button></div>' +
      '<div class="acd-face" style="background:' +
      g.css +
      '"><div contenteditable="true" id="faceTitle" style="font-size:28px;font-weight:800">' +
      escapeHtml(s.title || "") +
      '</div><div contenteditable="true" id="faceBody" style="margin-top:12px;min-height:120px">' +
      escapeHtml(s.body || "") +
      "</div></div>";
    document.getElementById("prevFace").onclick = function () {
      state.slideIndex = (state.slideIndex - 1 + slides.length) % slides.length;
      renderPresentation();
    };
    document.getElementById("nextFace").onclick = function () {
      state.slideIndex = (state.slideIndex + 1) % slides.length;
      renderPresentation();
    };
    document.getElementById("addFace").onclick = function () {
      slides.push({ id: "s" + slides.length, title: "Face " + (slides.length + 1), body: "", gradient: "g00" });
      state.slideIndex = slides.length - 1;
      snapshotSave();
      renderPresentation();
    };
    document.getElementById("faceTitle").onblur = function () {
      s.title = this.innerText;
      snapshotSave();
    };
    document.getElementById("faceBody").onblur = function () {
      s.body = this.innerText;
      snapshotSave();
    };
  }

  async function snapshotSave() {
    if (!state.docName || !state.data) return;
    try {
      await api("/sandbox/docs/snapshot", "POST", {
        scope: "user",
        parent_type: state.parentType === "room" ? "room" : "repo",
        parent_repo: state.parentRepo || state.parentId,
        parent_id: state.parentId,
        doc_name: state.docName,
        doc_uid: state.docUid,
        data: state.data,
      });
    } catch (e) {}
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  window.acdOpenSheetS = function () {
    openKind("sheets");
  };
  window.acdOpenDBase = function () {
    openKind("dbase");
  };
  window.acdOpenCollabSheet = function () {
    openKind("collabsheet");
  };
  window.acdOpenPresentations = function () {
    openKind("presentations");
  };
  window.acdOpenSheet = window.acdOpenSheetS;
  window.acdOpenExcel = window.acdOpenDBase;
  window.acdOpenWorkspaceGrid = window.acdOpenCollabSheet;
  window.acdCloseDocs = closeDocs;

  function mkBtn(s, prefix) {
    var id = prefix + s.id;
    var existing = document.getElementById(id);
    if (existing) return existing;
    var b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.className = "acd-btn";
    b.innerHTML = '<i class="fa-solid ' + s.icon + '"></i> ' + s.label;
    b.onclick = function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (window[s.fn]) window[s.fn]();
    };
    return b;
  }

  function injectButtons() {
    ensureCss();
    var specs = [
      { id: "btnSheetS", label: "SheetS", icon: "fa-table-cells", fn: "acdOpenSheetS" },
      { id: "btnDBase", label: "DBase", icon: "fa-database", fn: "acdOpenDBase" },
      { id: "btnCollabSheet", label: "CollabSheet", icon: "fa-people-arrows", fn: "acdOpenCollabSheet" },
      { id: "btnPresentations", label: "Presentations", icon: "fa-display", fn: "acdOpenPresentations" },
    ];
    document.querySelectorAll("button").forEach(function (n) {
      try {
        if (n.closest("#homeDocsStrip") || n.closest("#roomDocsStrip") || n.closest("#gspDocsPanel")) return;
        var lab = ((n.textContent || "") + " " + (n.id || "")).toLowerCase();
        if (!/sheets|dbase|collab|presentation|excel/.test(lab)) return;
        if (n.closest("header") || n.closest(".top-bar") || n.closest("#mainNav") || n.closest(".app-header") || n.parentElement && n.parentElement.id === "homeActions") {
          // keep only if inside homeDocsStrip
          if (!n.closest("#homeDocsStrip")) n.remove();
        }
      } catch (e) {}
    });
    var hub = document.getElementById("homeHub") || document.getElementById("homeActions") || document.getElementById("homeBody");
    var homeHost = document.getElementById("homeDocsStrip");
    if (false && !homeHost && hub) {
      homeHost = document.createElement("div");
      homeHost.id = "homeDocsStrip";
      homeHost.style.cssText = "margin-top:10px;width:100%;display:flex;flex-wrap:wrap;gap:6px;visibility:visible";
      hub.appendChild(homeHost);
    }
    if (homeHost) {
      homeHost.style.display = "flex";
      homeHost.style.visibility = "visible";
      specs.forEach(function (s) {
        var id = "home" + s.id;
        var el = document.getElementById(id);
        if (!el) homeHost.appendChild(mkBtn(s, "home"));
        else if (!el.onclick) {
          el.onclick = function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (window[s.fn]) window[s.fn]();
          };
        }
      });
    }
    var roomBar =
      document.getElementById("activeRoomBar") ||
      document.getElementById("roomHeader") ||
      document.getElementById("workspaceHeader") ||
      document.querySelector(".room-top, .workspace-top, #chatHeader, #mainScreen > .top-header");
    var roomHost = document.getElementById("roomDocsStrip");
    if (!roomHost && roomBar) {
      roomHost = document.createElement("div");
      roomHost.id = "roomDocsStrip";
      roomHost.className = "acd-room-docs";
      roomHost.style.cssText = "flex-wrap:wrap;gap:6px;padding:6px 8px;width:100%";
      roomBar.appendChild(roomHost);
    }
    if (roomHost) {
      specs.forEach(function (s) {
        var id = "ws" + s.id;
        var el = document.getElementById(id);
        if (!el) roomHost.appendChild(mkBtn(s, "ws"));
        else if (!el.onclick) {
          el.onclick = function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (window[s.fn]) window[s.fn]();
          };
        }
      });
    }
  }

  // Public re-inject for room/home transitions (strips must not stay deleted)
  window.acdInjectDocsButtons = injectButtons;

  function hardenCodespace() {
    var prev = window.openCodePanel;
    if (typeof prev !== "function" || prev._acdDocsSafe2) return;
    window.openCodePanel = function () {
      closeDocs();
      document.body.classList.add("codespace-active");
      document.body.classList.remove("home-active");
      var panel = document.getElementById("codePanel");
      if (panel) {
        panel.style.setProperty("display", "flex", "important");
        panel.style.setProperty("flex-direction", "column", "important");
        panel.style.setProperty("z-index", "9999", "important");
      }
      return prev.apply(this, arguments);
    };
    window.openCodePanel._acdDocsSafe2 = true;

    /* Phase 0: do not redefine acdOpenCodespace — app.js owns open */
    document.addEventListener(
      "click",
      function (ev) {
        var t = ev.target && ev.target.closest && ev.target.closest("#codeBack, #btnCodeBack, #btnCloseCode, [data-code-back]");
        if (!t) return;
        document.body.classList.remove("codespace-active");
        var panel = document.getElementById("codePanel");
        if (panel) panel.style.setProperty("display", "none", "important");
        if (typeof window.updateInputVisibility === "function") window.updateInputVisibility();
      },
      true
    );
  }

  function boot() {
    injectButtons();
    setTimeout(injectButtons, 600);
    setTimeout(injectButtons, 1800);
    document.addEventListener("acd-room-open", function () { try { injectButtons(); } catch (e) {} });
    document.addEventListener("acd-home", function () { try { injectButtons(); } catch (e) {} });
    hardenCodespace();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
  setTimeout(boot, 600);
  setTimeout(boot, 1600);
  console.log("[acd] docs: home + workspace strips; place name+desc → uid/grid");


  // ACCD-ABC-VIEWPORT: truthful 64 x 1331 MemoryGrid face (1-based rows, 0-based cols, r:c keys)
  function renderSheet() {
    var stage = document.getElementById("gspDocStage");
    if (!stage) return;
    state.nCols = ACCD_GRID_C;
    state.nRows = ACCD_GRID_R;
    state.view = state.view || { row0: 1, col0: 0, rowSpan: 16, colSpan: 10 };
    var v = state.view;
    var rowSpan = Math.min(v.rowSpan || 16, ACCD_GRID_R);
    var colSpan = Math.min(v.colSpan || 10, ACCD_GRID_C);
    v.row0 = Math.max(1, Math.min(ACCD_GRID_R - rowSpan + 1, v.row0 | 0 || 1));
    v.col0 = Math.max(0, Math.min(ACCD_GRID_C - colSpan, v.col0 | 0));

    var cells = activeCells();
    var q = (state.lookup || "").toLowerCase().trim();
    var hits = 0;

    var html = [];
    html.push(
      '<div class="acd-mid-bar" id="gspInspectBar">' +
      '<div><label>MemoryGrid Face (' + ACCD_GRID_R + '×' + ACCD_GRID_C + ')</label>' +
      '<div id="gspCellInspect" style="font-size:12px;color:#7dd3fc">Tap any cell to inspect or edit</div></div>' +
      '<button type="button" class="acd-btn" id="gspEditCell" style="display:none">Edit cell</button>' +
      '</div>'
    );

    if (state.kind === "dbase" && state.data && state.data.sheets) {
      html.push('<div style="padding:6px 12px;display:flex;gap:6px;flex-wrap:wrap">');
      Object.keys(state.data.sheets).forEach(function (sn) {
        var on = sn === (state.data.active_sheet || "Sheet1");
        html.push('<button type="button" class="acd-btn' + (on ? " active" : "") + '" data-sheet="' + escapeHtml(sn) + '">' + escapeHtml(sn) + "</button>");
      });
      html.push('<button type="button" class="acd-btn" id="addSheet">+ Sheet</button></div>');
    }

    var mfList = state.multifetch || [];
    var mfHtml = mfList.length
      ? '<div style="width:100%;display:flex;flex-wrap:wrap;gap:4px;padding-top:4px">' + mfList.map(function (m, i) {
          var mr = m.start_row || 1, mc = m.start_col != null ? m.start_col : 0;
          return '<button type="button" class="acd-btn" data-mf-idx="' + i + '" style="font-size:11px;padding:3px 7px;min-height:26px">' +
            escapeHtml(m.object_name || "hit") + ' · r' + mr + ':c' + mc + '</button>';
        }).join("") + '</div>'
      : '';
    html.push(
      '<div class="acd-lookup-bar">' +
      '<input class="acd-inp" id="gridLookup" placeholder="Lookup name / words / r:c..." style="flex:1;min-width:140px" value="' + escapeHtml(state.lookup || "") + '" />' +
      '<button type="button" class="acd-btn primary" id="gridLookupGo">Lookup</button>' +
      '<span id="lookupHits" style="font-size:12px;color:#7dd3fc"></span>' +
      '<div class="acd-nav-cluster">' +
      '<span style="font-size:11px;color:#94a3b8">r' + v.row0 + '-' + (v.row0 + rowSpan - 1) + ' c' + v.col0 + '-' + (v.col0 + colSpan - 1) + '</span>' +
      '<button type="button" class="acd-btn" id="acdViewUp">↑</button>' +
      '<button type="button" class="acd-btn" id="acdViewDown">↓</button>' +
      '<button type="button" class="acd-btn" id="acdViewLeft">←</button>' +
      '<button type="button" class="acd-btn" id="acdViewRight">→</button>' +
      '</div>' + mfHtml + '</div>'
    );

    html.push('<div class="acd-grid-wrap"><table class="acd-sheet-table"><thead><tr><th>r/c</th>');
    for (var c = 0; c < colSpan; c++) html.push("<th>c" + (v.col0 + c) + "</th>");
    html.push("</tr></thead><tbody>");

    for (var r = 0; r < rowSpan; r++) {
      var rr = v.row0 + r;
      html.push("<tr><th>r" + rr + "</th>");
      for (var cc = 0; cc < colSpan; cc++) {
        var cidx = v.col0 + cc;
        var key = rr + ":" + cidx;
        var raw = cells[key] || null;
        var val = cellText(raw);
        var meta = cellMeta(raw);
        var hit = q && (val.toLowerCase().indexOf(q) >= 0 || String(meta).toLowerCase().indexOf(q) >= 0 || key === q);
        if (hit) hits++;
        var placed = !!(raw && (raw.placed || val || meta));
        html.push(
          '<td data-r="' + rr + '" data-c="' + cidx + '" class="' + (placed ? "placed " : "") + (hit ? "hit" : "") + '">' +
          escapeHtml(val.slice(0, 32)) +
          (meta ? '<span class="acd-meta">' + escapeHtml(String(meta).slice(0, 24)) + "</span>" : "") +
          "</td>"
        );
      }
      html.push("</tr>");
    }
    html.push("</tbody></table></div>");
    stage.innerHTML = html.join("");

    var lh = document.getElementById("lookupHits");
    if (lh && q) lh.textContent = hits + " hits";

    function bindNav(id, dr, dc) {
      var el = document.getElementById(id);
      if (!el) return;
      el.onclick = function () {
        state.view.row0 = Math.max(1, Math.min(ACCD_GRID_R - rowSpan + 1, (state.view.row0 | 0) + dr));
        state.view.col0 = Math.max(0, Math.min(ACCD_GRID_C - colSpan, (state.view.col0 | 0) + dc));
        renderSheet();
      };
    }
    bindNav("acdViewUp", -rowSpan, 0);
    bindNav("acdViewDown", rowSpan, 0);
    bindNav("acdViewLeft", 0, -colSpan);
    bindNav("acdViewRight", 0, colSpan);

    stage.querySelectorAll("td[data-r]").forEach(function (td) {
      td.onclick = function () {
        stage.querySelectorAll("td.on").forEach(function (x) { x.classList.remove("on"); });
        var r = +td.getAttribute("data-r");
        var c = +td.getAttribute("data-c");
        state.selected = { r: r, c: c };
        var cur = cells[r + ":" + c];
        td.classList.add("on");
        try { showCellInspect(r, c, cur); } catch (_i) {}
        var val = cellText(cur);
        var meta = cellMeta(cur) || "";
        var next = prompt("Cell r" + r + ":c" + c + " — value", val);
        if (next == null) return;
        var nextMeta = prompt("Meta / label (optional)", meta);
        if (nextMeta == null) nextMeta = meta;
        writeCell(r, c, next, nextMeta);
      };
    });

    var goBtn = document.getElementById("gridLookupGo");
    var inp = document.getElementById("gridLookup");
    async function runGridLookup() {
      state.lookup = (inp && inp.value) || "";
      state.multifetch = [];
      if (state.lookup) {
        var res = await serverLookup(state.lookup);
        state.multifetch = (res && (res.multifetch || (res.found && res.found.multifetch))) || [];
        if (res && res.place) {
          var pr = Math.max(1, Math.min(ACCD_GRID_R, res.place.start_row || 1));
          var pc = Math.max(0, Math.min(ACCD_GRID_C - 1, res.place.start_col || 0));
          state.view.row0 = Math.max(1, Math.min(ACCD_GRID_R - rowSpan + 1, pr - Math.floor(rowSpan / 2)));
          state.view.col0 = Math.max(0, Math.min(ACCD_GRID_C - colSpan, pc - Math.floor(colSpan / 2)));
        }
      }
      renderSheet();
    }
    stage.querySelectorAll("[data-mf-idx]").forEach(function (btn) {
      btn.onclick = function () {
        var m = (state.multifetch || [])[+btn.getAttribute("data-mf-idx")];
        if (!m) return;
        var mr = Math.max(1, Math.min(ACCD_GRID_R, m.start_row || 1));
        var mc = Math.max(0, Math.min(ACCD_GRID_C - 1, m.start_col != null ? m.start_col : 0));
        state.view.row0 = Math.max(1, Math.min(ACCD_GRID_R - rowSpan + 1, mr - Math.floor(rowSpan / 2)));
        state.view.col0 = Math.max(0, Math.min(ACCD_GRID_C - colSpan, mc - Math.floor(colSpan / 2)));
        renderSheet();
        try { showCellInspect(mr, mc, m); } catch (_e) {}
        if (m.object_name) openDoc(m.object_name);
      };
    });
    if (goBtn) goBtn.onclick = runGridLookup;
    if (inp) inp.onkeydown = function (ev) { if (ev.key === "Enter") runGridLookup(); };

    stage.querySelectorAll("[data-sheet]").forEach(function (b) {
      b.onclick = function () { state.data.active_sheet = b.getAttribute("data-sheet"); renderSheet(); snapshotSave(); };
    });
    var add = document.getElementById("addSheet");
    if (add) {
      add.onclick = function () {
        var n = "Sheet" + (Object.keys(state.data.sheets).length + 1);
        state.data.sheets[n] = { cells: {} };
        state.data.active_sheet = n;
        renderSheet();
        snapshotSave();
      };
    }
  }
})();


// ACCD-MARATHON: place DBase/sheet object onto owner MemoryGrid namespace
window.accdPlaceNs = async function (ns, objectName, description, text, media) {
  try {
    var api = (typeof window.api === "function") ? window.api : null;
    if (!api) return { ok: false, error: "no api" };
    media = media || {};
    return await api("/grid/ns/place", "POST", {
      ns: ns || "dbase",
      object_name: objectName,
      description: description || "",
      text: text || description || objectName,
      media_type: media.media_type || "",
      filename: media.filename || "",
      mime: media.mime || "",
      payload_ref: media.payload_ref || "",
      payload_b64: media.payload_b64 || "",
      org_id: (typeof activeOrgId !== "undefined" ? activeOrgId : null),
      workspace_id: (typeof currentRoomId !== "undefined" ? currentRoomId : null),
    });
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
};

window.accdListNs = async function (ns) {
  try {
    var q = "/grid/ns/list?ns=" + encodeURIComponent(ns || "dbase");
    if (typeof activeOrgId !== "undefined" && activeOrgId) q += "&org_id=" + encodeURIComponent(activeOrgId);
    var api = (typeof window.api === "function") ? window.api : null;
    if (!api) return { ok: false, items: [] };
    return await api(q, "GET");
  } catch (e) {
    return { ok: false, items: [], error: String(e && e.message ? e.message : e) };
  }
};

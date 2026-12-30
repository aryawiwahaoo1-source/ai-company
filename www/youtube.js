// www/youtube.js — Modul YouTube Data API v3 untuk AIcompanyEngine
// Menangani OAuth 2.0 (Token Flow) & Resumable Video Upload

const YouTubeModule = (() => {
  const CLIENT_ID = "859958179895-0vf6chhh1b1cbh7mf1roepa8rgc6ni12.apps.googleusercontent.com";
  const REDIRECT_URI = "https://localhost"; // Sesuai Authorized redirect URIs di Google Cloud
  const SCOPE = "https://www.googleapis.com/auth/youtube.upload";
  const TOKEN_KEY = "aicompany_yt_token";
  const TOKEN_EXP_KEY = "aicompany_yt_token_exp";

  // 1. Cek apakah sudah login dan token masih berlaku
  function getAccessToken() {
    const token = localStorage.getItem(TOKEN_KEY);
    const exp = parseInt(localStorage.getItem(TOKEN_EXP_KEY) || "0", 10);
    if (!token || Date.now() >= exp) {
      return null;
    }
    return token;
  }

  function isConnected() {
    return !!getAccessToken();
  }

  function disconnect() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_EXP_KEY);
  }

  // 2. Bangun URL Login OAuth 2.0 (Implicit Token Flow - tidak butuh Client Secret di client)
  function getAuthUrl() {
    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "token",
      scope: SCOPE,
      include_granted_scopes: "true",
      prompt: "consent",
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  // 3. Tangkap token dari URL redirect (jika ada #access_token=...)
  function captureTokenFromUrl(urlString = window.location.href) {
    try {
      const hashIndex = urlString.indexOf("#");
      if (hashIndex === -1) return false;
      const hashParams = new URLSearchParams(urlString.slice(hashIndex + 1));
      const accessToken = hashParams.get("access_token");
      const expiresIn = parseInt(hashParams.get("expires_in") || "3600", 10);

      if (accessToken) {
        localStorage.setItem(TOKEN_KEY, accessToken);
        localStorage.setItem(TOKEN_EXP_KEY, String(Date.now() + (expiresIn - 60) * 1000));
        return true;
      }
    } catch (e) {
      console.error("[YouTube] Gagal parsing token:", e);
    }
    return false;
  }

  // 4. Simpan token manual (berguna untuk WebView APK saat user copy URL hasil redirect)
  function setTokenManual(tokenOrUrl) {
    if (!tokenOrUrl) return false;
    if (tokenOrUrl.includes("access_token=")) {
      return captureTokenFromUrl(tokenOrUrl);
    }
    localStorage.setItem(TOKEN_KEY, tokenOrUrl.trim());
    localStorage.setItem(TOKEN_EXP_KEY, String(Date.now() + 3500 * 1000));
    return true;
  }

  // 5. Buka halaman login Google
  function connect() {
    const url = getAuthUrl();
    window.open(url, "_blank");
    return url;
  }

  // 6. Gabungkan deskripsi + hashtag agar rapi di YouTube
  function buildDescription(description = "", hashtags = []) {
    const cleanDesc = (description || "").trim();
    const cleanTags = Array.isArray(hashtags)
      ? hashtags
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => (t.startsWith("#") ? t : `#${t}`))
          .join(" ")
      : String(hashtags || "").trim();

    if (!cleanTags) return cleanDesc;
    return `${cleanDesc}\n\n${cleanTags}`;
  }

  // 7. Upload Video Otomatis ke YouTube (Resumable Upload)
  async function uploadVideo({
    file,
    title = "Untitled Video",
    description = "",
    hashtags = [],
    tags = [],
    privacyStatus = "private", // Default aman untuk project Testing
    categoryId = "22", // 22 = People & Blogs, 24 = Entertainment, 1 = Film & Animation
    onProgress = () => {},
  }) {
    const token = getAccessToken();
    if (!token) {
      throw new Error("Belum terhubung ke YouTube. Silakan hubungkan akun Google dulu.");
    }
    if (!file) {
      throw new Error("File video (.mp4) belum dipilih.");
    }

    onProgress({ stage: "init", percent: 5, message: "Menyiapkan metadata & sesi upload..." });

    const metadata = {
      snippet: {
        title: title.slice(0, 100), // Batas maksimal YouTube 100 karakter
        description: buildDescription(description, hashtags).slice(0, 5000),
        tags: Array.isArray(tags)
          ? tags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean)
          : String(tags || "")
              .split(",")
              .map((t) => t.replace(/^#/, "").trim())
              .filter(Boolean),
        categoryId: String(categoryId),
      },
      status: {
        privacyStatus,
        selfDeclaredMadeForKids: false,
      },
    };

    // Langkah A: Inisiasi Resumable Upload Session
    const initRes = await fetch(
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(file.size),
          "X-Upload-Content-Type": file.type || "video/mp4",
        },
        body: JSON.stringify(metadata),
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      if (initRes.status === 401) {
        disconnect();
        throw new Error("Sesi login YouTube habis (401). Silakan hubungkan ulang.");
      }
      throw new Error(`Gagal memulai upload (${initRes.status}): ${errText}`);
    }

    const uploadUrl = initRes.headers.get("Location");
    if (!uploadUrl) {
      throw new Error("Google tidak mengembalikan URL sesi upload.");
    }

    onProgress({ stage: "uploading", percent: 20, message: "Mengunggah video ke YouTube..." });

    // Langkah B: Kirim binary file video lewat XMLHttpRequest agar bisa lacak progress
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl, true);
      xhr.setRequestHeader("Content-Type", file.type || "video/mp4");

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          const pct = Math.min(98, Math.round(20 + (evt.loaded / evt.total) * 78));
          onProgress({
            stage: "uploading",
            percent: pct,
            message: `Mengunggah video... ${pct}%`,
          });
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const data = JSON.parse(xhr.responseText);
          onProgress({ stage: "done", percent: 100, message: "Upload selesai!" });
          resolve({
            videoId: data.id,
            url: `https://youtube.com/watch?v=${data.id}`,
            privacyStatus: data.status?.privacyStatus || privacyStatus,
            title: data.snippet?.title || title,
          });
        } else {
          reject(new Error(`Upload gagal (${xhr.status}): ${xhr.responseText}`));
        }
      };

      xhr.onerror = () => reject(new Error("Koneksi terputus saat mengunggah video."));
      xhr.send(file);
    });
  }

  // Otomatis tangkap token jika halaman dimuat ulang dengan hash OAuth
  captureTokenFromUrl();

  return {
    CLIENT_ID,
    isConnected,
    getAuthUrl,
    connect,
    disconnect,
    setTokenManual,
    captureTokenFromUrl,
    uploadVideo,
  };
})();

window.YouTubeModule = YouTubeModule;
// === UI Otomatis untuk Tab YouTube (AI COMPANY ENGINE) ===
(function initYouTubeUI() {
  function mount() {
    if (document.getElementById("yt-auto-panel")) return;
    const panel = document.createElement("div");
    panel.id = "yt-auto-panel";
    panel.style.cssText = "margin:16px 12px 24px;padding:14px;border-radius:12px;background:#171d25;border:1px solid #2a3340;color:#e8edf3;font-family:system-ui,sans-serif;font-size:14px;";
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:15px;">Upload YouTube Otomatis</strong>
        <span id="yt-ui-status" style="font-size:12px;padding:3px 8px;border-radius:99px;border:1px solid #5aa9ff;color:#5aa9ff;">Cek status...</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <button id="yt-btn-connect" style="background:#5aa9ff;color:#fff;border:0;padding:8px 12px;border-radius:8px;font-weight:600;">Hubungkan YouTube</button>
        <button id="yt-btn-token" style="background:#2a3340;color:#e8edf3;border:0;padding:8px 12px;border-radius:8px;">Tempel URL/Token</button>
        <button id="yt-btn-logout" style="background:#3a2024;color:#ff8a8a;border:0;padding:8px 12px;border-radius:8px;display:none;">Putuskan</button>
      </div>
      <div style="margin-bottom:8px;">
        <label style="display:block;font-size:12px;color:#8b97a6;margin-bottom:4px;">Pilih File Video (.mp4)</label>
        <input id="yt-file-input" type="file" accept="video/mp4,video/*" style="width:100%;padding:6px;background:#0f1318;border:1px solid #2a3340;border-radius:8px;color:#e8edf3;" />
      </div>
            <div style="margin-bottom:8px;">
        <input id="yt-token-input" type="text" placeholder="Tempel token ya29... atau URL di sini" style="width:100%;padding:8px;background:#0f1318;border:1px solid #2a3340;border-radius:8px;color:#e8edf3;box-sizing:border-box;" />
      </div>
      <button id="yt-btn-upload" style="width:100%;background:#2fbf71;color:#fff;border:0;padding:10px;border-radius:8px;font-weight:600;margin-top:4px;">Upload Otomatis (Metadata dari Proyek)</button>
      <div id="yt-ui-log" style="margin-top:8px;font-size:12px;color:#8b97a6;white-space:pre-wrap;"></div>
    `;
    document.body.appendChild(panel);

    const statusEl = document.getElementById("yt-ui-status");
    const logEl = document.getElementById("yt-ui-log");
    const btnLogout = document.getElementById("yt-btn-logout");

    function refreshStatus() {
      const ok = window.YouTubeModule && window.YouTubeModule.isConnected();
      statusEl.textContent = ok ? "TERHUBUNG" : "BELUM TERHUBUNG";
      statusEl.style.color = ok ? "#2fbf71" : "#ff8a8a";
      statusEl.style.borderColor = ok ? "#2fbf71" : "#ff8a8a";
      btnLogout.style.display = ok ? "inline-block" : "none";
    }

        document.getElementById("yt-btn-connect").onclick = () => {
      window.YouTubeModule.connect();
      logEl.textContent = "Login di browser. Setelah diarahkan ke halaman error, salin URL atau token ya29. lalu tempel di kolom di atas.";
    };

    document.getElementById("yt-btn-token").onclick = () => {
      const input = (document.getElementById("yt-token-input").value || "").trim().replace(/\s+/g, "");
      if (input && window.YouTubeModule.setTokenManual(input)) {
        logEl.textContent = "Token tersimpan! Akun YouTube siap dipakai.";
      } else {
        logEl.textContent = "Tempel token di kolom teks dulu ya.";
      }
      refreshStatus();
    };


    btnLogout.onclick = () => {
      window.YouTubeModule.disconnect();
      logEl.textContent = "Akun YouTube diputuskan.";
      refreshStatus();
    };

    document.getElementById("yt-btn-upload").onclick = async () => {
      const file = document.getElementById("yt-file-input").files[0];
      if (!file) {
        logEl.textContent = "Pilih file .mp4 terlebih dahulu.";
        return;
      }
      // Ambil metadata JSON otomatis dari elemen <pre> di layar tab YouTube
      let meta = { title: file.name.replace(/\.mp4$/i, ""), description: "", tags: [] };
      const pre = document.querySelector("pre.json, pre");
      if (pre) {
        try { meta = Object.assign(meta, JSON.parse(pre.textContent)); } catch (e) {}
      }
      try {
        logEl.textContent = "Memulai upload...";
        const res = await window.YouTubeModule.uploadVideo({
          file,
          title: meta.title,
          description: meta.description,
          tags: meta.tags || [],
          privacyStatus: "private",
          onProgress: (p) => { logEl.textContent = p.message; }
        });
        logEl.textContent = "Berhasil! Video ID: " + res.videoId + "\n" + res.url + "\n(Status: private)";
      } catch (err) {
        logEl.textContent = "Error: " + err.message;
      }
      refreshStatus();
    };

    refreshStatus();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();

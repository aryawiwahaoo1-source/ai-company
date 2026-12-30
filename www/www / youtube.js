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

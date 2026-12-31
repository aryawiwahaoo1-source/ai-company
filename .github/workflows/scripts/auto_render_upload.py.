import json
import os
import subprocess
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

PAYLOAD_FILE = "project_payload.json"
OUTPUT_MP4 = "output_short.mp4"


def load_payload():
    with open(PAYLOAD_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    return {
        "title": data.get("title", "Video Logika Muda"),
        "description": data.get("description", ""),
        "tags": data.get("tags", ["logikamuda", "shorts"]),
    }


def render_video():
    """
    Placeholder renderer CPU-only (1080x1920, 24fps).
    Nanti tinggal ganti bagian ini dengan panggilan ke chars.py, world.py, dan film.py kamu.
    """
    cmd = [
        "ffmpeg", "-y",
        "-f", "lavfi", "-i", "color=c=#111827:s=1080x1920:r=24:d=5",
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
        "-shortest",
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        OUTPUT_MP4,
    ]
    subprocess.run(cmd, check=True)
    print(f"Render selesai: {OUTPUT_MP4}")


def upload_to_youtube(meta):
    creds = Credentials(
        token=None,
        refresh_token=os.environ["YT_REFRESH_TOKEN"],
        token_uri="https://oauth2.googleapis.com/token",
        client_id=os.environ["YT_CLIENT_ID"],
        client_secret=os.environ["YT_CLIENT_SECRET"],
        scopes=["https://www.googleapis.com/auth/youtube.upload"],
    )
    youtube = build("youtube", "v3", credentials=creds)

    body = {
        "snippet": {
            "title": meta["title"][:100],
            "description": meta["description"],
            "tags": meta["tags"],
            "categoryId": "22",
        },
        "status": {
            "privacyStatus": "public",  # Langsung tayang publik tanpa persetujuan
            "selfDeclaredMadeForKids": False,
        },
    }

    media = MediaFileUpload(OUTPUT_MP4, mimetype="video/mp4", resumable=True)
    req = youtube.videos().insert(part="snippet,status", body=body, media_body=media)
    res = req.execute()
    print(f"BERHASIL UPLOAD PUBLIK! Video ID: {res['id']}")
    print(f"URL: https://youtube.com/shorts/{res['id']}")


if __name__ == "__main__":
    meta = load_payload()
    render_video()
    upload_to_youtube(meta)

"""Delete posted videos: python -m mbah.takedown youtube:<id> facebook:<id> ..."""
import sys

import requests

from . import publish


def main(targets):
    ok = True
    for t in targets:
        plat, vid = t.split(":", 1)
        if plat == "youtube":
            r = requests.delete("https://www.googleapis.com/youtube/v3/videos", params={"id": vid},
                                headers={"Authorization": f"Bearer {publish._yt_token()}"}, timeout=60)
        elif plat == "facebook":
            r = requests.delete(f"{publish.GRAPH}/{vid}", params={"access_token": publish._page_token()}, timeout=60)
        else:
            print("platform tidak dikenal", t); ok = False; continue
        print(t, r.status_code, r.text[:400])
        ok &= r.status_code < 300
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main(sys.argv[1:])

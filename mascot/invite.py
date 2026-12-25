"""招待の秘密を作る道具。秘密はリポジトリの外の設定ファイル（MASCOT_SECRETS、既定 ~/techgare-mascot-private/secrets.json）に置く。

  python3 invite.py new --entrance https://<名前>.ts.net   全部（招待、管理、署名の鍵）を作る。前の札はすべて使えなくなる
  python3 invite.py invite                                 招待の合言葉だけ作り直す（メンバーの札が使えなくなる）
  python3 invite.py admin                                  管理の合言葉だけ作り直す（管理者の札が使えなくなる）
  python3 invite.py entrance https://<名前>.ts.net         入口のアドレスだけ変える
  python3 invite.py show                                   招待リンクと管理リンクを表示する

--page で部屋のページのアドレスを変えられる（既定は GitHub Pages）。--out <ファイル> を付けると、リンクを画面に出さず、
そのファイル（権限 600）に書く。リンクには合言葉が入っている。人に見せる場所、チャットの履歴、リポジトリに貼らない。
動いているサーバーは、ファイルが変わると1秒ほどで読み直す。"""
import argparse, base64, json, os, secrets, stat, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from server import SecretError, check_secrets, entrance  # noqa: E402

PAGE = "https://junfuguiwei031-cyber.github.io/virtual-techgare/"


def where():
    return Path(os.environ.get("MASCOT_SECRETS") or Path.home() / "techgare-mascot-private" / "secrets.json")


def code(): return secrets.token_urlsafe(32)


def save(path, data):
    """フォルダーは 700、ファイルは 600。書きかけのファイルが残らないよう、別の名前で書いてから置き換える。"""
    folder = path.parent
    if not folder.exists(): folder.mkdir(mode=0o700, parents=True)
    st = os.lstat(folder)
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise SystemExit(f"秘密のフォルダーの権限がゆるいか、持ち主が違います。chmod 700 {folder} をしてから、やり直してください。")
    tmp = folder / f".{path.name}.{secrets.token_hex(4)}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f: json.dump(data, f, indent=1); f.write("\n")
    os.replace(tmp, path)


def link(page, door, word, kind):
    pack = base64.urlsafe_b64encode(json.dumps({"u": door, "k": word}, separators=(",", ":")).encode()).rstrip(b"=").decode()
    return f"{page}?mascot#{kind}={pack}"


def show(data, out):
    door = data.get("entrance")
    if not door: print("入口のアドレスがまだありません。invite.py entrance <アドレス> で入れてください。"); return
    page = data.get("page") or PAGE
    text = (f"招待リンク（メンバーに渡す）:\n{link(page, door, data['invite'], 'join')}\n\n"
            f"管理リンク（管理する人だけ。渡さない）:\n{link(page, door, data['admin'], 'admin')}\n")
    if out:
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f: f.write(text)
        print(f"リンクを {out} に書きました（画面には出していません）")
    else: print(text, end="")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["new", "invite", "admin", "entrance", "show"])
    ap.add_argument("address", nargs="?", help="entrance のときの入口のアドレス")
    ap.add_argument("--entrance", help="new のときの入口のアドレス（https://<名前>.ts.net）")
    ap.add_argument("--page", help="部屋のページのアドレス（既定は GitHub Pages）")
    ap.add_argument("--out", help="リンクを画面でなく、このファイルに書く")
    ap.add_argument("--force", action="store_true", help="new で、今の秘密を上書きする")
    a = ap.parse_args()
    path = where()
    if a.page and not (a.page.startswith("https://") or a.page.startswith("http://127.0.0.1:") or a.page.startswith("http://localhost:")):
        raise SystemExit("--page は https:// のアドレス（試すときは http://127.0.0.1:N/）にしてください。")

    if a.what == "new":
        door = entrance(a.entrance or "")
        if not door: raise SystemExit("--entrance に https://<名前>.ts.net の形のアドレスを入れてください。")
        if path.exists() and not a.force: raise SystemExit("秘密はもうあります。全部作り直すときは --force を付けてください（入っている全員が入り直しになります）。")
        data = {"invite": code(), "admin": code(), "key": code(), "entrance": door, "page": a.page or PAGE}
        save(path, data)
        print(f"新しい秘密を作りました：{path}")
        return show(data, a.out)

    try: check_secrets(path)
    except SecretError as e: raise SystemExit(f"秘密のファイルを使えません：{e}")
    data = json.loads(path.read_text(encoding="utf-8"))
    if a.page: data["page"] = a.page
    if a.what in ("invite", "admin"):
        data[a.what] = code()
        print("招待の合言葉を作り直しました。前の招待リンクで入った人は、入り直しになります。" if a.what == "invite"
              else "管理の合言葉を作り直しました。前の管理リンクで入った人は、入り直しになります。")
    elif a.what == "entrance":
        door = entrance(a.address or "")
        if not door: raise SystemExit("https://<名前>.ts.net の形のアドレスを入れてください。")
        data["entrance"] = door
    if a.what != "show" or a.page: save(path, data)
    show(data, a.out)


if __name__ == "__main__":
    main()

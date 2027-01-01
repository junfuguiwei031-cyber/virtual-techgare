"""server.py の試験（標準の unittest だけ）。AIの返事のまね役を中で動かし、空いているポートで試す。
  python3 -m unittest -v test_server        （このフォルダーで）
試験用の秘密は MASCOT_TEST_DIR（なければ一時フォルダー）に作る。本番の秘密には触らない。"""
import base64, http.client, json, os, socket, subprocess, sys, tempfile, threading, time, unittest
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ.pop("TRIAL", None)
import server  # noqa: E402

ORIGIN = server.ROOM_ORIGIN
NOON = datetime(2026, 12, 25, 12, 0, 0, tzinfo=server.JST).timestamp()
CLOCK = [NOON]
server.now = lambda: CLOCK[0]


def at(h, m=0, s=0, day=25):
    return datetime(2026, 12, day, h, m, s, tzinfo=server.JST).timestamp()


# ---- AIのまね役 ----
MOCK = {"delay": 0.0, "fail": False, "health": True, "last": None, "calls": 0, "raw": None}


class MockAI(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def out(self, code, data):
        raw = json.dumps(data).encode()           # \uXXXX で送る（孤立サロゲートも送れる）
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(raw))); self.end_headers()
        self.wfile.write(raw)

    def do_GET(self): self.out(200 if MOCK["health"] else 503, {})

    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        MOCK["calls"] += 1
        MOCK["last"] = d["messages"][1:]
        time.sleep(MOCK["delay"])
        if MOCK["fail"]: return self.out(500, {})
        if MOCK["raw"] is not None: return self.out(200, {"choices": [{"message": {"content": MOCK["raw"]}}]})
        last = [m["content"] for m in d["messages"] if m["role"] == "user"][-1].split("\n")[-1]
        self.out(200, {"choices": [{"message": {"content": f"返事：{last}"}}]})


def free_dir():
    base = os.environ.get("MASCOT_TEST_DIR")
    if not base:
        work = Path.home() / "techgare-mascot-work" / "test-private"
        base = str(work / "unit") if work.is_dir() else tempfile.mkdtemp()
    p = Path(base); p.mkdir(parents=True, exist_ok=True); os.chmod(p, 0o700)
    return p


def write_json(path, data, mode=0o600):
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w") as f: f.write(data if isinstance(data, str) else json.dumps(data))
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def fresh():
    import secrets as s
    return {"invite": s.token_urlsafe(32), "admin": s.token_urlsafe(32), "key": s.token_urlsafe(32)}


DIR = free_dir()
(DIR / "ok").mkdir(exist_ok=True); os.chmod(DIR / "ok", 0o700)
PATH = DIR / "ok" / "secrets.json"


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ai = ThreadingHTTPServer(("127.0.0.1", 0), MockAI)
        threading.Thread(target=cls.ai.serve_forever, daemon=True).start()
        cls.sec = fresh()
        write_json(PATH, dict(cls.sec, entrance="https://room-test.example-tail.ts.net"))
        server.configure({"MASCOT_SECRETS": str(PATH), "OPEN_HOURS": "7-22", "PORT": "0",
                          "AI_URL": f"http://127.0.0.1:{cls.ai.server_address[1]}/v1/chat/completions"})
        server.READ_LIMIT = 2
        cls.httpd = server.serve(port=0)
        cls.port = server.PORT = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown(); cls.httpd.server_close(); cls.ai.shutdown(); cls.ai.server_close()

    def setUp(self):
        for name in ("rest.json", "board.json", "chat.json"):
            for p in PATH.parent.glob(f"*{name}*"): p.unlink()
        CLOCK[0] = NOON
        MOCK.update(delay=0.0, fail=False, health=True, last=None, calls=0, raw=None)
        server.HEALTH.update(ok=None, at=0)
        server.reset()
        write_json(PATH, dict(self.sec, entrance="https://room-test.example-tail.ts.net"))
        self.reload()

    def reload(self):
        server.SECRETS.checked = 0
        server.SECRETS.get()

    def call(self, method, path, body=None, token=None, headers=None, raw=None):
        h = {"Host": f"127.0.0.1:{self.port}", "Origin": ORIGIN}
        if body is not None or raw is not None: h["Content-Type"] = "application/json"
        if token: h["Authorization"] = f"Bearer {token}"
        h.update(headers or {})
        h = {k: v for k, v in h.items() if v is not None}
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        for k, v in h.items(): c.putheader(k, v)
        if data is not None: c.putheader("Content-Length", str(len(data)))
        c.endheaders(data)
        r = c.getresponse()
        text = r.read()
        c.close()
        try: d = json.loads(text) if text else None
        except ValueError: d = text
        return r.status, d, r

    def join(self, code=None, xff=None):
        s, d, _ = self.call("POST", "/join", {"code": code or self.sec["invite"]}, headers={"X-Forwarded-For": xff} if xff else None)
        self.assertEqual(s, 200, d)
        return d["token"]

    def say(self, token, text="こんにちは", name="たろう"):
        return self.call("POST", "/say", {"name": name, "text": text}, token)

    def log(self, token, after=0):
        s, d, _ = self.call("POST", "/log", {"after": after}, token)
        self.assertEqual(s, 200, d)
        return d


class TestPasses(Base):
    def test_join_and_talk(self):
        t = self.join()
        s, d, r = self.say(t)
        self.assertEqual(s, 200, d)
        self.assertEqual(d["who"], "ai")
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), ORIGIN)
        st = self.log(t)
        self.assertEqual([m["who"] for m in st["items"]], ["human", "ai"])
        self.assertEqual(st["role"], "member")
        # 札の番号や中の名前は、ほかのメンバーに返さない
        other = self.join()
        text = json.dumps(self.log(other))
        self.assertNotIn("sid", text)
        self.assertNotIn(t.split(".")[1], text)
        ident = json.loads(server.unb64(t.split(".")[1]))["i"]
        self.assertNotIn(ident, text)
        self.assertEqual(set(self.log(other)["items"][0]), {"id", "who", "name", "text"})

    def test_admin_join(self):
        t = self.join(self.sec["admin"])
        self.assertEqual(self.log(t)["role"], "admin")

    def test_no_token(self):
        for path, body in [("/log", {"after": 0}), ("/say", {"text": "x"}), ("/admin/delete", {"id": 1}), ("/admin/block", {"id": 1}), ("/admin/pause", {"on": True})]:
            s, d, _ = self.call("POST", path, body)
            self.assertEqual(s, 401, path)
        s, _, _ = self.call("GET", "/log?after=0")
        self.assertEqual(s, 401)
        # Origin がなくても、札がなければ何もできない
        s, _, _ = self.call("POST", "/say", {"text": "x"}, headers={"Origin": None})
        self.assertEqual(s, 401)
        # 札を URL に入れても使わない
        t = self.join()
        s, _, _ = self.call("GET", f"/log?after=0&token={t}")
        self.assertEqual(s, 401)

    def test_tampered(self):
        t = self.join()
        v, body, sig = t.split(".")
        data = json.loads(server.unb64(body)); data["r"] = "a"
        forged = f"v1.{server.b64(json.dumps(data).encode())}.{sig}"
        bad_sig = f"{v}.{body}.{sig[:-2]}{'AA' if sig[-2:] != 'AA' else 'BB'}"
        for x in [forged, bad_sig, t + "x", "v1..", "v2." + body + "." + sig, "garbage", "a" * 500, f"v1.{body}"]:
            s, _, _ = self.call("POST", "/log", {"after": 0}, x)
            self.assertEqual(s, 401, x[:20])
        s, _, _ = self.call("POST", "/log", {"after": 0}, headers={"Authorization": f"Basic {t}"})
        self.assertEqual(s, 401)
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t)[0], 200)

    def test_expired(self):
        t = self.join()
        CLOCK[0] = NOON + 30 * 86400 + 1
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t)[0], 401)
        CLOCK[0] = NOON + 29 * 86400
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t)[0], 200)

    def test_regenerated(self):
        member, admin = self.join(), self.join(self.sec["admin"])
        old = dict(self.sec)
        # 招待だけ作り直す：メンバーの札は使えず、管理者の札は使える
        self.sec["invite"] = fresh()["invite"]
        write_json(PATH, dict(self.sec, entrance="https://room-test.example-tail.ts.net")); self.reload()
        self.assertEqual(self.call("POST", "/log", {"after": 0}, member)[0], 401)
        self.assertEqual(self.call("POST", "/log", {"after": 0}, admin)[0], 200)
        self.assertEqual(self.call("POST", "/join", {"code": old["invite"]})[0], 403)
        member2 = self.join()
        # 管理だけ作り直す
        self.sec["admin"] = fresh()["admin"]
        write_json(PATH, dict(self.sec, entrance="https://room-test.example-tail.ts.net")); self.reload()
        self.assertEqual(self.call("POST", "/log", {"after": 0}, admin)[0], 401)
        self.assertEqual(self.call("POST", "/log", {"after": 0}, member2)[0], 200)
        # 全部作り直す
        self.sec.update(fresh())
        write_json(PATH, dict(self.sec, entrance="https://room-test.example-tail.ts.net")); self.reload()
        self.assertEqual(self.call("POST", "/log", {"after": 0}, member2)[0], 401)

    def test_member_cannot_admin(self):
        t = self.join()
        self.say(t)
        for path, body in [("/admin/delete", {"id": 1}), ("/admin/block", {"id": 1}), ("/admin/pause", {"on": True})]:
            self.assertEqual(self.call("POST", path, body, t)[0], 403, path)
        self.assertEqual(len(self.log(t)["items"]), 2)
        self.assertFalse(self.log(t)["paused"])

    def test_secrets_broken_while_running(self):
        t = self.join()
        os.chmod(PATH, 0o644); self.reload()
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t)[0], 503)
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]})[0], 503)
        os.chmod(PATH, 0o600); self.reload()
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t)[0], 200)
        write_json(PATH, "{broken"); self.reload()
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t)[0], 503)


class TestLimits(Base):
    def test_wrong_codes(self):
        src = "203.0.113.7"
        for i in range(server.JOIN_BAD_SRC[0]):
            self.assertEqual(self.call("POST", "/join", {"code": f"wrong{i}"}, headers={"X-Forwarded-For": src})[0], 403)
        # 締め出されたあとは、正しい合言葉でも、時間がたつまで受け付けない
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"X-Forwarded-For": src})[0], 429)
        # 偽の X-Forwarded-For を前に足しても、中継が付けた最後の値で数える
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"X-Forwarded-For": f"198.51.100.1, {src}"})[0], 429)
        # ほかの接続元（同じ Wi-Fi でない人）は入れる
        self.join(xff="203.0.113.8")
        # 10分たてば、また入れる
        CLOCK[0] += server.JOIN_BAD_SRC[1] + 1
        self.join(xff=src)

    def test_fake_forwarded_for(self):
        # 中継が付けた最後の値を変えずに、前の値だけ変えても、別の人にはならない
        src = "203.0.113.9"
        for i in range(server.JOIN_BAD_SRC[0]):
            self.call("POST", "/join", {"code": "x"}, headers={"X-Forwarded-For": f"10.0.0.{i}, {src}"})
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"X-Forwarded-For": f"10.9.9.9, {src}"})[0], 429)
        # 2つ目のヘッダーを足しても、最後のヘッダーの最後の値を使う
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        body = json.dumps({"code": self.sec["invite"]}).encode()
        c.putrequest("POST", "/join", skip_host=True)
        for k, v in [("Host", f"127.0.0.1:{self.port}"), ("Content-Type", "application/json"), ("X-Forwarded-For", "10.1.1.1"), ("X-Forwarded-For", src), ("Content-Length", str(len(body)))]:
            c.putheader(k, v)
        c.endheaders(body)
        self.assertEqual(c.getresponse().status, 429)
        # 壊れた値は、まとめて1つの接続元として数える（すり抜けに使えない）
        for i in range(server.JOIN_BAD_SRC[0]):
            self.call("POST", "/join", {"code": "x"}, headers={"X-Forwarded-For": f"not-an-ip-{i}"})
        self.assertEqual(self.call("POST", "/join", {"code": "x"}, headers={"X-Forwarded-For": "still-bad"})[0], 429)
        # 接続元はメモリの中だけで、返事に出ない
        self.assertNotIn(src, json.dumps(self.log(self.join(xff="203.0.113.10"))))

    def test_wrong_codes_global(self):
        n, span = server.JOIN_BAD_ALL
        for i in range(n):
            self.call("POST", "/join", {"code": "x"}, headers={"X-Forwarded-For": f"192.0.2.{i % 250}"} if i % 10 else {"X-Forwarded-For": f"198.18.{i // 250}.{i % 250}"})
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"X-Forwarded-For": "198.51.100.200"})[0], 429)

    def test_issue_limit(self):
        n = server.JOIN_NEW_SRC[0]
        for _ in range(n): self.join(xff="203.0.113.50")
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"X-Forwarded-For": "203.0.113.50"})[0], 429)
        self.join(xff="203.0.113.51")

    def test_issue_limit_global(self):
        n = server.JOIN_NEW_ALL[0]
        for i in range(n): self.join(xff=f"198.18.{i // 50}.{i % 50}")
        self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"X-Forwarded-For": "198.51.100.77"})[0], 429)

    def test_per_minute_and_day(self):
        t = self.join()
        for day_i in range(server.PER_DAY):
            if day_i and day_i % server.PER_MINUTE == 0:
                self.assertEqual(self.say(t)[0], 429)      # 1分に6回目
                CLOCK[0] += 61
            self.assertEqual(self.say(t, f"q{day_i}")[0], 200)
        CLOCK[0] += 61
        s, d, _ = self.say(t)
        self.assertEqual(s, 429)
        self.assertIn("今日", d["error"])
        other = self.join()
        self.assertEqual(self.say(other)[0], 200)
        CLOCK[0] = at(9, day=26)                           # 次の日
        self.assertEqual(self.say(t)[0], 200)

    def test_global_day(self):
        tokens = [self.join() for _ in range(server.ALL_DAY // server.PER_DAY + 1)]
        sent = 0
        for t in tokens[:-1]:
            for i in range(server.PER_DAY):
                if i and i % server.PER_MINUTE == 0: CLOCK[0] += 61
                self.assertEqual(self.say(t, "x")[0], 200); sent += 1
            CLOCK[0] += 61
        self.assertEqual(sent, server.ALL_DAY)
        s, d, _ = self.say(tokens[-1])
        self.assertEqual(s, 429)
        self.assertIn("部屋の会話がいっぱい", d["error"])

    def test_queue(self):
        MOCK["delay"] = 0.8
        tokens = [self.join() for _ in range(9)]
        out = []
        def go(t): out.append(self.say(t)[0])
        th = [threading.Thread(target=go, args=(t,)) for t in tokens]
        for x in th: x.start(); time.sleep(0.02)
        for x in th: x.join()
        self.assertEqual(out.count(200), server.QUEUE, out)
        self.assertEqual(out.count(429), 9 - server.QUEUE, out)


class TestInput(Base):
    def test_origin_and_host(self):
        t = self.join()
        for o in ["https://evil.example", "null", "http://127.0.0.1:8093", ORIGIN + ".evil.example", "https://junfuguiwei031-cyber.github.io.evil"]:
            s, _, r = self.call("POST", "/log", {"after": 0}, t, headers={"Origin": o})
            self.assertEqual(s, 403, o)
            self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))
            self.assertEqual(self.call("OPTIONS", "/say", headers={"Origin": o, "Access-Control-Request-Method": "POST"})[0], 403, o)
        for h in ["evil.example", "127.0.0.1", f"127.0.0.1:{self.port + 1}", "other.example-tail.ts.net"]:
            self.assertEqual(self.call("POST", "/log", {"after": 0}, t, headers={"Host": h})[0], 403, h)
            self.assertEqual(self.call("POST", "/join", {"code": self.sec["invite"]}, headers={"Host": h})[0], 403, h)
        # 設定ファイルの入口の名前と localhost は使える
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t, headers={"Host": "room-test.example-tail.ts.net"})[0], 200)
        self.assertEqual(self.call("POST", "/log", {"after": 0}, t, headers={"Host": f"localhost:{self.port}"})[0], 200)
        # 許した Origin の、送る前の問い合わせ
        s, _, r = self.call("OPTIONS", "/log", headers={"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
        self.assertEqual(s, 204)
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), ORIGIN)
        self.assertIn("Authorization", r.getheader("Access-Control-Allow-Headers"))
        self.assertNotEqual(r.getheader("Access-Control-Allow-Origin"), "*")

    def test_no_files(self):
        t = self.join()
        for p in ["/", "/index.html", "/server.py", "/knowledge.md", "/../secrets.json", "/admin", "/clear"]:
            s, d, _ = self.call("GET", p, token=t)
            self.assertIn(s, (403, 404, 405), p)
            self.assertNotIn(b"<html", json.dumps(d).encode())
        self.assertEqual(self.call("POST", "/clear", {}, t)[0], 404)

    def test_big_and_bad_json(self):
        t = self.join()
        self.assertEqual(self.call("POST", "/say", raw=b'{"text":"' + b"a" * 3000 + b'"}', token=t)[0], 413)
        for raw in [b"[]", b"null", b"42", b'"text"', b"[" * 1000 + b"]" * 1000, b'{"a":' * 300 + b"1" + b"}" * 300, b"{bad", b"\xff\xfe", b'{"text": ["x"]}', b'{"text": null}', b'{"text": {"a": 1}}', b'{"text": 5}']:
            s, _, _ = self.call("POST", "/say", raw=raw, token=t)
            self.assertEqual(s, 400, raw[:20])
        for raw in [b'{"after": "1"}', b'{"after": true}', b'{"after": -1}', b'{"after": 1.5}', b"[]"]:
            self.assertEqual(self.call("POST", "/log", raw=raw, token=t)[0], 400, raw)
        admin = self.join(self.sec["admin"])
        for raw in [b'{"id": "1"}', b'{"id": true}', b'{"id": null}', b'{"id": [1]}']:
            self.assertEqual(self.call("POST", "/admin/delete", raw=raw, token=admin)[0], 400, raw)
        self.assertEqual(self.call("POST", "/admin/pause", raw=b'{"on": 1}', token=admin)[0], 400)
        self.assertEqual(self.call("POST", "/join", raw=b'{"code": ["x"]}')[0], 403)
        self.assertEqual(self.call("POST", "/join", raw=b"[]")[0], 400)
        # Content-Type が違う、Content-Length がない
        self.assertEqual(self.call("POST", "/say", raw=b"{}", token=t, headers={"Content-Type": "text/plain"})[0], 415)
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.putrequest("POST", "/say", skip_host=True)
        for k, v in [("Host", f"127.0.0.1:{self.port}"), ("Authorization", f"Bearer {t}"), ("Content-Type", "application/json"), ("Transfer-Encoding", "chunked")]: c.putheader(k, v)
        c.endheaders(b"2\r\n{}\r\n0\r\n\r\n")
        self.assertEqual(c.getresponse().status, 411)
        # 予期しないエラーで、中の情報を返さない
        real = server.ROOM.state
        server.ROOM.state = lambda *a: 1 / 0
        try:
            s, d, _ = self.call("POST", "/log", {"after": 0}, t)
            self.assertEqual(s, 500)
            self.assertNotIn("Division", json.dumps(d)); self.assertNotIn("Traceback", json.dumps(d))
        finally: server.ROOM.state = real

    def stalled(self, data):
        s = socket.create_connection(("127.0.0.1", self.port))
        s.sendall(data)
        t = time.time()
        s.settimeout(10)
        try: got = s.recv(100)
        except (ConnectionResetError, socket.timeout): got = b"reset"
        s.close()
        return time.time() - t, got

    def test_stalled_connections(self):
        # ヘッダーを送り終えない
        took, got = self.stalled(f"POST /say HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nX-Slow: ".encode())
        self.assertLess(took, server.READ_LIMIT + 3)
        self.assertNotIn(b"200", got)
        # 本文を送り終えない
        took, got = self.stalled(f"POST /join HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{{\"co".encode())
        self.assertLess(took, server.READ_LIMIT + 3)
        self.assertNotIn(b"200", got)
        # 1バイトずつゆっくり送り続けても、READ_LIMIT で切られる
        s = socket.create_connection(("127.0.0.1", self.port)); s.settimeout(1)
        t, closed = time.time(), False
        head = f"GET /log HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nX-A: ".encode()
        for i in range(40):
            try:
                s.sendall(head[i:i + 1] if i < len(head) else b"a")
                if s.recv(1) == b"": closed = True; break
            except socket.timeout: pass
            except OSError: closed = True; break
        s.close()
        self.assertTrue(closed)
        self.assertLess(time.time() - t, server.READ_LIMIT + 4)

    def test_connection_cap(self):
        socks = [socket.create_connection(("127.0.0.1", self.port)) for _ in range(server.MAX_CONN)]
        time.sleep(0.3)
        extra = socket.create_connection(("127.0.0.1", self.port)); extra.settimeout(3)
        self.assertIn(b"503", extra.recv(100))
        extra.close()
        for s in socks: s.close()
        time.sleep(0.5)
        self.assertEqual(self.call("POST", "/join", {"code": "x"})[0], 403)   # 空けば、また受ける


class TestAdmin(Base):
    def test_delete(self):
        a, m = self.join(self.sec["admin"]), self.join()
        self.say(m, "ひみつの話", "じろう"); self.say(m, "ふつうの話")
        items = self.log(m)["items"]
        q = items[0]["id"]
        self.assertEqual(self.call("POST", "/admin/delete", {"id": items[1]["id"]}, a)[0], 200)   # 返事を指しても、質問ごと消える
        st = self.log(m)
        self.assertEqual([x["text"] for x in st["items"]], ["ふつうの話", "返事：たろうふつうの話"])
        self.assertEqual(sorted(st["gone"]), [q, items[1]["id"]])
        after = self.log(m, after=items[-1]["id"])                  # 前に受け取った人にも、消えたことが伝わる
        self.assertEqual(sorted(after["gone"]), [q, items[1]["id"]])
        self.say(m, "次の話")
        self.assertNotIn("ひみつ", json.dumps(MOCK["last"], ensure_ascii=False))   # AIに渡す会話からも消える
        self.assertIn("ふつうの話", json.dumps(MOCK["last"], ensure_ascii=False))
        self.assertEqual(self.call("POST", "/admin/delete", {"id": q}, a)[0], 404)

    def test_delete_while_thinking(self):
        a, m = self.join(self.sec["admin"]), self.join()
        MOCK["delay"] = 1.0
        out = []
        th = threading.Thread(target=lambda: out.append(self.say(m, "消される質問")))
        th.start(); time.sleep(0.4)
        q = self.log(a)["items"][0]["id"]
        self.assertEqual(self.call("POST", "/admin/delete", {"id": q}, a)[0], 200)
        th.join()
        self.assertEqual(self.log(m)["items"], [])                  # 考えていた返事も出ない

    def test_block(self):
        a, bad, good = self.join(self.sec["admin"]), self.join(), self.join()
        self.say(bad, "わるい話")
        q = self.log(a)["items"][0]["id"]
        self.assertEqual(self.call("POST", "/admin/block", {"id": q}, a)[0], 200)
        self.assertEqual(self.say(bad)[0], 403)
        self.assertEqual(self.say(good)[0], 200)
        self.assertEqual(self.call("POST", "/log", {"after": 0}, bad)[0], 200)   # 見ることはできる
        self.assertEqual(self.call("POST", "/admin/block", {"id": 999}, a)[0], 404)

    def test_pause(self):
        a, m = self.join(self.sec["admin"]), self.join()
        self.assertEqual(self.call("POST", "/admin/pause", {"on": True}, a)[0], 200)
        self.assertTrue(self.log(m)["paused"])
        s, d, _ = self.say(m)
        self.assertEqual(s, 503); self.assertIn("止めて", d["error"])
        self.assertEqual(self.say(a)[0], 503)
        self.assertEqual(self.call("POST", "/admin/pause", {"on": False}, a)[0], 200)
        self.assertFalse(self.log(m)["paused"])
        self.assertEqual(self.say(m)[0], 200)

    def test_night(self):
        m = self.join()
        self.say(m, "昼の話")
        CLOCK[0] = at(21, 59, 59)
        MOCK["delay"] = 1.2
        out = []
        th = threading.Thread(target=lambda: out.append(self.say(m, "夜の前の質問")))
        th.start(); time.sleep(0.3)
        CLOCK[0] = at(22, 0, 5)
        self.assertEqual(self.say(self.join())[0], 503)              # 夜は受けない
        st = self.log(m)
        self.assertTrue(st["busy"]); self.assertFalse(st["open"])
        th.join()
        self.assertEqual(out[0][0], 200)                             # 夜の前に受けた質問には答えきる
        st = self.log(m)
        self.assertEqual(st["items"][-1]["text"], "返事：たろう夜の前の質問")
        CLOCK[0] += server.GRACE + 1
        st = self.log(m)
        self.assertEqual(st["items"], [])                            # 全部消える
        self.assertEqual(st["first"], st["last"] + 1)
        CLOCK[0] = at(6, 59, 0, day=26)
        self.assertEqual(self.say(m)[0], 503)
        CLOCK[0] = at(7, 0, 0, day=26)                               # 朝に再開する
        self.assertEqual(self.say(m, "朝の話")[0], 200)
        self.assertEqual([x["text"] for x in self.log(m)["items"]], ["朝の話", "返事：たろう朝の話"])
        self.assertNotIn("昼の話", json.dumps(MOCK["last"], ensure_ascii=False))

    def test_ai_down(self):
        m = self.join()
        MOCK["fail"] = True
        s, d, _ = self.say(m)
        self.assertEqual(s, 200); self.assertEqual(d["who"], "note")
        MOCK.update(fail=False, health=False); server.HEALTH.update(ok=None, at=0)
        self.assertFalse(self.log(m)["ai"])


BAD_TEXT = [
    ("lone high surrogate", b'"\\ud83d"'),
    ("lone low surrogate", b'"a\\ude00b"'),
    ("reversed pair", b'"\\ude00\\ud83d"'),
]


class TestText(Base):
    """名前と質問の文字。孤立サロゲート、制御文字、向きを変える記号、なりすまし。"""
    def raw_say(self, token, name_json, text_json):
        return self.call("POST", "/say", raw=b'{"name": ' + name_json + b', "text": ' + text_json + b'}', token=token)

    def assertClean(self, value):
        value.encode("utf-8")                                        # 孤立サロゲートがあると、ここで失敗する
        for ch in value:
            self.assertFalse(0xD800 <= ord(ch) <= 0xDFFF, repr(value))
            self.assertFalse(ord(ch) < 0x20 or 0x7F <= ord(ch) < 0xA0, repr(value))
            self.assertNotIn(ord(ch), [*range(0x202A, 0x202F), *range(0x2066, 0x206A)], repr(value))

    def test_lone_surrogates(self):
        t, other = self.join(), self.join()
        for label, bad in BAD_TEXT:
            CLOCK[0] += 61
            s, d, _ = self.raw_say(t, bad, b'"q ' + bad[1:-1] + b' end"')
            self.assertEqual(s, 200, label)
            st = self.log(other)                                     # ほかの人の /log が壊れない
            for m in st["items"]: self.assertClean(m["name"]); self.assertClean(m["text"])
        self.assertEqual(self.log(other)["items"][0]["name"], "ゲスト")   # 名前が何も残らなければゲスト
        self.assertEqual(self.log(other)["items"][2]["name"], "ab")
        # 質問が孤立サロゲートだけなら、空の質問として断る
        self.assertEqual(self.raw_say(t, b'"x"', b'"\\ud83d"')[0], 400)
        self.assertNotIn("\ud83d", json.dumps(MOCK["last"]))     # AIにも渡さない

    def test_ai_reply_surrogate(self):
        t = self.join()
        MOCK["raw"] = "こん" + chr(0xD83D) + "にちは" + chr(0x202E) + "です" + chr(7) + "。😀"
        s, d, _ = self.say(t)
        self.assertEqual(s, 200)
        self.assertEqual(d["text"], "こんにちはです。😀")
        self.assertEqual(self.log(self.join())["items"][-1]["text"], "こんにちはです。😀")

    def test_join_surrogate(self):
        s, d, _ = self.call("POST", "/join", raw=b'{"code": "\\ud83d' + self.sec["invite"][1:].encode() + b'"}', headers={"X-Forwarded-For": "203.0.113.70"})
        self.assertEqual(s, 403)
        self.assertEqual(len(server.JOIN["bad_src"].hits.get("203.0.113.70", [])), 1)   # 間違いとして数える

    def test_control_and_bidi(self):
        t, other = self.join(), self.join()
        name = "た\x00ろ\u202eう\u2066\x07"
        text = "a\x01b\u202ac\u202bd\u202ce\u202df\u202eg\u2066h\u2067i\u2068j\u2069k\u200el\u200fm\x7fn\x9bo"
        s, d, _ = self.call("POST", "/say", {"name": name, "text": text}, t)
        self.assertEqual(s, 200)
        q = self.log(other)["items"][0]
        self.assertEqual(q["name"], "たろう")
        self.assertEqual(q["text"], "abcdefghijklmno")
        # 絵文字をつなぐ U+200D は残す
        CLOCK[0] += 61
        family = "👨\u200d👩\u200d👧"
        self.call("POST", "/say", {"name": "家族" + family, "text": "絵文字" + family}, t)
        items = self.log(other)["items"]
        self.assertEqual(items[-2]["text"], "絵文字" + family); self.assertEqual(items[-2]["name"], "家族" + family)

    def test_impersonate(self):
        t, other = self.join(), self.join()
        for i, name in enumerate(["マスコット", " マスコット ", "ﾏｽｺｯﾄ", "マ ス コ ッ ト", "マスコット\u200b", "マス\u200dコット", "\u202eマスコット", "マスコット\ufe0f", "マ\u3000スコット", "【マスコット】"]):
            CLOCK[0] += 61
            self.assertEqual(self.call("POST", "/say", {"name": name, "text": f"q{i}"}, t)[0], 200, name)
            self.assertEqual(self.log(other)["items"][-2]["name"], "ゲスト", repr(name))
        CLOCK[0] += 61
        self.say(t, "ok", "マスコット好き")
        self.assertEqual(self.log(other)["items"][-2]["name"], "マスコット好き")

    def test_trial(self):
        """TRIAL=1 でも同じように取り除く。"""
        port = free_port()
        env = dict(os.environ, TRIAL="1", PORT=str(port), OPEN_HOURS="always", PYTHONDONTWRITEBYTECODE="1",
                   AI_URL=f"http://127.0.0.1:{self.ai.server_address[1]}/v1/chat/completions")
        p = subprocess.Popen([sys.executable, str(HERE / "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            for _ in range(50):
                try: socket.create_connection(("127.0.0.1", port)).close(); break
                except OSError: time.sleep(0.1)
            def req(method, path, raw=None):
                c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                c.request(method, path, raw, {"Host": f"127.0.0.1:{port}", "Content-Type": "application/json"})
                r = c.getresponse(); return r.status, r.read()
            s, _ = req("POST", "/say", b'{"name": "\\ud83d\u202e\\u0007\u30de\u30b9\u30b3\u30c3\u30c8", "text": "a\\ud83d\\u202eb\\u0001c", "from": "x"}'.replace(b"\u30de\u30b9\u30b3\u30c3\u30c8", "マスコット".encode("unicode_escape")))
            self.assertEqual(s, 200)
            for path in ["/log", "/log?after=0"]:
                s, body = req("GET", path)
                self.assertEqual(s, 200, path)
                data = json.loads(body)
                items = data if isinstance(data, list) else data["items"]
                self.assertEqual(items[0]["name"], "ゲスト")
                self.assertEqual(items[0]["text"], "abc")
        finally: p.terminate(); p.wait(5); p.stdout.close(); p.stderr.close()


class TestStartup(unittest.TestCase):
    """秘密のファイルがない、壊れている、権限がゆるいときは、起動しない。"""
    def start(self, path, extra=None):
        env = dict(os.environ, MASCOT_SECRETS=str(path), PORT="0", PYTHONDONTWRITEBYTECODE="1", **(extra or {}))
        env.pop("TRIAL", None)
        return subprocess.run([sys.executable, str(HERE / "server.py")], env=env, capture_output=True, text=True, timeout=5)

    def case(self, name, data=None, file_mode=0o600, dir_mode=0o700):
        d = DIR / name; d.mkdir(exist_ok=True); os.chmod(d, 0o700)
        if data is not None: write_json(d / "secrets.json", data, file_mode)
        os.chmod(d, dir_mode)
        return d / "secrets.json"

    def test_refuses(self):
        good = fresh()
        cases = {
            "none": self.case("none"),
            "file644": self.case("file644", good, 0o644),
            "file640": self.case("file640", good, 0o640),
            "dir755": self.case("dir755", good, 0o600, 0o755),
            "broken": self.case("broken", "{not json"),
            "list": self.case("list", "[]"),
            "short": self.case("short", dict(good, invite="short")),
            "missing": self.case("missing", {"invite": good["invite"], "admin": good["admin"]}),
            "same": self.case("same", dict(good, admin=good["invite"])),
            "door": self.case("door", dict(good, entrance="https://evil.example")),
        }
        for name, path in cases.items():
            r = self.start(path)
            self.assertNotEqual(r.returncode, 0, name)
            self.assertIn("起動しません", r.stderr, name)
            for v in good.values(): self.assertNotIn(v, r.stdout + r.stderr, name)
        os.chmod(DIR / "dir755", 0o700)

    def test_trial_needs_no_secrets(self):
        port = free_port()
        env = dict(os.environ, TRIAL="1", PORT=str(port), MASCOT_SECRETS=str(DIR / "none" / "secrets.json"), PYTHONDONTWRITEBYTECODE="1")
        p = subprocess.Popen([sys.executable, str(HERE / "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            for _ in range(50):
                try: socket.create_connection(("127.0.0.1", port)).close(); break
                except OSError: time.sleep(0.1)
            def get(host, origin=None):
                c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                c.request("GET", "/log?after=0", headers={"Host": host, **({"Origin": origin} if origin else {})})
                return c.getresponse().status
            self.assertEqual(get(f"127.0.0.1:{port}"), 200)
            self.assertEqual(get(f"localhost:{port}"), 200)
            self.assertEqual(get(f"localhost:{port}", "http://localhost:8093"), 200)
            self.assertEqual(get("room-test.example-tail.ts.net"), 403)
            self.assertEqual(get(f"127.0.0.1:{port}", "https://evil.example"), 403)
            self.assertEqual(get(f"127.0.0.1:{port}", ORIGIN), 403)          # 試作は公開のページから使えない
        finally: p.terminate(); p.wait(5); p.stdout.close(); p.stderr.close()

    def test_no_secrets_in_output(self):
        sec = fresh()
        path = self.case("run", dict(sec, entrance=f"http://127.0.0.1:1"))
        port = free_port()
        env = dict(os.environ, PORT=str(port), MASCOT_SECRETS=str(path), PYTHONDONTWRITEBYTECODE="1", AI_URL="http://127.0.0.1:9/v1/chat/completions")
        env.pop("TRIAL", None)
        p = subprocess.Popen([sys.executable, str(HERE / "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            for _ in range(50):
                try: socket.create_connection(("127.0.0.1", port)).close(); break
                except OSError: time.sleep(0.1)
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            c.request("POST", "/join", json.dumps({"code": sec["invite"]}), {"Host": f"127.0.0.1:{port}", "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.99"})
            token = json.loads(c.getresponse().read())["token"]
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            c.request("POST", "/say", json.dumps({"text": "ログに出ない質問"}), {"Host": f"127.0.0.1:{port}", "Content-Type": "application/json", "Authorization": f"Bearer {token}"})
            c.getresponse().read()
        finally:
            p.terminate(); out, err = p.communicate(timeout=5)
        for v in [*sec.values(), token, "203.0.113.99", "ログに出ない質問"]: self.assertNotIn(v, out + err)


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    return port


class TestInviteTool(unittest.TestCase):
    def run_tool(self, path, *args):
        env = dict(os.environ, MASCOT_SECRETS=str(path), PYTHONDONTWRITEBYTECODE="1")
        return subprocess.run([sys.executable, str(HERE / "invite.py"), *args], env=env, capture_output=True, text=True, timeout=10)

    def test_tool(self):
        folder = DIR / "tool"; folder.mkdir(exist_ok=True); os.chmod(folder, 0o700)
        path, links = folder / "secrets.json", folder / "links.txt"
        r = self.run_tool(path, "new", "--entrance", "https://evil.example")
        self.assertNotEqual(r.returncode, 0)
        r = self.run_tool(path, "new", "--entrance", "https://room-test.example-tail.ts.net", "--out", str(links), "--force")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        self.assertEqual(os.stat(folder).st_mode & 0o777, 0o700)
        self.assertEqual(os.stat(links).st_mode & 0o777, 0o600)
        first = json.loads(path.read_text())
        for v in (first["invite"], first["admin"], first["key"]): self.assertNotIn(v, r.stdout + r.stderr)   # --out なら画面に出さない
        text = links.read_text()
        packs = [line.split("#", 1)[1] for line in text.splitlines() if "?mascot#" in line]
        self.assertEqual([p.split("=", 1)[0] for p in packs], ["join", "admin"])
        got = json.loads(base64.urlsafe_b64decode(packs[0].split("=", 1)[1] + "=="))
        self.assertEqual(got, {"u": "https://room-test.example-tail.ts.net", "k": first["invite"]})
        self.assertTrue(text.splitlines()[1].startswith("https://junfuguiwei031-cyber.github.io/virtual-techgare/?mascot#join="))
        self.assertNotEqual(self.run_tool(path, "new", "--entrance", "https://room-test.example-tail.ts.net").returncode, 0)   # --force がないと上書きしない
        self.assertEqual(self.run_tool(path, "invite", "--out", str(links)).returncode, 0)
        second = json.loads(path.read_text())
        self.assertNotEqual(second["invite"], first["invite"]); self.assertEqual(second["admin"], first["admin"]); self.assertEqual(second["key"], first["key"])
        self.assertEqual(self.run_tool(path, "admin", "--out", str(links)).returncode, 0)
        third = json.loads(path.read_text())
        self.assertNotEqual(third["admin"], second["admin"]); self.assertEqual(third["invite"], second["invite"])
        self.assertTrue(all(len(third[k]) >= 43 for k in ("invite", "admin", "key")))
        self.assertEqual(server.check_secrets(path)["entrance"], "https://room-test.example-tail.ts.net")
        os.chmod(folder, 0o755)
        self.assertNotEqual(self.run_tool(path, "invite", "--out", str(links)).returncode, 0)
        os.chmod(folder, 0o700)


class Cards(unittest.TestCase):
    def test_copy(self):
        """部屋のカードの文章と、マスコットが読む写しが同じか。"""
        here = Path(__file__).resolve().parent
        self.assertEqual((here / "info.json").read_text(encoding="utf-8"), (here.parent / "info.json").read_text(encoding="utf-8"))


def HERE_NEWS():
    """何も起きていない時に、/here の返事に足される物。"""
    return {"mail": False, "juke": {"n": server.JUKE.n, "id": ""}}


class Here(Base):
    A, B = "aaaaaaaaaa", "bbbbbbbbbb"
    SPOT = "35,120,-340,90,7w"

    def here(self, token, spot=SPOT, tab=A): return self.call("POST", "/here", {"tab": tab, "s": spot}, token)

    def test_others_only(self):
        a, b = self.join(), self.join()
        self.assertEqual(self.here(a)[1], dict(HERE_NEWS(), people={}))
        s, d, _ = self.here(b, "00,0,0,0,1n")
        self.assertEqual((s, list(d["people"].values())), (200, [self.SPOT]))
        pid = next(iter(d["people"]))
        self.assertRegex(pid, r"^[0-9a-f]{10}$")
        self.assertNotIn(self.A, json.dumps(d))                      # 画面の番号も札の番号も返さない
        self.assertEqual(list(self.here(b)[1]["people"]), [pid])     # 番号は変わらない
        self.here(a, "")                                             # 席を外す
        self.assertEqual(self.here(b)[1]["people"], {})

    def test_needs_pass(self):
        self.assertEqual(self.here(None)[0], 401)
        self.assertEqual(self.call("GET", "/here", token=self.join())[0], 405)
        self.assertEqual(self.call("POST", "/here", {"tab": self.A, "s": ""}, self.join(), {"Origin": "https://evil.example"})[0], 403)

    def test_bad_shape(self):
        t = self.join()
        for spot in ("x", "35,1,2,3,4", "95,0,0,0,1n", "35,99999,0,0,1n", self.SPOT + "\n", self.SPOT + "<b>", "35,１,0,0,1n", 5, None, ["a"]):
            self.assertEqual(self.here(t, spot)[0], 400, spot)
        for tab in ("", "short", "A" * 10, "a" * 11, "aaaaaaaaa\n", 5, None): self.assertEqual(self.here(t, self.SPOT, tab)[0], 400, tab)

    def test_gone_and_night(self):
        a, b = self.join(), self.join()
        self.here(a); CLOCK[0] += 11
        self.assertEqual(len(self.here(b)[1]["people"]), 1)
        CLOCK[0] += 2
        self.assertEqual(self.here(b)[1]["people"], {})
        CLOCK[0] = NOON + 11 * 3600                                  # 夜でも、アバターは見える
        self.here(a); self.assertEqual(len(self.here(b)[1]["people"]), 1)

    def test_limits(self):
        a, b = self.join(), self.join()
        for c in "cdefg": self.here(a, tab=c * 10)
        self.assertEqual(len(self.here(b)[1]["people"]), server.HERE_TABS)
        n = 0
        while self.here(a)[0] == 200: n += 1; self.assertLess(n, 1000)
        self.assertEqual(n + 5, server.HERES)
        self.assertEqual(self.here(b)[0], 200)                       # ほかの人は巻き込まれない


class Post(Base):
    HERE = {"tab": "aaaaaaaaaa", "s": ""}
    SECRET = "ひみつの提案です"

    def setUp(self):
        for p in PATH.parent.glob("*posts.json*"): p.unlink()
        super().setUp()
        self.file = PATH.parent / "posts.json"

    def post(self, token, text=SECRET): return self.call("POST", "/post", {"text": text}, token)
    def mail(self, token): return self.call("POST", "/here", self.HERE, token)[1]["mail"]
    def posts(self, admin):
        s, d, _ = self.call("POST", "/admin/posts", {}, admin)
        self.assertEqual(s, 200, d)
        return d["posts"]

    def test_send_read_drop(self):
        a, b, boss = self.join(), self.join(), self.join(self.sec["admin"])
        self.assertIs(self.mail(b), False)
        self.assertEqual(self.post(a)[:2], (200, {"ok": True}))
        CLOCK[0] += 60; self.post(a, "二つめ\r\n\r\n\r\n\r\n  改行  つき")
        self.assertIs(self.mail(b), True)                            # ほかの人にも、届いていることは分かる
        got = self.posts(boss)
        self.assertEqual([(p["text"], p["read"]) for p in got], [("二つめ\n\n改行 つき", False), (self.SECRET, False)])   # 新しい順
        self.assertEqual(self.call("POST", "/admin/read", {"id": got[0]["id"]}, boss)[:2], (200, {"ok": True}))
        self.assertIs(self.mail(b), True)                            # まだ1件、読んでいない
        self.call("POST", "/admin/read", {"id": got[1]["id"]}, boss)
        self.assertIs(self.mail(b), False)
        CLOCK[0] += 60; self.post(b, "三つめ"); self.assertIs(self.mail(a), True)
        new = self.posts(boss)[0]["id"]
        self.assertGreater(new, got[0]["id"])
        self.assertEqual(self.call("POST", "/admin/drop", {"id": new}, boss)[0], 200)
        self.assertIs(self.mail(a), False)                           # 読んでいない提案を消しても、旗は下がる
        self.assertEqual(len(self.posts(boss)), 2)
        self.assertEqual(self.call("POST", "/admin/drop", {"id": new}, boss)[0], 404)
        self.assertEqual(self.call("POST", "/admin/read", {"id": 999}, boss)[0], 404)
        for bad in (0, -1, True, "1", None, 10**9): self.assertEqual(self.call("POST", "/admin/read", {"id": bad}, boss)[0], 400, bad)

    def test_only_admin_reads(self):
        a, b, boss = self.join(), self.join(), self.join(self.sec["admin"])
        self.post(a); pid = self.posts(boss)[0]["id"]
        for route in ("/admin/posts", "/admin/read", "/admin/drop"):
            self.assertEqual(self.call("POST", route, {"id": pid})[:2], (401, {"error": "招待リンクを開き直してください。"}))
            self.assertEqual(self.call("POST", route, {"id": pid}, b)[:2], (403, {}))
            self.assertEqual(self.call("GET", route, token=boss)[0], 405)
            self.assertEqual(self.call("POST", route, {"id": pid}, boss, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.post(None)[0], 401)
        self.assertEqual(len(self.posts(boss)), 1)
        self.assertEqual(self.call("POST", "/here", self.HERE, b)[1], dict(HERE_NEWS(), people={}, mail=True))   # 中身も数も入らない
        self.assertNotIn(self.SECRET, json.dumps(self.log(b), ensure_ascii=False))
        self.assertNotIn("mail", self.log(b))
        self.assertEqual(self.post(b)[0], 200)                       # ほかの人と同じ文でも、同じだとは教えない

    def test_not_to_ai(self):
        a = self.join()
        self.post(a); self.say(a, "ポストに何が届いた？")
        self.assertNotIn(self.SECRET, json.dumps(MOCK["last"], ensure_ascii=False))
        self.assertNotIn(self.SECRET, server.system())

    def test_same_text(self):
        a = self.join()
        self.assertEqual(self.post(a)[0], 200)
        self.assertEqual(self.post(a, "  " + self.SECRET + "\n")[:2], (409, {"error": "同じ提案は、もう届いています。"}))
        self.assertEqual(len(server.POSTS.items), 1)
        CLOCK[0] += 86400; self.assertEqual(self.post(a)[0], 200)     # 次の日は送れる

    def test_shape(self):
        a, boss = self.join(), self.join(self.sec["admin"])
        for text in ("", "  \n ", "\u200b", None, 5, ["a"], "あ" * 201, "a" * 1001): self.assertEqual(self.post(a, text)[0], 400, text)
        self.assertEqual(self.post(a, "あ" * 200)[0], 200)
        self.assertEqual(self.post(a, "<img src=x onerror=alert(1)>\u202e\u0007\ud83d")[0], 200)
        self.assertEqual([p["text"] for p in self.posts(boss)], ["<img src=x onerror=alert(1)>", "あ" * 200])

    def test_limits(self):
        a, b = self.join(), self.join()
        for i in range(server.POST_MINUTE): self.assertEqual(self.post(a, f"い{i}")[0], 200)
        s, d, _ = self.post(a, "多すぎ"); self.assertEqual(s, 429); self.assertIn("1分", d["error"])
        for i in range(server.POST_DAY - server.POST_MINUTE): CLOCK[0] += 60; self.assertEqual(self.post(a, f"ろ{i}")[0], 200)
        CLOCK[0] += 60
        s, d, _ = self.post(a, "多すぎ"); self.assertEqual(s, 429); self.assertIn("明日", d["error"])
        self.assertEqual(self.post(b)[0], 200)                       # ほかの人は巻き込まれない
        for _ in range(server.POST_ALL_DAY): server.POSTS.daily.add("*")
        CLOCK[0] += 60; self.assertEqual(self.post(b, "全体")[0], 429)

    def test_full(self):
        a, boss = self.join(), self.join(self.sec["admin"])
        server.POSTS.save([{"id": i + 1, "text": "x", "at": 1, "read": True} for i in range(server.POST_KEEP)], server.POST_KEEP + 1)
        s, d, _ = self.post(a); self.assertEqual(s, 507); self.assertIn("いっぱい", d["error"])
        self.call("POST", "/admin/drop", {"id": 1}, boss)
        self.assertEqual(self.post(a)[0], 200)

    def test_blocked(self):
        a, boss = self.join(), self.join(self.sec["admin"])
        self.say(a); self.call("POST", "/admin/block", {"id": self.log(boss)["items"][0]["id"]}, boss)
        self.assertEqual(self.post(a)[0], 403)

    def test_file(self):
        a = self.join()
        self.post(a)
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        self.assertEqual(sorted(json.loads(self.file.read_text(encoding="utf-8"))["items"][0]), ["at", "id", "read", "text"])   # だれの札かは書かない
        self.assertEqual([p.name for p in PATH.parent.glob(".posts*")], [])
        server.reset()                                               # 動かし直しても残る
        self.assertIs(self.mail(a), True)
        self.assertEqual(len(self.posts(self.join(self.sec["admin"]))), 1)

    def test_write_fails(self):
        """保存の途中で止まっても、前の中身は壊れず、受け取ったことにしない。"""
        a = self.join()
        self.post(a); before = self.file.read_bytes()
        real = os.replace
        def broken(*x): raise OSError("full")
        os.replace = broken
        try: s, d, _ = self.post(a, "二つめ")
        finally: os.replace = real
        self.assertEqual(s, 503); self.assertIn("保存できませんでした", d["error"])
        self.assertEqual((self.file.read_bytes(), len(server.POSTS.items)), (before, 1))
        self.assertEqual([p.name for p in PATH.parent.glob(".posts*")], [])
        CLOCK[0] += 60; self.assertEqual(self.post(a, "二つめ")[0], 200)   # 同じ文を、もう一度送れる

    def test_broken_file(self):
        """読めないファイルは上書きしない。会話とアバターは動く。"""
        good = json.dumps({"next": 2, "items": [{"id": 1, "text": "a", "at": 1, "read": False}]})
        for raw, mode in ((good[:-5], 0o600), ("[]", 0o600), (good.replace("false", "0"), 0o600), (good.replace('"id": 1', '"id": 5'), 0o600), (good, 0o644)):
            write_json(self.file, raw, mode)
            server.reset()
            a, boss = self.join(), self.join(self.sec["admin"])
            self.assertEqual(self.post(a)[0], 503)
            self.assertEqual(self.call("POST", "/admin/posts", {}, boss)[0], 503)
            self.assertIs(self.mail(a), False)
            self.assertEqual(self.say(a)[0], 200)
            self.assertEqual(self.file.read_text(), raw)
        write_json(self.file, good); server.reset(); self.assertIs(self.mail(self.join()), True)

    def test_many_at_once(self):
        tokens = [self.join() for _ in range(12)]
        jobs = [threading.Thread(target=self.post, args=(t, f"同時{i}")) for i, t in enumerate(tokens)]
        for j in jobs: j.start()
        for j in jobs: j.join()
        items = json.loads(self.file.read_text(encoding="utf-8"))["items"]
        self.assertEqual((len(items), len({p["id"] for p in items})), (12, 12))


ADMIN = [("/admin/state", {}), ("/admin/pause", {"on": True}), ("/admin/pause", {"on": False}), ("/admin/delete", {"id": 1}), ("/admin/block", {"id": 1}), ("/admin/chat", {"on": False}), ("/admin/chat", {"on": True}),
         ("/admin/posts", {}), ("/admin/read", {"id": 1}), ("/admin/drop", {"id": 1}), ("/admin/board", {}), ("/admin/board/save", {}),
         ("/admin/board/drop", {"id": 1}), ("/admin/board/undo", {})]


class Panel(Base):
    """操作盤：管理の札がないと、どの操作もできない。会話の停止は、動かし直しても続く。"""
    HERE = {"tab": "aaaaaaaaaa", "s": ""}

    def setUp(self):
        super().setUp()
        self.file = PATH.parent / "rest.json"
        self.a, self.m = self.join(self.sec["admin"]), self.join()

    def pause(self, on=True, token=None, **more): return self.call("POST", "/admin/pause", {"on": on, **more}, token or self.a)
    def state(self):
        s, d, _ = self.call("POST", "/admin/state", {}, self.a)
        self.assertEqual(s, 200, d)
        return d

    def test_only_admin(self):
        self.assertEqual({r for r, _ in ADMIN}, {r for r in server.ROUTES if r.startswith("/admin/")})   # 道を足したら、ここにも足す
        for hour in (12, 23):                                        # 昼も夜も
            CLOCK[0] = at(hour)
            for path, body in ADMIN:
                self.assertEqual(self.call("POST", path, body)[0], 401, path)
                self.assertEqual(self.call("POST", path, body, self.m)[:2], (403, {}), path)
                self.assertEqual(self.call("POST", path, body, self.a, {"Origin": "https://evil.example"})[0], 403, path)
                self.assertEqual(self.call("GET", path, token=self.a)[0], 405, path)
        self.assertFalse(self.log(self.m)["paused"])
        self.assertFalse(self.file.exists())

    def test_pause_lasts(self):
        s, d, _ = self.pause(text="  準備の\n ため休みます ")
        self.assertEqual((s, d["paused"], d["until"], d["text"], d["saved"], d["broken"]), (200, True, None, "準備の ため休みます", True, False))
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        for _ in range(2):                                           # 動かし直しても続く
            server.reset()
            d = self.log(self.m)
            self.assertEqual((d["paused"], d["notice"]), (True, "準備の ため休みます"))
            s, d, _ = self.say(self.m); self.assertEqual(s, 503); self.assertIn("準備の ため休みます", d["error"])
            CLOCK[0] += 3 * 86400
        self.assertEqual(self.pause(False)[1]["paused"], False)
        server.reset()
        d = self.log(self.m)
        self.assertEqual((d["paused"], d["notice"]), (False, ""))
        self.assertEqual(self.say(self.m)[0], 200)
        self.assertEqual(self.state()["text"], "準備の ため休みます")   # 次に止めるときのために、文は残る

    def test_until_morning(self):
        for start, end in ((at(12), at(7, day=26)), (at(23), at(7, day=26)), (at(2, day=26), at(7, day=26)), (at(7, day=26), at(7, day=27))):
            CLOCK[0] = start
            self.assertEqual(self.pause(till="morning")[1]["until"], end)
            server.reset()
            CLOCK[0] = end - 1; self.assertTrue(self.log(self.m)["paused"])
            CLOCK[0] = end; self.assertFalse(self.log(self.m)["paused"])   # 朝になったら、何もしなくても再開する
            self.assertEqual(self.say(self.m)[0], 200)
            server.reset(); self.assertFalse(self.log(self.m)["paused"])
            self.assertIsNone(self.state()["until"])
        CLOCK[0] = at(12); self.pause(till="morning"); self.pause()    # 止め直すと、再開するまで続く
        CLOCK[0] = at(12, day=28); self.assertTrue(self.log(self.m)["paused"])

    def test_no_question_to_ai(self):
        self.pause()
        for t in (self.m, self.a): self.assertEqual(self.say(t)[0], 503)
        server.reset(); self.say(self.m); self.log(self.m)
        self.assertEqual((MOCK["calls"], self.log(self.m)["items"]), (0, []))
        self.pause(False)
        # 順番を待っている間に止めたら、待っていた質問も送らない
        MOCK["delay"] = 0.5; got = []
        jobs = [threading.Thread(target=lambda i=i: got.append(self.say(self.join(), f"質問{i}")[0])) for i in range(3)]
        for j in jobs: j.start()
        until = time.time() + 5
        while (server.ROOM.waiting < 3 or not MOCK["calls"]) and time.time() < until: time.sleep(0.01)
        self.pause()
        for j in jobs: j.join()
        self.assertEqual((MOCK["calls"], sorted(got)), (1, [200, 503, 503]))

    def test_others_go_on(self):
        self.pause()
        self.assertEqual(self.call("POST", "/here", self.HERE, self.m)[:2], (200, dict(HERE_NEWS(), people={})))
        self.assertEqual(self.call("POST", "/post", {"text": "停止中の提案"}, self.m)[0], 200)
        self.assertIs(self.call("POST", "/here", self.HERE, self.m)[1]["mail"], True)
        self.assertEqual(self.call("POST", "/board", {}, self.m)[0], 200)
        d = self.state(); self.assertEqual((d["ai"], d["mail"], d["posts"], d["board"]), (True, True, True, True))
        self.assertFalse(self.log(self.m)["ai"])                     # 停止中は、AIの様子を聞きに行かない
        self.call("POST", "/admin/drop", {"id": self.call("POST", "/admin/posts", {}, self.a)[1]["posts"][0]["id"]}, self.a)

    def test_night(self):
        CLOCK[0] = at(23)
        d = self.state(); self.assertEqual((d["open"], d["opens"], d["closes"], d["paused"]), (False, 7, 22, False))
        self.assertEqual(self.pause()[0], 200)
        CLOCK[0] = at(8, day=26); self.assertTrue(self.log(self.m)["paused"])

    def test_shape(self):
        for body in ({}, {"on": 1}, {"on": True, "till": "x"}, {"on": True, "till": 5}, {"on": True, "text": 5}, {"on": True, "text": "あ" * 41}, {"on": True, "text": "a" * 201}):
            self.assertEqual(self.call("POST", "/admin/pause", body, self.a)[0], 400, body)
        self.assertFalse(self.state()["paused"])
        self.assertEqual(self.pause(text="あ" * 40)[1]["text"], "あ" * 40)
        self.assertEqual(self.pause(text=" \u200b\u202e")[1]["text"], server.REST_TEXT)

    def test_broken_file(self):
        """止めたかどうか分からないときは、止めておく。"""
        good = json.dumps({"on": False, "until": None, "text": "x"})
        self.pause(False)
        for raw, mode in ((good[:-3], 0o600), ("[]", 0o600), ("null", 0o600), ("", 0o600), (good.replace("false", "0"), 0o600), (good.replace("null", "-5"), 0o600), (good, 0o644)):
            write_json(self.file, raw, mode)
            server.reset()
            d = self.state(); self.assertEqual((d["paused"], d["broken"]), (True, True), raw)
            self.assertEqual(self.say(self.m)[0], 503)
            self.assertEqual(self.call("POST", "/here", self.HERE, self.m)[0], 200)
        self.assertEqual(MOCK["calls"], 0)
        d = self.pause(False)[1]; self.assertEqual((d["paused"], d["broken"]), (False, False))   # 操作盤から直せる
        server.reset(); self.assertEqual(self.say(self.m)[0], 200)

    def test_write_fails(self):
        real = os.replace
        def broken(*x): raise OSError("full")
        os.replace = broken
        try: s, d, _ = self.pause()
        finally: os.replace = real
        self.assertEqual((s, d["paused"], d["saved"]), (200, True, False))   # 書けなくても、いまは止める
        self.assertEqual(self.pause()[1]["saved"], True)
        os.replace = broken
        try: self.assertEqual(self.pause(False)[0], 503)
        finally: os.replace = real
        self.assertTrue(self.state()["paused"])
        self.assertEqual([p.name for p in PATH.parent.glob(".rest*")], [])


class ChatTest(Base):
    """メンバー同士の chat。AIは呼ばれず、前のページには渡らない。"""
    def setUp(self):
        super().setUp()
        self.a, self.m, self.n = self.join(self.sec["admin"]), self.join(), self.join()

    def chat(self, token, text="やあ", name="たろう"): return self.call("POST", "/chat", {"name": name, "text": text}, token)
    def look(self, token, after=0, chat=0):
        s, d, _ = self.call("POST", "/log", {"after": after, "chat": chat}, token)
        self.assertEqual(s, 200, d)
        return d

    def switch(self, on, token=None): return self.call("POST", "/admin/chat", {"on": on}, token or self.a)

    def test_reaches_members_not_ai(self):
        s, d, _ = self.chat(self.m, "ないしょの相談", "はな")
        self.assertEqual((s, d), (200, {"id": 1, "who": "chat", "name": "はな", "text": "ないしょの相談"}))
        mine, other = self.look(self.m), self.look(self.n)
        self.assertEqual(mine["chat"], {"on": True, "first": 1, "gone": [], "items": [dict(d, mine=True)]})
        self.assertEqual(other["chat"]["items"], [d])                # 相手には、だれの札かを返さない
        self.assertEqual((mine["items"], mine["busy"], MOCK["calls"]), ([], False, 0))
        self.say(self.n, "こんにちは", "じろう")
        self.assertNotIn("ないしょ", json.dumps(MOCK["last"], ensure_ascii=False))   # AIに渡す会話に入らない
        self.assertNotIn("はな", json.dumps(MOCK["last"], ensure_ascii=False))
        d = self.look(self.n, chat=1)
        self.assertEqual(d["chat"]["items"], [])                     # 受け取った分は、もう返さない
        self.assertEqual([m.get("mine") for m in d["items"]], [True, None])
        self.assertEqual([m.get("mine") for m in self.look(self.m)["items"]], [None, None])
        self.assertNotIn("sid", json.dumps(self.look(self.a)))

    def test_old_page(self):
        self.chat(self.m, "新しい言葉"); self.say(self.m, "質問")
        d = self.log(self.n)
        self.assertNotIn("chat", d)
        self.assertNotIn("新しい言葉", json.dumps(d, ensure_ascii=False))
        self.assertEqual([m["who"] for m in d["items"]], ["human", "ai"])
        self.assertTrue(all("mine" not in m for m in self.log(self.m)["items"]))
        self.assertEqual(d["last"], 3)

    def test_needs_pass(self):
        for token in (None, "v1.x.y"):
            self.assertEqual(self.chat(token)[0], 401)
            self.assertEqual(self.call("POST", "/log", {"after": 0, "chat": 0}, token)[0], 401)
        self.assertEqual(self.call("POST", "/chat", {"text": "a"}, self.m, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.look(self.a)["chat"]["items"], [])

    def test_bad_input(self):
        for body in ({"text": 1}, {"text": "a", "name": 1}, {"text": "a" * 1001}, {"text": ""}, {"text": " \u3000\u200b"}, {}):
            self.assertEqual(self.call("POST", "/chat", body, self.m)[0], 400, body)
        for n in ("0", -1, True, 1.5, 10**9): self.assertEqual(self.call("POST", "/log", {"after": 0, "chat": n}, self.m)[0], 400, n)
        d = self.chat(self.m, "<b>太字</b>\n【改行】" + "あ" * 300, "マスコット")[1]
        self.assertEqual((d["name"], len(d["text"]), d["text"][:12]), ("ゲスト", 200, "<b>太字</b> 改行"))

    def test_night_and_pause(self):
        self.call("POST", "/admin/pause", {"on": True}, self.a)
        self.assertEqual((self.chat(self.m, "停止中")[0], self.say(self.m)[0]), (200, 503))
        self.call("POST", "/admin/pause", {"on": False}, self.a)
        self.say(self.m, "昼の質問")
        CLOCK[0] = at(23, 30)
        self.assertEqual((self.chat(self.m, "夜")[0], self.say(self.m)[0]), (200, 503))
        d = self.look(self.n)
        self.assertEqual((d["items"], [m["text"] for m in d["chat"]["items"]]), ([], ["停止中", "夜"]))   # マスコットの会話だけが、夜に消える
        CLOCK[0] = at(6, 59, 59, day=26); self.assertEqual(len(self.look(self.n)["chat"]["items"]), 2)
        CLOCK[0] = at(7, day=26); d = self.look(self.n)
        self.assertEqual((d["chat"]["items"], d["chat"]["first"]), ([], d["last"] + 1))   # 開いている画面からも消える
        self.chat(self.m, "朝"); self.assertEqual([m["text"] for m in self.look(self.n)["chat"]["items"]], ["朝"])

    def test_switch(self):
        self.chat(self.m, "前の言葉")
        s, d, _ = self.switch(False)
        self.assertEqual((s, d["chat"], d["paused"]), (200, {"on": False, "saved": True, "broken": False}, False))
        self.assertEqual(self.say(self.m)[0], 200)                   # マスコットとは話せる
        for _ in range(2):
            s, d, _ = self.chat(self.m); self.assertEqual(s, 503); self.assertIn("止まって", d["error"])
            self.assertFalse(self.look(self.m)["chat"]["on"])
            server.reset()                                           # 動かし直しても続く
        self.assertNotIn("前の言葉", (PATH.parent / "chat.json").read_text(encoding="utf-8"))
        self.assertTrue(self.switch(True)[1]["chat"]["on"]); server.reset()
        self.assertEqual(self.chat(self.m)[0], 200)
        write_json(PATH.parent / "chat.json", "{broken"); server.reset()   # 読めないときは、止めた側に倒す
        self.assertEqual(self.chat(self.m)[0], 503); self.assertFalse(self.log(self.m)["paused"])
        for bad in (None, 1, "on"): self.assertEqual(self.switch(bad)[0], 400)

    def test_delete_and_block(self):
        one, two = (self.chat(self.m, t)[1]["id"] for t in ("一つ目", "二つ目"))
        self.assertEqual(self.call("POST", "/admin/delete", {"id": one}, self.a)[0], 200)
        d = self.look(self.n)["chat"]
        self.assertEqual((d["gone"], [m["id"] for m in d["items"]]), ([one], [two]))
        self.assertEqual(self.call("POST", "/admin/delete", {"id": one}, self.a)[0], 404)
        self.assertEqual(self.call("POST", "/admin/block", {"id": two}, self.a)[0], 200)
        self.assertEqual((self.chat(self.m)[0], self.say(self.m)[0], self.chat(self.n)[0]), (403, 403, 200))

    def test_limits(self):
        for _ in range(server.PER_MINUTE): self.say(self.m)
        self.assertEqual(self.say(self.m)[0], 429)
        for _ in range(10): self.assertEqual(self.chat(self.m)[0], 200)   # 質問とは別に数える
        self.assertEqual((self.chat(self.m)[0], self.chat(self.n)[0]), (429, 200))
        CLOCK[0] += 61; self.assertEqual(self.chat(self.m)[0], 200)
        daily = server.ROOM.chat.daily
        who = next(k for k, n in daily.counts.items() if n == 11)
        daily.counts[who] = 300; self.assertEqual((self.chat(self.m)[0], self.chat(self.n)[0]), (429, 200))
        daily.counts["*"] = 3000; self.assertEqual(self.chat(self.n)[0], 429)

    def test_keeps_200_and_mascot_log(self):
        self.say(self.m, "質問")
        for i in range(250): server.ROOM.chat.minute.hits.clear(); self.assertEqual(self.chat(self.m, str(i))[0], 200)
        d = self.look(self.n)
        self.assertEqual((len(d["chat"]["items"]), d["chat"]["items"][0]["text"], d["chat"]["first"]), (200, "50", d["chat"]["items"][0]["id"]))
        self.assertEqual(len(d["items"]), 2)                         # chat が増えても、マスコットの会話は押し出されない

    def test_trial(self):
        """招待なしの試作でも、2つのページで話せる。"""
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        env = dict(os.environ, TRIAL="1", PORT=str(port), OPEN_HOURS="always", PYTHONDONTWRITEBYTECODE="1", AI_URL=server.AI)
        p = subprocess.Popen([sys.executable, str(HERE / "server.py")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        def call(method, path, body=None):
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            c.request(method, path, json.dumps(body) if body else None, {"Content-Type": "application/json"} if body else {})
            r = c.getresponse(); d = json.loads(r.read() or b"{}"); c.close()
            return r.status, d
        try:
            for _ in range(50):
                try: call("GET", "/log?after=0"); break
                except OSError: time.sleep(0.1)
            self.assertEqual(call("POST", "/chat", {"name": "a", "text": "やあ", "from": "x1"})[0], 200)
            self.assertNotIn("chat", call("GET", "/log?after=0")[1])
            self.assertEqual([call("GET", f"/log?after=0&chat=0&me={me}")[1]["chat"]["items"][0].get("mine") for me in ("x1", "x2")], [True, None])
        finally: p.kill(); p.wait()


class JukeTest(Base):
    """みんなで聞く曲。"""
    SPOT = "35,120,-340,90,7w"

    def setUp(self):
        super().setUp()
        self.a, self.m, self.n = self.join(self.sec["admin"]), self.join(), self.join()

    def juke(self, token, id="asa", **more): return self.call("POST", "/juke", dict(id=id, **more), token)
    def here(self, token, spot=SPOT, tab="aaaaaaaaaa"): return self.call("POST", "/here", {"tab": tab, "s": spot}, token)[1]["juke"]

    def test_play_change_stop(self):
        off = self.here(self.n)
        self.assertEqual((set(off), off["id"]), ({"n", "id"}, ""))
        s, d, _ = self.juke(self.m)
        self.assertEqual((s, set(d), d["juke"]["id"], d["juke"]["s"]), (200, {"juke"}, "asa", 0))
        one = d["juke"]["n"]
        self.assertRegex(one, r"^[0-9a-f]{10}$"); self.assertNotEqual(one, off["n"])
        CLOCK[0] += 12.5
        self.assertEqual(self.here(self.n), {"n": one, "id": "asa", "s": 12.5})
        self.assertEqual(self.here(self.a, ""), self.here(self.n))   # 見ているだけの人にも、同じ所が届く
        two = self.juke(self.n, "yoru-2")[1]["juke"]                 # ほかの人が変えられる
        self.assertEqual((two["id"], two["s"], two["n"] != one), ("yoru-2", 0, True))
        again = self.juke(self.n, "yoru-2")[1]["juke"]               # 同じ曲でも、番号が変わって頭から
        self.assertNotEqual(again["n"], two["n"])
        end = self.juke(self.a, "", n=again["n"])[1]["juke"]         # かけた人でなくても止められる
        self.assertEqual((set(end), end["id"], end["n"] not in (one, two["n"], again["n"], off["n"])), ({"n", "id"}, "", True))
        self.assertEqual(self.here(self.m), end)
        self.assertEqual(self.juke(self.m, "", n=end["n"])[:2], (200, {"juke": end}))   # 止まっている時に止めても、変わらない

    def test_old_number_does_not_stop(self):
        one = self.juke(self.m)[1]["juke"]["n"]
        two = self.juke(self.n, "yoru")[1]["juke"]
        for n in (one, "", "x" * 50): self.assertEqual(self.juke(self.m, "", n=n)[:2], (200, {"juke": two}))
        self.assertEqual(self.here(self.m), two)

    def test_bad_input(self):
        before = self.here(self.m)
        for body in ({}, {"id": None}, {"id": 1}, {"id": ["asa"]}, {"id": "Asa"}, {"id": "a" * 21}, {"id": "asa\n"}, {"id": "あさ"}, {"id": "a_b"}, {"id": "../a"}, {"id": "<b>"}, {"id": " "},
                     {"id": ""}, {"id": "", "n": None}, {"id": "", "n": 1}):
            self.assertEqual(self.call("POST", "/juke", body, self.m)[0], 400, body)
        self.assertEqual(self.here(self.m), before)
        self.assertEqual(self.juke(self.m, "a" * 20)[0], 200)        # 形の違うものは、回数に数えない

    def test_needs_pass(self):
        for token in (None, "v1.x.y"): self.assertEqual(self.juke(token)[0], 401)
        self.assertEqual(self.call("GET", "/juke", token=self.m)[0], 405)
        self.assertEqual(self.call("POST", "/juke", {"id": "asa"}, self.m, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.call("OPTIONS", "/juke")[0], 204)      # 部屋のページからは呼べる
        self.assertEqual(self.here(self.m)["id"], "")

    def test_blocked(self):
        one = self.juke(self.n)[1]["juke"]
        mid = self.call("POST", "/chat", {"name": "a", "text": "やあ"}, self.m)[1]["id"]
        self.assertEqual(self.call("POST", "/admin/block", {"id": mid}, self.a)[0], 200)
        self.assertEqual((self.juke(self.m, "yoru")[0], self.juke(self.m, "", n=one["n"])[0]), (403, 403))
        self.assertEqual(self.here(self.m), one)                     # 聞くことはできる
        self.assertEqual(self.juke(self.n, "yoru")[0], 200)

    def test_limits(self):
        for _ in range(10): self.assertEqual(self.juke(self.m)[0], 200)
        now = self.here(self.n)
        s, d, _ = self.juke(self.m, "", n=now["n"])                  # 止めるのも、同じ回数に数える
        self.assertEqual(s, 429); self.assertIn("1分", d["error"])
        self.assertEqual(self.here(self.n), now)
        for t in (self.n, self.a):
            for _ in range(10): self.assertEqual(self.juke(t)[0], 200)
        late = self.join()
        self.assertEqual(self.juke(late)[0], 429)                    # 全体で30回
        CLOCK[0] += 61
        self.assertEqual((self.juke(late)[0], self.juke(self.m)[0]), (200, 200))

    def test_nobody_left(self):
        n = self.juke(self.m)[1]["juke"]["n"]
        for _ in range(20): CLOCK[0] += 10; self.assertEqual(self.here(self.m)["n"], n)   # だれかがいる間は続く
        self.assertEqual(self.here(self.m)["s"], 200)
        for _ in range(5): CLOCK[0] += 10; self.assertEqual(self.here(self.n, "")["n"], n)   # 見ているだけの人は数えない
        CLOCK[0] += 9.9; self.assertEqual(self.here(self.n, "")["n"], n)
        CLOCK[0] += 0.2; d = self.here(self.m)                       # 60秒たってから戻った人には、止まっている
        self.assertEqual((d["id"], d["n"] != n), ("", True))
        self.assertEqual(self.here(self.n), d)
        n = self.juke(self.m)[1]["juke"]["n"]                        # 1人もいないまま、止める・かけるをしても同じ
        CLOCK[0] += 61; d = self.juke(self.n, "", n=n)[1]["juke"]
        self.assertEqual((d["id"], d["n"] != n), ("", True))

    def test_restart(self):
        old = self.juke(self.m)[1]["juke"]["n"]
        server.reset()
        d = self.here(self.m)
        self.assertEqual((d["id"], d["n"] != old), ("", True))
        new = self.juke(self.m)[1]["juke"]
        self.assertEqual(self.juke(self.n, "", n=old)[1]["juke"], new)   # 動かし直す前の番号では止まらない

    def test_night_and_pauses(self):
        self.call("POST", "/admin/pause", {"on": True}, self.a); self.call("POST", "/admin/chat", {"on": False}, self.a)
        self.assertEqual(self.juke(self.m)[0], 200)
        CLOCK[0] = at(23, 30)
        d = self.juke(self.m, "yoru")[1]["juke"]
        server.ROOM.sweep()
        self.assertEqual((self.here(self.n), MOCK["calls"]), (d, 0))

    def test_keeps_no_names(self):
        """だれがかけたかは、返事にもファイルにも残さず、曲と一緒に覚えもしない。"""
        files = {p.name for p in PATH.parent.iterdir()}
        self.juke(self.m)
        who = server.read_pass(server.SECRETS.get(), self.m)["i"]
        self.assertNotIn(who, json.dumps(self.call("POST", "/here", {"tab": "b" * 10, "s": ""}, self.a)[1]))
        self.assertNotIn(who, [server.JUKE.id, server.JUKE.n])
        self.assertEqual({p.name for p in PATH.parent.iterdir()}, files)

    def test_clock_goes_back(self):
        self.juke(self.m); CLOCK[0] -= 30
        self.assertEqual((self.here(self.n)["id"], self.here(self.n)["s"]), ("asa", 0))


class BoardTest(Base):
    ONE = {"date": "2026-12-24", "kind": "開発", "title": "題名", "body": "本文\n二行め", "to": "members", "show": True}

    def setUp(self):
        super().setUp()
        self.file = PATH.parent / "board.json"
        self.a, self.m = self.join(self.sec["admin"]), self.join()

    def ask(self, route, body=None, want=200):
        s, d, _ = self.call("POST", "/admin/board" + route, body or {}, self.a)
        self.assertEqual(s, want, d)
        return d

    def save(self, want=200, **more): return self.ask("/save", {**self.ONE, **more}, want)
    def member(self): return self.call("POST", "/board", {}, self.m)[1]["items"]
    def public(self): return self.call("GET", "/board")[1]["items"]

    def test_edit_drop_undo(self):
        self.assertEqual((self.ask(""), self.member(), self.public()), ({"items": [], "trash": None}, [], []))
        d = self.save(); one = d["items"][0]
        self.assertEqual({k: one[k] for k in self.ONE}, self.ONE)
        self.assertEqual(self.member(), [{"date": "2026-12-24", "kind": "開発", "title": "題名", "body": "本文\n二行め", "public": True}])
        two = self.save(title="新しい", date="2026-12-25")["items"][0]
        self.assertEqual([p["title"] for p in self.member()], ["新しい", "題名"])   # 新しい順
        for i in range(5): one = next(p for p in self.save(id=one["id"], rev=one["rev"], title=f"直し{i}")["items"] if p["id"] == one["id"])
        self.assertEqual([q["title"] for q in one["past"]], ["直し3", "直し2", "直し1"])   # 直す前の内容が、3つまで残る
        one = next(p for p in self.save(id=one["id"], rev=one["rev"], title="直し4", show=False)["items"] if p["id"] == one["id"])
        self.assertEqual(len(one["past"]), 3); self.assertEqual(one["past"][0]["title"], "直し3")   # 出す・隠すだけなら、増えない
        self.assertEqual([p["title"] for p in self.member()], ["新しい"])
        # 消す、元に戻す（1回だけ）
        d = self.ask("/drop", {"id": two["id"]}); self.assertEqual((len(d["items"]), d["trash"]), (1, "新しい"))
        self.assertEqual(self.member(), [])
        server.reset()                                               # 動かし直したあとでも戻せる
        d = self.ask("/undo"); self.assertEqual((d["items"][0], d["trash"]), (two, None))
        self.ask("/undo", want=404); self.ask("/drop", {"id": 99}, 404); self.save(404, id=99, rev=1)

    def test_who_sees(self):
        """だれでも／招待された人だけ／隠す。鍵なしで漏れない。"""
        self.save(title="ひみつ"); self.save(title="だれでも", to="all"); self.save(title="下書き", to="all", show=False); self.save(title="隠し", show=False)
        s, d, r = self.call("GET", "/board")
        self.assertEqual((s, [p["title"] for p in d["items"]], set(d), set(d["items"][0])), (200, ["だれでも"], {"items"}, {"date", "kind", "title", "body", "public"}))
        self.assertEqual({p["title"] for p in self.member()}, {"ひみつ", "だれでも"})
        self.assertNotIn("to", self.member()[0])
        self.assertEqual(self.call("GET", "/board", token=self.a)[1], d)   # GET は、札を付けても同じ
        self.assertEqual(self.call("POST", "/board", {})[0], 401)
        self.assertEqual(self.call("GET", "/board", headers={"Origin": "https://evil.example"})[0], 403)
        one = next(p for p in self.ask("")["items"] if p["title"] == "だれでも")
        self.save(id=one["id"], rev=one["rev"], title="だれでも", to="members")
        self.assertEqual(self.public(), [])                          # 見せる相手をせばめると、すぐに消える
        for p in (self.log(self.m), self.call("POST", "/here", {"tab": "aaaaaaaaaa", "s": ""}, self.m)[1]):
            self.assertNotIn("下書き", json.dumps(p, ensure_ascii=False))

    def test_mark(self):
        mark = lambda: self.log(self.m)["board"]
        first = mark(); self.save(title="下書き", show=False); self.assertEqual(mark(), first)   # 見えない記事では変わらない
        self.save(); self.assertNotEqual(mark(), first)

    def test_shape(self):
        for more in ({"date": "2026-02-30"}, {"date": "2026-1-1"}, {"date": 5}, {"date": "1999-01-01"}, {"kind": "雑談"}, {"kind": ["開発"]}, {"title": ""}, {"title": " \u200b"},
                     {"title": "あ" * 21}, {"title": None}, {"body": "あ" * 121}, {"body": 5}, {"to": "x"}, {"to": None}, {"show": 1}, {"id": "1"}, {"id": True}, {"id": 1}, {"id": 1, "rev": 0}):
            self.save(400, **more)
        for body in ({}, {"id": 0}, {"id": "1"}): self.ask("/drop", body, 400)
        self.save(title="あ" * 20, body="い" * 120)
        d = self.save(title="<b>x</b>\u202e\n", body="<img src=x onerror=alert(1)>\u0007")
        self.assertEqual((d["items"][0]["title"], d["items"][0]["body"]), ("<b>x</b>", "<img src=x onerror=alert(1)>"))   # ただの文字のまま残す（画面でも文字として出す）

    def test_two_screens(self):
        one = self.save()["items"][0]
        self.save(id=one["id"], rev=one["rev"], title="先")
        self.assertIn("ほかの画面", self.save(409, id=one["id"], rev=one["rev"], title="後")["error"])
        self.assertEqual(self.member()[0]["title"], "先")

    def test_full(self):
        keep = server.BOARD_KEEP
        server.BOARD_KEEP = 3
        try:
            for i in range(3): d = self.save()
            self.save(507); self.ask("/drop", {"id": 1}); self.save(); self.ask("/undo", want=507)
        finally: server.BOARD_KEEP = keep
        self.ask("/undo"); self.assertEqual(len(self.ask("")["items"]), 4)

    def test_polls(self):
        for _ in range(server.BOARD_SRC[0]): self.assertEqual(self.call("GET", "/board", headers={"X-Forwarded-For": "203.0.113.5"})[0], 200)
        self.assertEqual(self.call("GET", "/board", headers={"X-Forwarded-For": "203.0.113.5"})[0], 429)
        self.assertEqual(self.call("GET", "/board", headers={"X-Forwarded-For": "203.0.113.6"})[0], 200)

    def test_file(self):
        self.save(); self.ask("/drop", {"id": 1}); self.save()
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        before = self.file.read_bytes(); server.reset(); self.assertEqual(len(self.member()), 1)
        real = os.replace
        def broken(*x): raise OSError("full")
        os.replace = broken
        try: self.assertIn("保存できませんでした", self.save(503, title="だめ")["error"])
        finally: os.replace = real
        self.assertEqual((self.file.read_bytes(), len(self.member())), (before, 1))
        self.assertEqual([p.name for p in PATH.parent.glob(".board*")], [])
        # 読めないファイルは上書きしない。ほかの機能は動く
        good = before.decode("utf-8")
        for raw, mode in ((good[:-5], 0o600), ("{}", 0o600), (good.replace('"members"', '"x"'), 0o600), (good.replace('"rev": 1', '"rev": 0'), 0o600), (good, 0o644)):
            fd = os.open(self.file, os.O_WRONLY | os.O_TRUNC); os.write(fd, raw.encode("utf-8")); os.close(fd); os.chmod(self.file, mode)
            server.reset()
            self.assertEqual((self.call("GET", "/board")[0], self.call("POST", "/board", {}, self.m)[0]), (503, 503))
            self.ask("", want=503); self.save(503); self.ask("/undo", want=503)
            self.assertIs(self.call("POST", "/admin/state", {}, self.a)[1]["board"], False)
            self.assertEqual(self.say(self.m)[0], 200)
            self.assertEqual(self.file.read_bytes().decode("utf-8"), raw)
            CLOCK[0] += 60

    def test_same_words(self):
        """長さと種類の決まりが、画面の側と同じ。"""
        js = (HERE.parent / "js" / "hologram.js").read_text(encoding="utf-8")
        for k in server.BOARD_KINDS: self.assertIn(f"{k}: ", js)
        self.assertIn(f"cut(v.title, {server.BOARD_TITLE})", js); self.assertIn(f"cut(v.body, {server.BOARD_BODY})", js)



if __name__ == "__main__":
    unittest.main()

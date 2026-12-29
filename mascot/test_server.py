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
        server.ROOM.state = lambda after: 1 / 0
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


class Here(Base):
    A, B = "aaaaaaaaaa", "bbbbbbbbbb"
    SPOT = "35,120,-340,90,7w"

    def here(self, token, spot=SPOT, tab=A): return self.call("POST", "/here", {"tab": tab, "s": spot}, token)

    def test_others_only(self):
        a, b = self.join(), self.join()
        self.assertEqual(self.here(a)[1], {"people": {}, "mail": False})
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
        self.assertEqual(self.call("POST", "/here", self.HERE, b)[1], {"people": {}, "mail": True})   # 中身も数も入らない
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



if __name__ == "__main__":
    unittest.main()
